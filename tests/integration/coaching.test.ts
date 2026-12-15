import { randomUUID } from 'node:crypto';
import { injurySchema } from '@athlete-panel/contracts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readHistory } from '../../plugins/agent-bridge/history';
import { approveConnection, startConnection } from '../../plugins/agent-bridge/connections';
import { addDays, todayInTimeZone } from '../../plugins/training/dates';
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

it('separates historical and planning follow-up, private notes and changes to existing feedback', async () => {
  const id = randomUUID(),
    workout = randomUUID(),
    date = history.to;
  const feedback = { discomfort: 'mild', injuryId: id, area: 'Knee' };
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'injury.create',
        values: { id, bodyPart: 'Knee', startDate: history.from, notes: 'Private onset' },
      },
      {
        action: 'injury.addProgress',
        id,
        expectedRevision: 1,
        values: { id: randomUUID(), date, status: 'stable', notes: 'Private progress' },
      },
      {
        action: 'workout.create',
        values: {
          id: workout,
          title: 'Run',
          sport: 'running',
          schedule: { kind: 'independent', date },
        },
      },
      {
        action: 'workout.complete',
        id: workout,
        expectedRevision: 1,
        values: { performedDate: date, status: 'completed', feedback, notes: 'Private workout' },
      },
    ],
  });
  const grant = (share: boolean) =>
    createGrant({
      version: 2,
      label: 'Feedback',
      history: {
        ...history,
        weekStartsOn: 1,
        categories: ['context', 'training'],
        includeFollowUp: share,
      },
      planning: {
        ...history,
        allowWorkoutLogs: true,
        includeFollowUp: share,
        allowFeedback: share,
      },
    });
  for (const share of [false, true]) {
    const { token } = await grant(share);
    const context = (await contextForToken(token)).context;
    const injuries = await readHistory(token, 'records', { category: 'injuries' });
    const workouts = await readHistory(token, 'records', { category: 'workouts' });
    expect(JSON.stringify({ context, injuries, workouts })).not.toContain('Private ');
    expect(injuries.records?.[0]?.data).toEqual(expect.objectContaining({ bodyPart: 'Knee' }));
    if (share) {
      expect(injuries.records?.[0]?.data).toMatchObject({ progress: [{ status: 'stable', date }] });
      const earlier = await readHistory(token, 'records', {
        category: 'injuries',
        from: history.from,
        to: '2025-01-31',
      });
      expect(earlier.records?.[0]?.data).toMatchObject({ progress: [] });
    }
    expect(context.workouts[0]?.completion?.feedback).toEqual(share ? feedback : undefined);
    if (share) {
      expect(workouts.records?.[0]?.data).toMatchObject({ feedback });
      await expect(
        draft(token, [
          {
            action: 'workout.complete',
            id: workout,
            expectedRevision: 1,
            values: { performedDate: date, status: 'completed', feedback: { discomfort: 'none' } },
          },
        ]),
      ).resolves.toHaveProperty('digest');
    } else {
      expect(workouts.records?.[0]?.data).not.toHaveProperty('feedback');
      expect(injuries.records?.[0]?.data).not.toHaveProperty('progress');
      const log = { action: 'workout.complete', id: workout, expectedRevision: 1 };
      await expect(
        draft(token, [{ ...log, values: { performedDate: date, status: 'skipped' } }]),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        draft(token, [{ ...log, values: { performedDate: date, status: 'completed', feedback } }]),
      ).rejects.toMatchObject({ status: 403 });
    }
  }
});

it('checks the injury period at both pairing and direct grant creation', async () => {
  const request = await startConnection({ label: 'Synthetic terminal' });
  const today = todayInTimeZone();
  const access = (to: string) => ({
    version: 2,
    label: 'Coach',
    history: null,
    expiresInHours: 24,
    planning: {
      from: today,
      to: today,
      includeNotes: false,
      includeFollowUp: true,
      injuryManagement: { from: today, to, create: true },
    },
  });
  const approve = (to: string) =>
    approveConnection({ ...access(to), id: request.id, code: request.code });
  const tomorrow = addDays(today, 1);
  const error = {
    code: 'invalid_period',
    status: 400,
    message: expect.stringContaining(today + ' in UTC'),
  };
  await expect(approve(tomorrow)).rejects.toMatchObject(error);
  await expect(createGrant(access(tomorrow))).rejects.toMatchObject(error);
  await expect(approve(today)).resolves.toMatchObject({ status: 'approved' });
  await expect(createGrant(access(today))).resolves.toHaveProperty('token');
});

it('requires correction rights for the resolution date to reopen an injury via progress', async () => {
  const id = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'injury.create', values: { id, bodyPart: 'Knee', startDate: history.from } },
      {
        action: 'injury.resolve',
        id,
        expectedRevision: 1,
        values: { id: randomUUID(), date: '2025-01-12' },
      },
    ],
  });
  const reopen = {
    action: 'injury.addProgress',
    id,
    expectedRevision: 1,
    values: { id: randomUUID(), date: history.to, status: 'active' },
  };
  const progress = { ...history, progress: true };
  const basic = await connect({ injuryManagement: progress });
  await expect(draft(basic.token, [reopen])).rejects.toMatchObject({
    code: 'forbidden',
    status: 403,
  });
  const edit = { ...progress, correct: true };
  // Keep the injury readable through planning while withholding its original closure date from edits.
  const narrow = await connect({ ...history, injuryManagement: { ...edit, from: '2025-01-13' } });
  await expect(draft(narrow.token, [reopen])).rejects.toMatchObject({
    code: 'forbidden',
    status: 403,
  });
  const allowed = await connect({ injuryManagement: edit });
  await applyProposal(await draft(allowed.token, [reopen]));
  expect((await loadWorkspace()).injuries[0]?.endDate).toBeNull();
  const close = {
    action: 'injury.updateProgress',
    id,
    progressId: reopen.values.id,
    expectedRevision: 2,
    values: { status: 'resolved' },
  };
  await expect(draft(allowed.token, [close])).rejects.toMatchObject({
    code: 'forbidden',
    status: 403,
  });
});
