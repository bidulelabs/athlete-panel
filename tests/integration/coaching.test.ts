import { approveConnection } from '../support/legacy-connection';
import { seedProviders } from '../support/providers';
import {
  coachingHistory,
  coachingHistoryForToken,
  setDecisionVisibility,
} from '../../plugins/agent-bridge/coaching-memory';
import { randomUUID } from 'node:crypto';
import { injurySchema } from '@athlete-panel/contracts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readHistory } from '../../plugins/agent-bridge/history';
import { startConnection } from '../../plugins/agent-bridge/connections';
import { addDays, todayInTimeZone } from '../../plugins/training/dates';
import { mutate } from '../../plugins/training/service';
import { loadWorkspace } from '../../instance/services';

import {
  applyProposal,
  proposalDetails,
  rejectProposal,
  revokeGrant,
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
  await seedProviders('garmin');
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,garmin.coverage`;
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
  const feedback = { discomfort: 'mild', injuryId: id, area: 'Knee', limiters: ['legs', 'heat'] };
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
        values: {
          performedDate: date,
          status: 'completed',
          feedback: { ...feedback, limiterNote: 'Private heat' },
          notes: 'Private workout',
        },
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
    const summary = await readHistory(token, 'summary', { category: 'workouts' });
    const reports = summary.summaries?.find((r) => r.category === 'feedback');
    expect(reports?.limitations).toEqual(
      share
        ? { eligible: 1, missing: 0, unknown: 0, none: 0, factors: { legs: 1, heat: 1 } }
        : undefined,
    );
    if (share) {
      expect(workouts.records?.[0]?.data).toMatchObject({
        reportedSource: {
          id: workout,
          date,
          source: 'workout',
          revision: 1,
          limiters: feedback.limiters,
        },
      });
      for (const change of [null, { limiterNote: 'Guess' }])
        await expect(
          draft(token, [
            {
              action: 'workout.complete',
              id: workout,
              expectedRevision: 1,
              values: { performedDate: date, status: 'completed', feedback: change },
            },
          ]),
        ).rejects.toMatchObject({ status: 403 });
    }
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
  await connection()`delete from host.request_budgets where namespace='agent-enrollment'`;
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

it('persists preferences across approved sessions without exposing them to older grants', async () => {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'profile.set', expectedRevision: null, values: { displayName: 'Synthetic owner' } },
    ],
  });
  const write = await connect({ includeCoachingPreferences: true, allowCoachingPreferences: true });
  const old = await connect();
  const cmd = {
    action: 'coachingPreferences.update',
    expectedRevision: 1,
    values: { ambition: 'ambitious' },
  };
  await expect(draft(old.token, [cmd])).rejects.toMatchObject({ status: 403 });
  await applyProposal(await draft(write.token, [cmd]));
  const read = await connect({ includeCoachingPreferences: true });
  const profile = (await contextForToken(read.token)).context.profile;
  expect(profile?.coachingPreferences).toEqual({ ambition: 'ambitious', variety: 'balanced' });
  expect((await contextForToken(old.token)).context.profile?.coachingPreferences).toBeUndefined();
  await expect(draft(read.token, [{ ...cmd, expectedRevision: 2 }])).rejects.toMatchObject({
    status: 403,
  });
});
it('pages actual results by performed date independently of prescriptions', async () => {
  const id = randomUUID(),
    date = history.from,
    performedDate = history.to;
  const exercises = ['Squat', 'Step up'].map((name) => ({ name, sets: 3, repetitions: '8' }));
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Strength',
          sport: 'fitness_equipment',
          sportSubgroup: 'strength_training',
          schedule: { kind: 'independent', date },
          exercises,
        },
      },
      {
        action: 'workout.complete',
        id,
        expectedRevision: 1,
        values: { performedDate, status: 'completed' },
        exerciseSets: [
          {
            exerciseId: 'slot-2',
            exerciseName: 'Step up',
            sets: { reps: [9, null, 7], perSide: true },
          },
        ],
      },
      {
        action: 'workout.logStrengthLoads',
        id,
        expectedRevision: 1,
        loads: [
          { exerciseId: 'slot-1', exerciseName: 'Squat', load: { weightKg: 0 } },
          {
            exerciseId: 'slot-2',
            exerciseName: 'Step up',
            load: { weightKg: 16, equipment: '2 x 8 kg' },
          },
        ],
      },
    ],
  });
  const grant = (approved: boolean) =>
    createGrant({
      label: 'Synthetic history',
      version: 2,
      history: {
        ...history,
        categories: ['training'],
        weekStartsOn: 1,
        ...(approved ? { includePerformedExercises: true } : {}),
      },
      planning: null,
    });
  const { token } = await grant(true);
  const query = { category: 'workouts', recordId: id, section: 'performedExercises', limit: 1 };
  await expect(readHistory((await grant(false)).token, 'records', query)).rejects.toMatchObject({
    status: 403,
  });
  expect((await readHistory(token, 'records', { ...query, to: date })).records).toEqual([]);
  const first = await readHistory(token, 'records', { ...query, from: performedDate });
  expect(first.records?.[0]?.data).toMatchObject({
    performedDate,
    part: { exerciseId: 'slot-1', exerciseName: 'Squat', weightKg: 0, reps: null },
  });
  expect(first.nextCursor).toBeTruthy();
  const second = await readHistory(token, 'records', {
    ...query,
    from: performedDate,
    reviewToken: first.reviewToken,
    cursor: first.nextCursor,
  });
  expect(second.records?.[0]?.data).toMatchObject({
    part: {
      exerciseId: 'slot-2',
      weightKg: 16,
      equipment: '2 x 8 kg',
      reps: [9, null, 7],
      perSide: true,
    },
  });
});

it('reports an unknown weight for recorded sets and no rows for an older completion without results', async () => {
  const setsOnly = randomUUID(),
    legacy = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [setsOnly, legacy].flatMap((id) => [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Strength',
          sport: 'fitness_equipment',
          sportSubgroup: 'strength_training',
          schedule: { kind: 'independent', date: history.from },
          exercises: [{ name: 'Squat', sets: 2, repetitions: '8', weightKg: 16 }],
        },
      },
      {
        action: 'workout.complete',
        id,
        expectedRevision: 1,
        values: { status: 'completed', performedDate: history.from },
        ...(id === setsOnly
          ? {
              exerciseSets: [
                {
                  exerciseId: 'slot-1',
                  exerciseName: 'Squat',
                  sets: { reps: [8, 7], perSide: false },
                },
              ],
            }
          : {}),
      },
    ]),
  });
  const { token } = await createGrant({
    version: 2,
    label: 'Strength history',
    history: {
      ...history,
      categories: ['training'],
      weekStartsOn: 1,
      includePerformedExercises: true,
    },
    planning: null,
  });
  const actual = async (recordId: string) =>
    (
      await readHistory(token, 'records', {
        category: 'workouts',
        recordId,
        section: 'performedExercises',
      })
    ).records;
  expect(await actual(setsOnly)).toMatchObject([
    {
      data: {
        part: {
          exerciseId: 'slot-1',
          exerciseName: 'Squat',
          reps: [8, 7],
          weightKg: null,
        },
      },
    },
  ]);
  expect(await actual(legacy)).toEqual([]);
});

const decision = {
  objective: 'Hill endurance',
  decision: 'Keep two strength sessions',
  rationale: 'Consistent benchmark work',
  reassess: 'Training load',
  nextProgression: 'Longer climbs',
};
async function program(token: string, index: number, extra = {}) {
  const { contextDigest } = await contextForToken(token);
  const { id, digest } = await submitProposal(token, {
    summary: 'Build block ' + index,
    contextDigest,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          title: 'Run ' + index,
          sport: 'running',
          schedule: { kind: 'independent', date: range.to },
        },
      },
    ],
    coachingDecision: { ...decision, objective: 'Hill endurance ' + index },
    ...extra,
  });
  return { id, digest, idempotencyKey: randomUUID() };
}
it('reads decisions for advice without creating a planning snapshot or acquiring write rights', async () => {
  const author = await connect({ allowCoachingDecision: true });
  const applied = await program(author.token, 1);
  await applyProposal(applied);
  const historyOnly = await createGrant({
    version: 2,
    label: 'History only',
    history: { ...history, weekStartsOn: 1, categories: ['context'] },
    planning: null,
  });
  for (const denied of [historyOnly, author])
    await expect(coachingHistoryForToken(denied.token)).rejects.toMatchObject({ status: 403 });

  const { grant, token } = await connect({ includeCoachingHistory: true });
  const rows = await coachingHistoryForToken(token);
  expect(rows).toEqual([
    {
      proposalId: applied.id,
      appliedAt: expect.any(String),
      decision: { ...decision, objective: 'Hill endurance 1' },
    },
  ]);
  expect(
    await connection()`select 1 from agent_bridge.planning_reads where grant_id=${grant.id}`,
  ).toHaveLength(0);
  expect(rows).toEqual((await contextForToken(token)).context.coachingHistory);
  await expect(program(token, 2)).rejects.toMatchObject({ status: 403 });
  await setDecisionVisibility({ proposalId: applied.id, hidden: true });
  expect(await coachingHistoryForToken(token)).toEqual([]);
  await revokeGrant({ id: grant.id });
  await expect(coachingHistoryForToken(token)).rejects.toMatchObject({ status: 401 });
  const expired = await connect({ includeCoachingHistory: true });
  await connection()`update host.grants set expires_at=now() where id=${expired.grant.id}`;
  await expect(coachingHistoryForToken(expired.token)).rejects.toMatchObject({ status: 401 });
});
it('reviews and binds decisions to approved training, excludes rejected, undone, superseded and hidden records before limiting history', async () => {
  const old = await connect();
  const { token } = await connect({ includeCoachingHistory: true, allowCoachingDecision: true });
  const memory = async () => (await contextForToken(token)).context.coachingHistory!;
  await expect(program(old.token, 1)).rejects.toMatchObject({ status: 403 });
  const rejected = await program(token, 0);
  expect((await proposalDetails(rejected)).coachingDecision?.objective).toBe('Hill endurance 0');
  expect(await memory()).toEqual([]);
  await rejectProposal({ id: rejected.id });
  const predecessor = await program(token, 1);
  const revision = await program(token, 2, { replaces: [predecessor.id] });
  await applyProposal(revision);
  expect((await memory()).map((i) => i.proposalId)).toEqual([revision.id]);
  expect((await contextForToken(old.token)).context).not.toHaveProperty('coachingHistory');
  const applied = [];
  for (let n = 3; n <= 14; n++) applied.push(await applyProposal(await program(token, n)));
  expect((await memory()).map((i) => i.proposalId)).toEqual(
    applied
      .slice(-10)
      .reverse()
      .map((c) => c.proposalId),
  );
  const newest = applied.at(-1)!;
  await undoChange({ id: newest.id, idempotencyKey: randomUUID() });
  const proposalId = applied.at(-2)!.proposalId;
  const pending = await program(token, 15);
  await setDecisionVisibility({ proposalId, hidden: true });
  expect(
    (await reviewProposal({ id: pending.id, digest: pending.digest })).coachingHistoryChanged,
  ).toBe(true);
  expect((await memory()).map((i) => i.proposalId)).toEqual(
    applied
      .slice(0, -2)
      .reverse()
      .map((c) => c.proposalId),
  );
  expect(await coachingHistory()).toHaveLength(13);
  await setDecisionVisibility({ proposalId, hidden: false });
  expect((await memory())[0]?.proposalId).toBe(proposalId);
});
it('requires a fresh review after a visibility change and makes undone decisions read-only', async () => {
  const { token } = await connect({ includeCoachingHistory: true, allowCoachingDecision: true });
  const first = await applyProposal(await program(token, 1));
  const pending = await program(token, 2);
  const input = { id: pending.id, digest: pending.digest };
  const reviewed = await reviewProposal(input);
  expect(reviewed.applicability).toBe('ready');
  await setDecisionVisibility({ proposalId: first.proposalId, hidden: true });
  await expect(
    applyProposal({ ...pending, reviewedContextDigest: reviewed.currentContextDigest }),
  ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  expect((await loadWorkspace()).workouts).toHaveLength(1);
  const current = await reviewProposal(input);
  expect(current.applicability).toBe('review-required');
  expect(current.coachingHistoryChanged).toBe(true);
  expect(current.currentContextDigest).not.toBe(reviewed.currentContextDigest);
  const applied = await applyProposal({
    ...pending,
    reviewedContextDigest: current.currentContextDigest,
  });
  expect((await loadWorkspace()).workouts).toHaveLength(2);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  await expect(
    setDecisionVisibility({ proposalId: pending.id, hidden: true }),
  ).rejects.toMatchObject({ code: 'not_found', status: 404 });
  expect((await coachingHistory()).find((row) => row.proposalId === pending.id)).toMatchObject({
    undone: true,
    hidden: false,
  });
});

it('requires both decision permission and a programming command to save a decision', async () => {
  const readOnly = await connect({ includeCoachingHistory: true, allowCoachingDecision: false });
  await expect(program(readOnly.token, 1)).rejects.toMatchObject({
    code: 'forbidden',
    status: 403,
  });
  const { token } = await connect({ allowCoachingDecision: true });
  const injury = { action: 'injury.create', values: { bodyPart: 'Knee', startDate: history.from } };
  await expect(program(token, 2, { commands: [injury] })).rejects.toMatchObject({
    code: 'invalid_decision',
    status: 400,
  });
  await expect(draft(token, [injury])).resolves.toHaveProperty('digest');
  const workout = await program(token, 3);
  expect((await proposalDetails(workout)).coachingDecision?.objective).toBe('Hill endurance 3');
});

it('trims decision text and validates required and optional fields at submission', async () => {
  const { token } = await connect({ allowCoachingDecision: true });
  for (const invalid of [
    { objective: 'x'.repeat(401) },
    { decision: '' },
    { rationale: '   ' },
    { reassess: '' },
    { nextProgression: '  ' },
    { privateNotes: 'Blocked' },
  ]) {
    await expect(
      program(token, 1, { coachingDecision: { ...decision, ...invalid } }),
    ).rejects.toMatchObject({ name: 'ZodError' });
  }
  const objective = 'x'.repeat(400);
  const input = await program(token, 2, {
    coachingDecision: { ...decision, objective: ' ' + objective + ' ' },
  });
  expect((await proposalDetails(input)).coachingDecision?.objective).toBe(objective);
});

async function changeSavedDecision(id: string) {
  await connection()`update agent_bridge.coaching_decisions set decision=${connection().json({ ...decision, objective: 'Changed' })} where proposal_id=${id}`;
}

it('rejects altered pending decisions during review and application', async () => {
  const { token } = await connect({ allowCoachingDecision: true });
  const input = await program(token, 2);
  await changeSavedDecision(input.id);
  const mismatch = { code: 'digest_mismatch', status: 409 };
  await expect(proposalDetails(input)).rejects.toMatchObject(mismatch);
  await expect(applyProposal(input)).rejects.toMatchObject(mismatch);
  expect((await loadWorkspace()).workouts).toHaveLength(0);
});

it('rejects altered applied decisions in owner history and assistant context', async () => {
  const { token } = await connect({ allowCoachingDecision: true, includeCoachingHistory: true });
  const input = await program(token, 1);
  await applyProposal(input);
  expect(await coachingHistory()).toHaveLength(1);
  expect((await contextForToken(token)).context.coachingHistory).toHaveLength(1);
  await changeSavedDecision(input.id);
  const mismatch = { code: 'digest_mismatch', status: 409 };
  await expect(coachingHistory()).rejects.toMatchObject(mismatch);
  await expect(coachingHistoryForToken(token)).rejects.toMatchObject(mismatch);
  await expect(contextForToken(token)).rejects.toMatchObject(mismatch);
});

it('saves and undoes equipment without extending history or existing coaching access', async () => {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [{ action: 'profile.set', expectedRevision: null, values: { goals: 'Trail' } }],
  });
  const { token } = await createGrant({
    version: 2,
    label: 'Existing',
    planning: { ...range, includeCoachingPreferences: true, allowCoachingPreferences: true },
    history: { ...history, weekStartsOn: 1, categories: ['context'] },
  });
  const location = randomUUID();
  const values = {
    defaultLocationId: location,
    locations: [
      {
        id: location,
        name: 'Private garage',
        mode: 'complete',
        items: [{ equipmentId: 'rings', type: 'available' }],
      },
    ],
    preferences: { rings: 'preferred' },
    custom: [],
  };
  const update = { action: 'equipmentPreferences.update', expectedRevision: 1, values };
  const saved = await mutate({ idempotencyKey: randomUUID(), commands: [update] });
  expect((await loadWorkspace()).profile).toMatchObject({
    equipmentPreferences: values,
    goals: 'Trail',
  });
  expect((await contextForToken(token)).context.profile).not.toHaveProperty('equipmentPreferences');
  expect((await readHistory(token, 'context')).profile).not.toHaveProperty('equipmentPreferences');
  await expect(mutate({ idempotencyKey: randomUUID(), commands: [update] })).rejects.toMatchObject({
    status: 409,
  });
  await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile).not.toHaveProperty('equipmentPreferences');
});

it('preserves equipment on duplication and archive, shares prescriptions without the location and records actuals separately', async () => {
  const id = randomUUID(),
    location = randomUUID(),
    copy = randomUUID();
  const schedule = { kind: 'independent', date: range.from };
  const equipment = [
    { equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 12 },
    { equipmentId: 'bench' },
  ];
  const values = {
    id,
    title: 'Press',
    schedule,
    sport: 'fitness_equipment',
    trainingLocationId: location,
    exercises: [{ name: 'Bench press', id: 'slot-1', equipment }],
  };
  const home = { id: location, name: 'Home', mode: 'partial', items: [] };
  const prefs = { locations: [home], defaultLocationId: location, preferences: {}, custom: [] };
  const run = (...commands: unknown[]) => mutate({ idempotencyKey: randomUUID(), commands });
  await run({ action: 'profile.set', expectedRevision: null, values: { goals: 'Strength' } });
  await run(
    { action: 'equipmentPreferences.update', expectedRevision: 1, values: prefs },
    { action: 'workout.create', values },
  );
  const { token } = await connect();
  const shared = (await contextForToken(token)).context.workouts[0]!;
  expect(shared).not.toHaveProperty('trainingLocationId');
  expect(shared.exercises![0]!.equipment).toEqual(equipment);
  await expect(
    draft(token, [
      {
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { trainingLocationId: location },
      },
    ]),
  ).rejects.toMatchObject({ status: 403 });
  await run(
    { action: 'workout.duplicate', id, expectedRevision: 1, values: { id: copy, schedule } },
    {
      action: 'equipmentPreferences.update',
      expectedRevision: 2,
      values: { ...prefs, defaultLocationId: null, locations: [{ ...home, archived: true }] },
    },
  );
  await run(
    {
      action: 'workout.complete',
      id,
      expectedRevision: 1,
      values: { performedDate: history.from, status: 'completed' },
    },
    {
      action: 'workout.logStrengthLoads',
      id,
      expectedRevision: 1,
      loads: [
        {
          exerciseId: 'slot-1',
          exerciseName: 'Bench press',
          load: { equipment: '2 × 10 kg', weightKg: 20 },
        },
      ],
    },
  );
  const state = await loadWorkspace();
  for (const w of state.workouts)
    expect(w).toMatchObject({ trainingLocationId: location, exercises: [{ equipment }] });
  expect(
    state.workouts.find((w) => w.id === id)?.completion?.strengthLoads?.['slot-1']?.weightKg,
  ).toBe(20);
  expect(state.workouts.find((w) => w.id === copy)?.completion).toBeNull();
  await expect(
    run({ action: 'workout.create', values: { ...values, id: randomUUID() } }),
  ).rejects.toMatchObject({ code: 'INVALID_LOCATION' });
});

async function workoutAtPrivateLocation() {
  const id = randomUUID();
  const location = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'profile.set', expectedRevision: null, values: { goals: 'Strength' } },
      {
        action: 'equipmentPreferences.update',
        expectedRevision: 1,
        values: {
          locations: [{ id: location, name: 'Private loft', mode: 'partial', items: [] }],
          defaultLocationId: location,
          preferences: {},
          custom: [],
        },
      },
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Strength',
          sport: 'fitness_equipment',
          schedule: { kind: 'independent', date: range.from },
          trainingLocationId: location,
          exercises: [{ name: 'Press' }],
        },
      },
    ],
  });
  const { token } = await connect();
  expect((await contextForToken(token)).context.workouts[0]).not.toHaveProperty(
    'trainingLocationId',
  );
  return { id, location, token };
}

it('rejects a private location UUID but accepts bodyweight without inventory access', async () => {
  const { id, location, token } = await workoutAtPrivateLocation();
  const propose = (trainingLocationId: string | null) =>
    draft(token, [
      {
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { trainingLocationId },
      },
    ]);
  for (const value of [location, null])
    await expect(propose(value)).rejects.toMatchObject({
      status: 403,
      message: 'Training locations are private.',
    });
  await applyProposal(await propose('bodyweight'));
  expect((await contextForToken(token)).context.workouts[0]?.trainingLocationId).toBe('bodyweight');
});

it('clears a hidden location on conversion to rest and restores it on undo', async () => {
  const { id, location, token } = await workoutAtPrivateLocation();
  const update = {
    action: 'workout.update',
    id,
    expectedRevision: 1,
    values: { kind: 'rest', sport: null, exercises: [], title: 'Rest' },
  };
  const proposal = await draft(token, [update]);
  const applied = await applyProposal(proposal);
  const workout = (await loadWorkspace()).workouts[0];
  expect(workout).toMatchObject({ kind: 'rest', sport: null, exercises: [] });
  expect(workout?.trainingLocationId).toBeUndefined();
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts[0]).toMatchObject({
    trainingLocationId: location,
    exercises: [{ name: 'Press' }],
  });
});

it('blocks undo if a later workout still needs the location', async () => {
  const id = randomUUID();
  const run = (...commands: unknown[]) => mutate({ commands, idempotencyKey: randomUUID() });
  await run({ action: 'profile.set', expectedRevision: null, values: { goals: 'Strength' } });
  const saved = await run({
    action: 'equipmentPreferences.update',
    expectedRevision: 1,
    values: {
      defaultLocationId: id,
      locations: [{ id, name: 'Park', mode: 'partial', items: [] }],
      custom: [],
      preferences: {},
    },
  });
  await run({
    action: 'workout.create',
    values: {
      title: 'Outdoor',
      sport: 'fitness_equipment',
      trainingLocationId: id,
      schedule: { kind: 'independent', date: range.from },
    },
  });
  await expect(undoChange({ id: saved.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
});

async function setupGearProposal() {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [{ action: 'profile.set', expectedRevision: null, values: { goals: 'Strength' } }],
  });
  const location = randomUUID();
  const workoutId = randomUUID();
  const bench = { equipmentId: 'bench', type: 'available' };
  const prefs = {
    defaultLocationId: location,
    locations: [{ id: location, name: 'Loft', items: [bench], mode: 'complete' }],
    custom: [],
    preferences: { bench: 'preferred' },
  };
  const update = { action: 'equipmentPreferences.update', expectedRevision: 1, values: prefs };
  const workout = {
    action: 'workout.create',
    values: {
      title: 'Press',
      id: workoutId,
      sport: 'fitness_equipment',
      schedule: { kind: 'independent', date: range.from },
      trainingLocationId: location,
      exercises: [{ name: 'Press', equipment: [{ equipmentId: 'bench' }] }],
    },
  };
  const full = await connect({
    includeEquipmentPreferences: true,
    allowEquipmentPreferences: true,
  });
  return { location, update, workout, token: full.token };
}
it('reviews inventory changes with dependent workouts, rejects, applies and undoes both atomically', async () => {
  const { location, update, workout, token } = await setupGearProposal();
  const denied = await draft(token, [update, workout]);
  await rejectProposal({ id: denied.id });
  expect((await loadWorkspace()).profile?.equipmentPreferences).toBeUndefined();
  expect((await loadWorkspace()).workouts).toHaveLength(0);
  const input = await draft(token, [update, workout]);
  expect((await proposalDetails(input)).changes).toHaveLength(2);
  expect((await loadWorkspace()).profile?.equipmentPreferences).toBeUndefined();
  const applied = await applyProposal(input);
  const read = await connect({ includeEquipmentPreferences: true });
  const context = (await contextForToken(read.token)).context;
  expect(context.profile).toMatchObject({ goals: 'Strength', equipmentPreferences: update.values });
  expect(context.workouts[0]?.trainingLocationId).toBe(location);
  const old = await connect({ includeCoachingPreferences: true, allowCoachingPreferences: true });
  const legacy = (await contextForToken(old.token)).context;
  expect(JSON.stringify(legacy)).not.toContain(location);
  expect(legacy.profile).not.toHaveProperty('equipmentPreferences');
  for (const grant of [old, read])
    await expect(draft(grant.token, [{ ...update, expectedRevision: 2 }])).rejects.toMatchObject({
      status: 403,
    });
  await expect(
    draft(token, [
      {
        action: 'coachingPreferences.update',
        expectedRevision: 2,
        values: { variety: 'frequent' },
      },
    ]),
  ).rejects.toMatchObject({ status: 403 });
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile?.equipmentPreferences).toBeUndefined();
  expect((await loadWorkspace()).workouts).toHaveLength(0);
});
it('refuses to overwrite a newer owner inventory or apply a dependent session alone', async () => {
  const { update, workout, token } = await setupGearProposal();
  const pending = await draft(token, [update, workout]);
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [{ ...update, values: { ...update.values, preferences: { bench: 'avoid' } } }],
  });
  await expect(applyProposal(pending)).rejects.toMatchObject({ status: 409 });
  const state = await loadWorkspace();
  expect(state.workouts).toHaveLength(0);
  expect(state.profile?.equipmentPreferences?.preferences.bench).toBe('avoid');
});
it('lets planning connections prescribe equipment without granting access to the saved inventory', async () => {
  const { workout, update } = await setupGearProposal();
  const plan = await connect();
  await expect(draft(plan.token, [update])).rejects.toMatchObject({ status: 403 });
  await expect(draft(plan.token, [workout])).rejects.toMatchObject({ status: 403 });
  const { trainingLocationId: _private, ...values } = workout.values;
  await applyProposal(await draft(plan.token, [{ ...workout, values }]));
  expect((await loadWorkspace()).workouts[0]?.exercises).toEqual(values.exercises);
});
