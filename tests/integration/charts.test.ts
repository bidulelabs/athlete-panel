import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  chartsSummarySchema,
  emptyWorkspace,
  type ChartsSummaryInput,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import charts from '../../plugins/charts/server';
import { chartsSummary } from '../../plugins/charts/summary';
import { repositories } from '../../instance/services';
import {
  activity,
  chartsId,
  manuallyCompletedWorkout,
  nightRecord,
  planWorkout,
  plannedWorkout,
  trainingEvent,
  trainingPlan,
} from '../fixtures/charts';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate training.records,activity_records.records`;
});
afterAll(closeDatabase);

it('reads 52 weeks, beyond the 121-day workspace limit, without changing stored records', async () => {
  const sql = connection();
  const records = [
    ['training', 'workout', plannedWorkout(1, '2029-01-09', 5400)],
    ['training', 'event', trainingEvent(2, '2029-01-12', 'Winter trail')],
    ['activity_records', 'activity', activity(3, '2029-01-09', 4500)],
    ['activity_records', 'activity', activity(4, '2029-12-25', 3600)],
  ] as const;
  for (const [schema, kind, record] of records)
    await sql`insert into ${sql(schema + '.records')}(kind,id,revision,data) values(${kind},${record.id},1,${sql.json(record)})`;
  const before = await sql`select id,revision,data from activity_records.records order by id`;
  const summary = await charts.operations.summary({
    template: 'volume-and-climbing',
    weekStart: '2029-01-08',
    weeks: 52,
  });
  expect(summary.weeks).toHaveLength(52);
  expect(summary.volume!.buckets[0]).toMatchObject({
    startDate: '2029-01-08',
    plannedSeconds: { value: 5400, knownCount: 1, missingCount: 0 },
    recordedSeconds: { value: 4500, knownCount: 1, missingCount: 0 },
  });
  expect(summary.volume!.buckets[51]).toMatchObject({
    startDate: '2029-12-31',
    recordedSeconds: { value: 0, knownCount: 0, missingCount: 0 },
  });
  expect(summary.volume!.buckets[50]!.recordedSeconds.value).toBe(3600);
  expect(summary.races).toEqual([{ id: chartsId(2), date: '2029-01-12', title: 'Winter trail' }]);
  expect(await sql`select id,revision,data from activity_records.records order by id`).toEqual(
    before,
  );
});

it('returns the recorded duration of every chart sport', async () => {
  const sql = connection();
  const ride = { ...activity(5, '2029-01-09', 4500), sport: 'cycling' };
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${ride.id},1,${sql.json(ride)})`;
  const summary = await charts.operations.summary({
    template: 'volume-and-climbing',
    weekStart: '2029-01-08',
    weeks: 1,
  });
  expect(chartsSummarySchema.parse(summary)).toEqual(summary);
  expect(summary.volume!.buckets[0]!.recordedSecondsBySport).toMatchObject({
    cycling: { value: 4500, knownCount: 1, missingCount: 0 },
    running: { value: 0, knownCount: 0, missingCount: 0 },
  });
});

it('returns elevation, descent and running climb inputs from stored activities', async () => {
  const sql = connection();
  const run = {
    ...activity(6, '2029-01-10', 3600),
    distanceMeters: 10000,
    elevationMeters: 250,
    elevationLossMeters: 180,
  };
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
  const summary = await charts.operations.summary({
    template: 'volume-and-climbing',
    weekStart: '2029-01-08',
    weeks: 1,
  });
  expect(chartsSummarySchema.parse(summary)).toEqual(summary);
  expect(summary.volume!.buckets[0]).toMatchObject({
    recordedElevationMetersBySport: { running: { value: 250, knownCount: 1, missingCount: 0 } },
    recordedElevationLossMeters: { value: 180, knownCount: 1, missingCount: 0 },
    runningClimb: {
      sessionCount: 1,
      measuredSessionCount: 1,
      elevationMeters: 250,
      distanceMeters: 10000,
    },
  });
});

it('reads nights from 60 days before the period for resting heart rate and HRV only', async () => {
  const sql = connection();
  for (const night of [
    nightRecord(7, '2028-11-09', 'hrvMilliseconds', 51),
    nightRecord(8, '2028-11-08', 'hrvMilliseconds', 54),
    nightRecord(9, '2029-01-09', 'restingHeartRateBpm', 47),
  ])
    await sql`insert into activity_records.records(kind,id,revision,data) values('health',${night.id},1,${sql.json(night)})`;
  const selection = { weekStart: '2029-01-08', weeks: 1 };
  const nightly = await charts.operations.summary({
    ...selection,
    template: 'resting-heart-rate-hrv',
  });
  expect(nightly.nights.map((night) => night.date)).toEqual(['2028-11-09', '2029-01-09']);
  const hours = await charts.operations.summary({ ...selection, template: 'volume-and-climbing' });
  expect(hours.nights).toEqual([]);
});

