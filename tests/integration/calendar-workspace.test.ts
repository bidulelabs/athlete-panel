import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { planSchema, workoutSchema, type Workout } from '@athlete-panel/contracts';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { linkCandidates } from '../../plugins/training/calendar-read';
import { trainingRepository } from '../../plugins/training/repository';
import { weeklySummary } from '../../plugins/training/summary';
import { calendarFixture, calendarId as id } from '../fixtures/calendar';
import { isolatedDatabaseUrl } from '../support/test-database';

const database = isolatedDatabaseUrl();
const week = { from: '2030-01-07', to: '2030-01-13' };
const {
  plans: [plan],
  activities: [ride],
  workouts: [linked],
} = calendarFixture();
function run(n: number, date: string, extra: Partial<Workout> = {}) {
  return workoutSchema.parse({
    id: id(n),
    revision: 1,
    title: `Run ${n}`,
    sport: 'running',
    durationSeconds: 1800,
    schedule: { kind: 'independent', date },
    ...extra,
  });
}
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = database;
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate training.records, activity_records.records`;
});
afterAll(closeDatabase);

it('matches planned, performed and imported dates across both week boundaries', async () => {
  const unscheduled = planSchema.parse({ ...plan, id: id(50), startDate: null });
  const nextWeek = { ...ride!, id: id(51), externalId: 'later-ride', localDate: '2030-01-14' };
  const corrected = { ...ride!, id: id(52), externalId: 'corrected-ride', localDate: '2030-01-15' };
  await transaction(async (tx) => {
    await trainingRepository.saveMany('plan', [plan!, unscheduled], tx);
    await recordsRepository.saveMany('activity', [ride!, nextWeek, corrected], tx);
    await trainingRepository.saveMany(
      'workout',
      [
        // Prescribed on the last day of the week, recorded the following Monday.
        {
          ...linked!,
          schedule: { kind: 'plan', planId: plan!.id, day: 7 },
          completion: {
            ...linked!.completion!,
            activityId: nextWeek.id,
            performedDate: nextWeek.localDate,
          },
        },
        // The recording moved into the week after import; the stored completion still has Sunday.
        {
          ...linked!,
          id: id(53),
          schedule: { kind: 'independent', date: '2030-01-06' },
          completion: {
            ...linked!.completion!,
            performedDate: '2030-01-06',
          },
        },
        // Only a superseded imported date is inside the range.
        {
          ...linked!,
          id: id(54),
          schedule: { kind: 'independent', date: '2030-01-15' },
          completion: {
            ...linked!.completion!,
            activityId: corrected.id,
            performedDate: week.to,
          },
        },
        run(55, week.from),
        run(56, '2030-01-06', {
          completion: {
            status: 'completed',
            source: 'manual',
            activityId: null,
            performedDate: week.to,
            durationSeconds: 1500,
            distanceMeters: null,
            rpe: null,
            reason: '',
          },
        }),
        run(57, week.to, { schedule: { kind: 'plan', planId: unscheduled.id, day: 1 } }),
        run(58, week.to, { schedule: { kind: 'plan', planId: plan!.id, day: 90 } }),
        run(59, week.to),
      ],
      tx,
    );
    await trainingRepository.remove('workout', id(59), tx);
  });
  const { state } = await readWorkspaceResponse(week);
  expect(state.workouts.map((w) => w.id)).toEqual([linked!.id, id(53), id(55), id(56)]);
  expect(state.activities.map((a) => a.id)).toEqual([ride!.id, nextWeek.id]);
  expect(state.workouts.find((w) => w.id === id(53))?.completion?.performedDate).toBe(week.from);
  const totals = weeklySummary(state, week.from);
  expect(totals.planned.sessions).toBe(2);
  expect(totals.actual.sessions).toBe(2);
  expect(totals.actual.durationSeconds.value).toBe(5220);
  expect(totals).toEqual(
    weeklySummary((await readWorkspaceResponse(week, 'all')).state, week.from),
  );
  const plans = await readWorkspaceResponse(week, 'plans');
  expect(plans.state.workouts.map((w) => w.id)).toEqual([
    linked!.id,
    id(53),
    id(55),
    id(56),
    id(57),
    id(58),
  ]);
  const candidates = await linkCandidates({ sport: 'running', localDate: week.from });
  expect(candidates.map((w) => w.id)).toEqual([id(55), id(56), id(58)]);
});

it('keeps the same week and payload size with a thousand unrelated historical workouts', async () => {
  const empty = await readWorkspaceResponse(week);
  expect(empty.hasWorkouts).toBe(false);
  await transaction((tx) => trainingRepository.save('workout', run(1, week.from), tx));
  const before = await readWorkspaceResponse(week);
  await transaction((tx) =>
    trainingRepository.saveMany(
      'workout',
      Array.from({ length: 1000 }, (_, i) => run(i + 2, '2020-01-01')),
      tx,
    ),
  );
  const after = await readWorkspaceResponse(week);
  expect(after.state.workouts).toEqual([run(1, week.from)]);
  expect(Buffer.byteLength(JSON.stringify(after))).toBe(Buffer.byteLength(JSON.stringify(before)));
  const otherWeek = await readWorkspaceResponse({ from: '2021-01-01', to: '2021-01-07' });
  expect(otherWeek.state.workouts).toEqual([]);
  expect(otherWeek.hasWorkouts).toBe(true);
});

it('opens alongside a domain write and keeps the same committed data throughout a snapshot', async () => {
  const workout = run(1, week.from);
  await transaction((tx) => trainingRepository.save('workout', workout, tx));
  await readSnapshot(async (snapshot) => {
    expect((await snapshot`show transaction_read_only`)[0]?.transaction_read_only).toBe('on');
    expect((await snapshot`show transaction_isolation`)[0]?.transaction_isolation).toBe(
      'repeatable read',
    );
    const original = await trainingRepository.list('workout', snapshot);
    await transaction(async (writer) => {
      await trainingRepository.save(
        'workout',
        { ...workout, revision: 2, title: 'Edited' },
        writer,
      );
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const calendar = await Promise.race([
          readWorkspaceResponse(week),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () => reject(new Error('Calendar waited for the domain write lock')),
              3000,
            );
          }),
        ]);
        expect(calendar.state.workouts).toEqual([workout]);
      } finally {
        clearTimeout(timeout);
      }
    });
    expect(await trainingRepository.list('workout', snapshot)).toEqual(original);
  });
  expect((await readWorkspaceResponse(week)).state.workouts[0]?.revision).toBe(2);
});
