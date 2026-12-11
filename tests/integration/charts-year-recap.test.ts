import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { chartsYearRecapSchema, emptyWorkspace } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import charts from '../../plugins/charts/server';
import { chartsYearRecap } from '../../plugins/charts/year-recap';
import { repositories } from '../../instance/services';
import {
  recapActivity,
  recapId,
  recapManualWorkout,
  recapRace,
  recapRaceReview,
} from '../fixtures/year-recap';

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

const thisYear = { year: 2026, lastDay: '2026-12-11' };
const yearRecap = charts.operations['year-recap'];

async function insertRecords(schema: string, kind: string, records: { id: string }[]) {
  const sql = connection();
  for (const record of records)
    await sql`insert into ${sql(schema + '.records')}(kind,id,revision,data) values(${kind},${record.id},1,${sql.json(record)})`;
}
async function seedTwoYears() {
  await insertRecords('activity_records', 'activity', [
    recapActivity(1, { date: '2026-03-02', minutes: 60, kilometers: 10, climbMeters: 200 }),
    recapActivity(2, { date: '2026-12-11', minutes: 90, sport: 'cycling', kilometers: 40 }),
    recapActivity(3, { date: '2026-12-12', minutes: 45 }),
    recapActivity(4, { date: '2025-03-02', minutes: 30, kilometers: 5 }),
    recapActivity(5, { date: '2025-12-12', minutes: 30 }),
    recapActivity(6, { date: '2024-12-31', minutes: 30 }),
  ]);
  await insertRecords('training', 'workout', [
    recapManualWorkout(10, { date: '2026-05-04', minutes: 40 }),
    recapManualWorkout(11, { date: '2025-05-04', minutes: 20 }),
    recapManualWorkout(12, { date: '2025-12-20', minutes: 20 }),
    recapManualWorkout(13, { date: '2027-01-05', minutes: 20 }),
  ]);
  await insertRecords('training', 'event', [
    recapRace(20, '2026-04-12', 'Synthetic trail'),
    recapRace(21, '2026-09-20', 'Synthetic ultra'),
    recapRace(22, '2027-03-01', 'Synthetic next year'),
  ]);
  await insertRecords('training', 'raceReview', [
    recapRaceReview(30, 20, '2026-04-12', 'finished', {
      seconds: 17460,
      kilometers: 42.2,
      climbMeters: 2300,
    }),
    recapRaceReview(31, 21, '2026-09-20', 'stoppedAtStation', null),
  ]);
}
async function recapFromAllRecords() {
  return chartsYearRecap(
    {
      ...emptyWorkspace(),
      plans: await repositories.plan.list('plan'),
      workouts: await repositories.workout.list('workout'),
      events: await repositories.event.list('event'),
      raceReviews: await repositories.raceReview.list('raceReview'),
      activities: await repositories.activity.list('activity'),
    } as never,
    thisYear,
  );
}

it('recaps the year and the same days of the year before from the stored records', async () => {
  await seedTwoYears();
  const recap = await yearRecap(thisYear);
  expect(chartsYearRecapSchema.parse(recap)).toEqual(recap);
  expect(recap.totals).toEqual({
    sessions: 3,
    activeDays: 3,
    durationSeconds: 3600 + 5400 + 2400,
    distanceMeters: 50000,
    elevationMeters: 200,
  });
  expect(recap.previousYearTotals).toMatchObject({
    sessions: 2,
    durationSeconds: 1800 + 1200,
  });
  expect(recap.sports.map(({ sport }) => sport)).toEqual([
    'cycling',
    'running',
    'fitness_equipment',
  ]);
  expect(recap).toEqual(await recapFromAllRecords());
});

it('reads only the workouts from 1 January of the year before to the last day', async () => {
  await seedTwoYears();
  const select = vi.spyOn(repositories.workout, 'select');
  const list = vi.spyOn(repositories.workout, 'list');
  try {
    await yearRecap(thisYear);
    const loadedIds = select.mock.calls
      .flatMap((call) => (call[1] as { ids: string[] }).ids)
      .sort();
    expect(loadedIds).toEqual([recapId(10), recapId(11), recapId(12)]);
    expect(list).not.toHaveBeenCalledWith('workout', expect.anything());
  } finally {
    select.mockRestore();
    list.mockRestore();
  }
});

it('lists the races of the year with the result of the finished ones only', async () => {
  await seedTwoYears();
  const { races } = await yearRecap(thisYear);
  expect(races).toEqual([
    {
      id: recapId(20),
      date: '2026-04-12',
      title: 'Synthetic trail',
      result: { durationSeconds: 17460, distanceMeters: 42200, elevationMeters: 2300 },
    },
    { id: recapId(21), date: '2026-09-20', title: 'Synthetic ultra', result: null },
  ]);
});

it('recaps a whole past year to 31 December', async () => {
  await seedTwoYears();
  const recap = await yearRecap({ year: 2025, lastDay: '2025-12-31' });
  expect(recap.totals).toMatchObject({ sessions: 4, durationSeconds: 1800 + 1800 + 1200 + 1200 });
  expect(recap.previousYearTotals).toMatchObject({ sessions: 1 });
});

it('recaps an empty year without a previous year', async () => {
  expect(await yearRecap(thisYear)).toEqual({
    totals: {
      sessions: 0,
      activeDays: 0,
      durationSeconds: null,
      distanceMeters: null,
      elevationMeters: null,
    },
    previousYearTotals: null,
    sports: [],
    days: [],
    highlights: {
      longestRun: null,
      longestOuting: null,
      biggestClimb: null,
      recordWeek: null,
      longestStreak: null,
    },
    races: [],
  });
});

it('refuses a last day outside the year', async () => {
  await expect(yearRecap({ year: 2026, lastDay: '2027-01-01' })).rejects.toThrow();
});

it('changes no stored record', async () => {
  await seedTwoYears();
  const sql = connection();
  const before = await sql`select id,revision,data from training.records order by id`;
  await yearRecap(thisYear);
  expect(await sql`select id,revision,data from training.records order by id`).toEqual(before);
});
