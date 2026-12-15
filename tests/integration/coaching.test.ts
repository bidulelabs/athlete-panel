import { randomUUID } from 'node:crypto';
import { injurySchema } from '@athlete-panel/contracts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate } from '../../plugins/training/service';
import { loadWorkspace } from '../../instance/services';

import {
  applyProposal,
  contextForToken,
  createGrant,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
const url = isolatedDatabaseUrl();
const range = { from: '2026-11-01', to: '2027-01-31' };
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,garmin.coverage`;
  await connection()`delete from host.settings where key in ('maintenance','garmin','onboarding','worker','lastBackup','backupAttempt','backupSchedule')`;
});
afterAll(closeDatabase);

const history = { from: '2025-01-01', to: '2025-02-01' };
const manage = {
  ...history,
  create: true,
  progress: true,
  correct: true,
  resolve: true,
  delete: true,
};
const connect = (rights = {}) =>
  createGrant({
    version: 2,
    label: 'Synthetic coach',
    history: null,
    planning: { ...range, includeFollowUp: true, injuryManagement: manage, ...rights },
  });
async function draft(token: string, commands: unknown[]) {
  const { contextDigest } = await contextForToken(token);
  const { id, digest } = await submitProposal(token, {
    summary: 'Synthetic change',
    contextDigest,
    commands,
    idempotencyKey: randomUUID(),
  });
  return { id, digest, idempotencyKey: randomUUID() };
}
it('reviews and applies a workout when the final injury report falls outside the shared period', async () => {
  const id = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'injury.create', values: { id, bodyPart: 'Knee', startDate: history.from } },
      {
        action: 'injury.addProgress',
        id,
        expectedRevision: 1,
        values: { id: randomUUID(), date: '2025-01-12', status: 'improving', notes: 'Private' },
      },
      {
        action: 'injury.resolve',
        id,
        expectedRevision: 1,
        values: { id: randomUUID(), date: history.to, tolerated: 'Outside grant' },
      },
    ],
  });
  const { token } = await connect({ injuryManagement: { ...manage, to: '2025-01-31' } });
  const { context } = await contextForToken(token);
  const shared = context.injuries[0]!;
  expect(shared.endDate).toBe(history.to);
  expect(shared.progress).toEqual([
    { id: expect.any(String), date: '2025-01-12', status: 'improving' },
  ]);
  expect(injurySchema.safeParse(shared).success).toBe(false);
  const input = await draft(token, [
    {
      action: 'workout.create',
      values: {
        title: 'Easy ride',
        sport: 'cycling',
        schedule: { kind: 'independent', date: range.from },
      },
    },
  ]);
  expect((await reviewProposal({ id: input.id, digest: input.digest })).applicability).toBe(
    'ready',
  );
  await applyProposal(input);
  const saved = await loadWorkspace();
  expect(saved.workouts[0]?.title).toBe('Easy ride');
  expect(saved.injuries[0]?.progress).toHaveLength(2);
});

it('requires explicit notes access when proposing a new injury', async () => {
  const injury = {
    action: 'injury.create',
    values: { bodyPart: 'Knee', startDate: history.from, notes: 'Private follow-up' },
  };
  const withoutNotes = await connect({ includeNotes: false });
  await expect(draft(withoutNotes.token, [injury])).rejects.toMatchObject({
    code: 'forbidden',
    status: 403,
  });
  const withNotes = await connect({ includeNotes: true });
  await applyProposal(await draft(withNotes.token, [injury]));
  expect((await loadWorkspace()).injuries[0]?.notes).toBe(injury.values.notes);
  expect((await contextForToken(withoutNotes.token)).context.injuries[0]?.notes).toBe('');
});

it('guards progress, corrections and per-record deletion at submission and apply, then restores history', async () => {
  const { token } = await connect();
  const old = await createGrant({ label: 'Older', ...range });
  const id = randomUUID(),
    progressId = randomUUID();
  const create = {
    action: 'injury.create',
    values: { id, bodyPart: 'Left knee', startDate: history.from },
  };
  await expect(draft(old.token, [create])).rejects.toMatchObject({ status: 403 });
  await applyProposal(
    await draft(token, [
      create,
      {
        action: 'injury.addProgress',
        id,
        expectedRevision: 1,
        values: { date: '2025-01-12', status: 'improving', id: progressId },
      },
    ]),
  );
  expect((await contextForToken(old.token)).context.injuries[0]?.progress).toBeUndefined();
  const correct = {
    action: 'injury.updateProgress',
    id,
    expectedRevision: 1,
    progressId,
    values: { date: '2025-01-16', limitations: 'Descents' },
  };
  const narrow = await connect({ injuryManagement: { ...manage, from: '2025-01-15' } });
  await expect(draft(narrow.token, [correct])).rejects.toMatchObject({ status: 403 });
  await applyProposal(await draft(token, [correct]));
  await applyProposal(
    await draft(token, [
      {
        action: 'injury.resolve',
        id,
        expectedRevision: 2,
        values: { id: randomUUID(), date: history.to },
      },
    ]),
  );
  const workoutId = randomUUID();
  const feedback = { injuryId: id, discomfort: 'mild', area: 'Left knee' };
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Easy',
          sport: 'running',
          schedule: { kind: 'independent', date: history.to },
        },
      },
      {
        action: 'workout.complete',
        id: workoutId,
        expectedRevision: 1,
        values: { performedDate: history.to, status: 'completed', feedback },
      },
    ],
  });
  const remove = { action: 'injury.delete', id, expectedRevision: 3 };
  await expect(draft(narrow.token, [remove])).rejects.toMatchObject({ status: 403 });
  const input = await draft(token, [remove]);
  await expect(applyProposal(input)).rejects.toMatchObject({ code: 'confirmation_required' });
  await expect(
    applyProposal({ ...input, confirmedInjuryDeletes: [randomUUID()] }),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  const applied = await applyProposal({ ...input, confirmedInjuryDeletes: [id] });
  expect((await loadWorkspace()).injuries).toHaveLength(0);
  expect((await loadWorkspace()).workouts[0]?.completion?.feedback).toEqual(feedback);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).injuries[0]).toMatchObject({
    id,
    endDate: history.to,
    progress: [{ id: progressId, limitations: 'Descents' }, { status: 'resolved' }],
  });
});
