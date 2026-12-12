import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { weekDuplicateCommands } from '../../plugins/calendar/week-duplicate';
import { mutate, undoChange } from '../../plugins/training/service';

const url = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.changes,host.idempotency,athlete.records,training.records`;
});
afterAll(closeDatabase);

const planId = randomUUID();
const sourceStart = '2026-03-23';
const nextWeek = '2026-03-30';

async function savedWeek() {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'plan.create', values: { id: planId, title: 'Spring', startDate: '2026-03-25' } },
      {
        action: 'workout.create',
        values: {
          id: randomUUID(),
          title: 'Monday run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-03-23' },
        },
      },
      {
        action: 'workout.create',
        values: {
          id: randomUUID(),
          title: 'Plan day one',
          sport: 'cycling',
          schedule: { kind: 'plan', planId, day: 1 },
        },
      },
      {
        action: 'workout.create',
        values: {
          id: randomUUID(),
          title: 'Plan day five',
          sport: 'cycling',
          schedule: { kind: 'plan', planId, day: 5 },
        },
      },
    ],
  });
  return loadWorkspace();
}
const historyRows = async () => (await connection()`select id from host.changes`).length;

it('saves a duplicated week as one history entry and one undo removes every copy', async () => {
  const before = await savedWeek();
  const rowsBefore = await historyRows();
  const { commands } = weekDuplicateCommands(before, sourceStart, nextWeek);
  expect(commands).toHaveLength(3);
  const saved = await mutate({ idempotencyKey: randomUUID(), commands });
  expect(await historyRows()).toBe(rowsBefore + 1);
  expect(saved.changes).toHaveLength(3);
  const after = await loadWorkspace();
  expect(after.workouts).toHaveLength(6);
  expect(after.workouts.filter((workout) => workout.completion !== null)).toEqual([]);
  expect(after.workouts.filter((workout) => workout.revision !== 1)).toEqual([]);
  await undoChange({ id: saved.id!, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts.map((workout) => workout.id).sort()).toEqual(
    before.workouts.map((workout) => workout.id).sort(),
  );
});
