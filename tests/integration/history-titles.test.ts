import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate } from '../../plugins/training/service';
import { recentChanges } from '../../plugins/training/history-read';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.changes,host.idempotency,athlete.records,training.records`;
});
afterAll(closeDatabase);

const run = (...commands: CommandInput[]) =>
  mutate({ idempotencyKey: randomUUID(), commands }) as Promise<{ id: string }>;
const createRace = (id: string, title: string, date = '2027-08-29'): CommandInput => ({
  action: 'event.create',
  values: { id, title, kind: 'race', date },
});
const titles = async () => (await recentChanges()).map((entry) => entry.title);

describe('titles of the changes that belong to a race', () => {
  const alpineId = randomUUID();
  const coastId = randomUUID();
  const workoutId = randomUUID();

  it('names the race in each change to its plan, rehearsal and review', async () => {
    await run(createRace(alpineId, 'Alpine Trail 42', '2025-08-30'));
    await run({
      action: 'raceReview.create',
      values: {
        id: randomUUID(),
        eventId: alpineId,
        raceDate: '2025-08-30',
        planned: null,
        explanation: 'Cramps after the second climb',
      },
    });
    await run({
      action: 'racePlan.create',
      values: { id: randomUUID(), eventId: alpineId, target: 'Finish comfortably' },
    });
    await run({
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Long trail',
        sport: 'running',
        schedule: { kind: 'independent', date: '2025-08-01' },
      },
    });
    await run({
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: { status: 'completed', performedDate: '2025-08-01', durationSeconds: 9600 },
    });
    await run({
      action: 'rehearsal.create',
      values: {
        eventId: alpineId,
        workoutId,
        items: [],
        extraFluidMillilitres: 500,
        stomach: 'comfortable',
        conditions: '14 °C, dry',
        lesson: 'Same gels next time.',
      },
    });
    expect(await titles()).toEqual(
      expect.arrayContaining([
        'Created race plan: Alpine Trail 42',
        'Created race review: Alpine Trail 42',
        'Created fueling rehearsal: Alpine Trail 42',
      ]),
    );
  });

  it('names the race each plan belongs to when several races have one', async () => {
    const alpinePlanId = randomUUID();
    await run(createRace(alpineId, 'Alpine Trail 42'));
    await run(createRace(coastId, 'Coast Marathon'));
    await run({
      action: 'racePlan.create',
      values: { id: alpinePlanId, eventId: alpineId, target: 'Finish comfortably' },
    });
    await run({
      action: 'racePlan.create',
      values: { id: randomUUID(), eventId: coastId, target: 'Under 3 hours' },
    });
    await run({
      action: 'racePlan.update',
      id: alpinePlanId,
      expectedRevision: 1,
      values: { briefing: 'Start easy.' },
    });
    expect(await titles()).toEqual([
      'Updated race plan: Alpine Trail 42',
      'Created race plan: Coast Marathon',
      'Created race plan: Alpine Trail 42',
      'Created Coast Marathon',
      'Created Alpine Trail 42',
    ]);
  });

  it('shows the race renamed since the change, and the plain name once the race is deleted', async () => {
    await run(createRace(alpineId, 'Alpine Trail 42'));
    await run({
      action: 'racePlan.create',
      values: { id: randomUUID(), eventId: alpineId, target: 'Finish comfortably' },
    });
    await run({
      action: 'event.update',
      id: alpineId,
      expectedRevision: 1,
      values: { title: 'Alpine Trail 50' },
    });
    expect((await titles()).filter((title) => title.includes('race plan'))).toEqual([
      'Created race plan: Alpine Trail 50',
    ]);
    await run({ action: 'event.delete', id: alpineId, expectedRevision: 2 });
    expect((await titles()).filter((title) => title.includes('race plan'))).toEqual([
      'Created race plan',
    ]);
  });
});

describe('titles of the changes to a phase and to the profile', () => {
  const phaseId = randomUUID();

  it('names the phase by its name', async () => {
    await run({
      action: 'period.create',
      values: {
        id: phaseId,
        name: 'Base',
        role: 'base',
        startDate: '2027-01-04',
        endDate: '2027-03-28',
      },
    });
    await run({
      action: 'period.update',
      id: phaseId,
      expectedRevision: 1,
      values: { focus: 'Easy volume' },
    });
    await run({ action: 'period.delete', id: phaseId, expectedRevision: 2 });
    expect(await titles()).toEqual([
      'Deleted phase: Base',
      'Updated phase: Base',
      'Created phase: Base',
    ]);
  });

  it('says the profile was updated', async () => {
    await run({
      action: 'profile.set',
      expectedRevision: null,
      values: { timezone: 'Europe/Paris' },
    });
    expect(await titles()).toEqual(['Updated your profile']);
  });
});