it('reads sessions from 41 days before the period for Estimated training load only', async () => {
  const sql = connection();
  for (const record of [
    activity(10, '2028-11-27', 3600),
    activity(11, '2028-11-28', 3600),
    activity(12, '2029-01-09', 3600),
  ])
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${record.id},1,${sql.json(record)})`;
  const selection = { weekStart: '2029-01-08', weeks: 1 };
  const summary = await charts.operations.summary({
    ...selection,
    template: 'estimated-training-load',
  });
  const select = vi.spyOn(repositories.activity, 'select');
  const hours = await charts.operations.summary({ ...selection, template: 'volume-and-climbing' });
  expect(select).toHaveBeenCalledWith(
    'activity',
    { range: { from: '2029-01-08', to: '2029-01-14' } },
    expect.anything(),
  );
  select.mockRestore();
  expect(hours.trainingLoadSessions).toEqual([]);
  expect(hours.weeks).toEqual(summary.weeks);
  expect(summary.trainingLoadSessions.map((session) => session.date)).toEqual([
    '2028-11-28',
    '2029-01-09',
  ]);
  expect(hours.volume!.buckets[0]!.recordedSeconds.value).toBe(3600);
});

it('reads only the activities of the period, and no workouts, for Time in heart rate zones', async () => {
  const sql = connection();
  const records = [
    { ...activity(20, '2029-01-09', 3600), heartRateZoneSeconds: [60, 120, 180, 240, 300] },
    { ...activity(21, '2029-01-10', 3600), heartRateZoneSeconds: null },
    { ...activity(22, '2029-01-07', 3600), heartRateZoneSeconds: [999, 0, 0, 0, 0] },
  ];
  for (const record of records)
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${record.id},1,${sql.json(record)})`;
  const workout = plannedWorkout(23, '2029-01-09', 5400);
  await sql`insert into training.records(kind,id,revision,data) values('workout',${workout.id},1,${sql.json(workout)})`;
  const select = vi.spyOn(repositories.workout, 'select');
  try {
    const summary = await charts.operations.summary({
      template: 'weekly-heart-rate-zones',
      weekStart: '2029-01-08',
      weeks: 1,
    });
    expect(chartsSummarySchema.parse(summary)).toEqual(summary);
    expect(summary.heartRateZoneWeeks).toEqual([
      {
        startDate: '2029-01-08',
        endDate: '2029-01-14',
        zoneSeconds: [60, 120, 180, 240, 300],
        activitiesWithZones: 1,
        activitiesWithoutZones: 1,
      },
    ]);
    expect(select).not.toHaveBeenCalled();
  } finally {
    select.mockRestore();
  }
});

it('refuses a selection longer than 53 weeks', async () => {
  await expect(
    charts.operations.summary({
      template: 'volume-and-climbing',
      weekStart: '2029-01-08',
      weeks: 54,
    }),
  ).rejects.toThrow();
});

it('refuses unsupported filters before loading workspace records', async () => {
  const select = vi.spyOn(repositories.activity, 'select');
  try {
    for (const input of [
      { template: 'volume-and-climbing', sports: ['running'] },
      { template: 'volume-and-climbing', grouping: 'week' },
      { template: 'training-hours' },
    ])
      await expect(
        charts.operations.summary({ weekStart: '2028-02-27', weeks: 2, ...input }),
      ).rejects.toThrow();
    expect(select).not.toHaveBeenCalled();
  } finally {
    select.mockRestore();
  }
});

it('loads the chart while a save holds the write lock', async () => {
  const sql = connection();
  const workout = plannedWorkout(1, '2029-01-09', 5400);
  const night = nightRecord(2, '2029-01-09', 'hrvMilliseconds', 52);
  await sql`insert into training.records(kind,id,revision,data) values('workout',${workout.id},1,${sql.json(workout)})`;
  await sql`insert into activity_records.records(kind,id,revision,data) values('health',${night.id},1,${sql.json(night)})`;
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147001)`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const summary = await Promise.race([
        charts.operations.summary({
          template: 'resting-heart-rate-hrv',
          weekStart: '2029-01-08',
          weeks: 1,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The chart waited for the write lock')), 2000);
        }),
      ]);
      expect(summary.weeks).toEqual([{ weekStart: '2029-01-08' }]);
      expect(summary.nights).toMatchObject([{ date: '2029-01-09', hrvMilliseconds: 52 }]);
    } finally {
      clearTimeout(timer);
    }
  });
});

it('reads the phase target for future weeks', async () => {
  const sql = connection();
  const period = {
    id: chartsId(90),
    revision: 1,
    name: 'Spring build',
    role: 'build',
    startDate: '2029-03-05',
    endDate: '2029-03-18',
    weeklyDurationSeconds: {
      firstWeek: { min: 28800, max: 32400 },
      lastWeek: { min: 36000, max: 39600 },
    },
    weeklyDistanceMeters: null,
    weeklyElevationGainMeters: null,
  };
  await sql`insert into training.records(kind,id,revision,data) values('period',${period.id},1,${sql.json(period)})`;
  const summary = await charts.operations.summary({
    template: 'volume-and-climbing',
    weekStart: '2029-02-26',
    weeks: 3,
  });
  expect(summary.volume!.buckets.map((bucket) => bucket.targetSeconds)).toEqual([
    null,
    { min: 28800, max: 32400 },
    { min: 36000, max: 39600 },
  ]);
});

async function insertRecords(schema: string, kind: string, records: { id: string }[]) {
  const sql = connection();
  for (const record of records)
    await sql`insert into ${sql(schema + '.records')}(kind,id,revision,data) values(${kind},${record.id},1,${sql.json(record)})`;
}
async function seedWorkoutsAroundTheWeek() {
  await insertRecords('training', 'plan', [trainingPlan(20, '2029-01-01')]);
  await insertRecords('training', 'workout', [
    plannedWorkout(1, '2029-01-09', 3600),
    plannedWorkout(2, '2029-02-20', 3600),
    plannedWorkout(3, '2028-12-20', 3600),
    plannedWorkout(4, '2028-06-01', 3600),
    manuallyCompletedWorkout(5, '2028-06-02', '2029-01-10', 1800),
    manuallyCompletedWorkout(6, '2028-12-20', '2028-12-20', 2400),
    manuallyCompletedWorkout(7, '2028-10-01', '2028-10-01', 2700),
    planWorkout(8, 20, 10, 3000),
    planWorkout(9, 20, 40, 3000),
  ]);
  await insertRecords('activity_records', 'activity', [activity(30, '2029-01-11', 4200)]);
  await insertRecords('training', 'event', [trainingEvent(31, '2029-01-12', 'Winter trail')]);
}
async function summaryFromAllRecords(input: ChartsSummaryInput) {
  return chartsSummary(
    {
      ...emptyWorkspace(),
      plans: await repositories.plan.list('plan'),
      workouts: await repositories.workout.list('workout'),
      events: await repositories.event.list('event'),
      periods: await repositories.period.list('period'),
      activities: await repositories.activity.list('activity'),
    } as never,
    input,
  );
}
const loadedWorkoutIds = (select: { mock: { calls: unknown[][] } }) =>
  select.mock.calls.flatMap((call) => (call[1] as { ids: string[] }).ids).sort();

it('reads no workout or plan for resting heart rate and HRV', async () => {
  await seedWorkoutsAroundTheWeek();
  const select = vi.spyOn(repositories.workout, 'select');
  const list = vi.spyOn(repositories.workout, 'list');
  try {
    const input = {
      template: 'resting-heart-rate-hrv',
      weekStart: '2029-01-08',
      weeks: 1,
    } as const;
    const summary = await charts.operations.summary(input);
    expect(select).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalledWith('workout', expect.anything());
    expect(list).not.toHaveBeenCalledWith('plan', expect.anything());
    expect(summary.races).toEqual((await summaryFromAllRecords(input)).races);
  } finally {
    select.mockRestore();
    list.mockRestore();
  }
});

it('reads only the workouts of the weeks shown for volume and climbing, with the same numbers', async () => {
  await seedWorkoutsAroundTheWeek();
  const select = vi.spyOn(repositories.workout, 'select');
  try {
    const input = { template: 'volume-and-climbing', weekStart: '2029-01-08', weeks: 1 } as const;
    const summary = await charts.operations.summary(input);
    expect(loadedWorkoutIds(select)).toEqual([chartsId(1), chartsId(5), chartsId(8)]);
    expect(summary).toEqual(await summaryFromAllRecords(input));
    expect(summary.volume!.buckets[0]).toMatchObject({
      plannedSeconds: { value: 3600 + 3000, knownCount: 2 },
      recordedSeconds: { value: 4200 + 1800 },
    });
  } finally {
    select.mockRestore();
  }
});

it('reads the workouts of the 41 lead-in days for Estimated training load, with the same numbers', async () => {
  await seedWorkoutsAroundTheWeek();
  const select = vi.spyOn(repositories.workout, 'select');
  try {
    const input = {
      template: 'estimated-training-load',
      weekStart: '2029-01-08',
      weeks: 1,
    } as const;
    const summary = await charts.operations.summary(input);
    expect(loadedWorkoutIds(select)).toEqual([1, 3, 5, 6, 8].map((value) => chartsId(value)));
    expect(summary).toEqual(await summaryFromAllRecords(input));
    expect(summary.trainingLoadSessions.map((session) => session.date)).toEqual([
      '2028-12-20',
      '2029-01-10',
      '2029-01-11',
    ]);
  } finally {
    select.mockRestore();
  }
});
