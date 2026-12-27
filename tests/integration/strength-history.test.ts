import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import {
  assistantAccess,
  recommendedPermissions,
  type CommandInput,
  type StrengthExercise,
  type StrengthEvidence,
} from '@athlete-panel/contracts';
import * as raceContext from '../../instance/race-context';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate, undoChange } from '../../plugins/training/service';
import { strengthTarget } from '../../plugins/training/public/shared';
import { strengthHistory } from '../../plugins/training/strength-history';
import { strengthHistoryForToken } from '../../plugins/agent-bridge/public/server';
import { readHistory } from '../../plugins/agent-bridge/history';
import {
  createGrant,
  contextForToken,
  revokeGrant,
  preflightProposal,
  submitProposal,
  applyProposal,
  proposalDetails,
  reviewProposal,
  rejectProposal,
} from '../../plugins/agent-bridge/service';

const past = '2025-03-15',
  future = '2098-04-04',
  id = randomUUID(),
  targetId = randomUUID();
const equipment = [{ equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 6 }];
const exercise: StrengthExercise = {
  name: 'Split squat',
  movementId: 'split-squat',
  variant: 'static',
  sets: 3,
  repetitions: '10 per side',
  equipment,
};
const query = { target: strengthTarget(exercise) };
const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const history = {
  from: '2025-03-01',
  to: '2025-03-30',
  weekStartsOn: 1,
  includePerformedExercises: true,
  categories: ['training'],
};
const planning = { from: future, to: future };
const connect = (overrides = {}) =>
  createGrant({ version: 2, label: 'Synthetic sets', history, planning, ...overrides });
const create = (id: string, date: string): CommandInput => ({
  action: 'workout.create',
  values: {
    id,
    title: 'Leg day',
    sport: 'fitness_equipment',
    schedule: { kind: 'independent', date },
    exercises: [exercise],
  },
});
const details = [9, 8].map(() => ({ id: randomUUID(), loadKind: 'external' as const, equipment }));
const logged = (revision: number, reps = [9, 8], workoutId = id, day = past): CommandInput => ({
  action: 'workout.complete',
  id: workoutId,
  expectedRevision: revision,
  values: {
    performedDate: day,
    status: 'partial',
    reason: 'Stopped',
    feedback: { feeling: 'hard' },
    rpe: 8,
  },
  exerciseSets: [
    { exerciseId: 'slot-1', exerciseName: exercise.name, sets: { reps, perSide: true, details } },
  ],
});
const progress: CommandInput = {
  action: 'workout.update',
  id: targetId,
  expectedRevision: 1,
  values: { exercises: [{ ...exercise, repetitions: '11 per side' }] },
};
async function propose(token: string, strengthEvidence: StrengthEvidence) {
  return submitProposal(token, {
    contextDigest: (await contextForToken(token)).contextDigest,
    commands: [progress],
    strengthEvidence,
    idempotencyKey: randomUUID(),
    summary: 'Add a rep per side',
  });
}
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  const skip = randomUUID(),
    older = randomUUID(),
    hidden = randomUUID();
  await owner([
    create(id, '2025-03-11'),
    logged(1),
    create(older, '2025-03-10'),
    logged(1, [8, 7], older, '2025-03-10'),
    create(skip, '2025-03-16'),
    {
      action: 'workout.complete',
      id: skip,
      expectedRevision: 1,
      values: { status: 'skipped', performedDate: '2025-03-16' },
    },
    create(hidden, '2025-04-01'),
    logged(1, [15, 15], hidden, '2025-04-01'),
    create(targetId, future),
  ]);
});
it('assesses partial strength weeks without a write, then binds a requested dose to fresh evidence', async () => {
  const { token } = await connect({ planning: null });
  const discovery = await readHistory(token, 'discover');
  expect(discovery.categories).toEqual(['training']);
  expect(discovery.supportedFilters?.performedExercises).toBe(true);
  const window = { reviewToken: discovery.reviewToken, from: '2025-03-10', to: past };
  const weekly = await readHistory(token, 'summary', { ...window, period: 'week' });
  expect(weekly.summaries?.find((r) => r.category === 'actual')).toMatchObject({
    partial: true,
    calendarDays: 6,
    count: 2,
    durationSeconds: { value: null, knownCount: 0, missingCount: 2 },
  });
  const workouts = { ...window, category: 'workouts' };
  const records = await readHistory(token, 'records', workouts);
  expect(records.records).toHaveLength(2);
  const performed = await readHistory(token, 'records', {
    ...workouts,
    recordId: id,
    section: 'performedExercises',
  });
  expect(performed.records).toMatchObject([
    { data: { part: { exerciseName: exercise.name, reps: [9, 8] } } },
  ]);
  const selection = { ...query, from: window.from, to: window.to };
  const assessment = await strengthHistoryForToken(token, selection);
  expect(assessment.sessions.map((s) => s.sets.map((set) => set.reps))).toEqual([
    [9, 8],
    [8, 7],
  ]);
  expect(
    assessment.sessions.every((s) => s.status === 'partial' && s.ownerPath.includes(s.workoutId)),
  ).toBe(true);
  expect(assessment.sessions).toEqual((await strengthHistory(selection)).sessions);
  expect(JSON.stringify([weekly, records, assessment])).not.toMatch(
    /"feedback"|"rpe"|"reason"|"limiterNote"/,
  );
  await readHistory(token, 'discover', { reviewToken: window.reviewToken });
  for (const rows of [
    await connection()`select 1 from host.proposals`,
    await connection()`select 1 from agent_bridge.planning_reads`,
    await connection()`select 1 from agent_bridge.coaching_decisions`,
    await connection()`select 1 from athlete.records`,
  ])
    expect(rows).toHaveLength(0);

  // A correction between turns invalidates the review. The athlete now asks
  // for two repeat sets in the next session and approves planning separately.
  await owner([logged(1, [9, 9])]);
  await expect(readHistory(token, 'summary', window)).rejects.toMatchObject({
    code: 'history_changed',
  });
  const coach = await connect();
  const refreshed = await strengthHistoryForToken(coach.token, selection);
  const draft = {
    contextDigest: (await contextForToken(coach.token)).contextDigest,
    strengthEvidence: refreshed.strengthEvidence,
    idempotencyKey: randomUUID(),
    summary: 'Repeat the two sets of 9 from March 15. Check both sides at the same load.',
    commands: [
      {
        action: 'workout.update',
        id: targetId,
        expectedRevision: 1,
        values: { exercises: [{ ...exercise, sets: 2, repetitions: '9 per side' }] },
      },
    ],
  };
  await preflightProposal(coach.token, draft);
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
  const pending = await submitProposal(coach.token, draft);
  const detail = await proposalDetails({ id: pending.id });
  expect(detail.status).toBe('pending');
  expect(detail.strengthEvidence?.sources[0]?.sets.map((s) => s.reps)).toEqual([9, 9]);
  expect(detail.changes).toMatchObject([
    {
      id: targetId,
      entity: 'workout',
      before: { exercises: [exercise] },
      after: { exercises: draft.commands[0]!.values.exercises },
    },
  ]);
  await rejectProposal({ id: pending.id });
  expect((await proposalDetails({ id: pending.id })).status).toBe('rejected');
});
it('scopes before selection, pages only performed sets, shows corrections and undo on both paths', async () => {
  const { token } = await connect();
  const page = await strengthHistoryForToken(token, { ...query, limit: 1 });
  expect(page.sessions).toHaveLength(1);
  expect(page.sessions[0]).toMatchObject({
    workoutId: id,
    performedDate: past,
    revision: 1,
    perSide: true,
    sets: [
      { reps: 9, totalKg: 12, equipment },
      { reps: 8, totalKg: 12 },
    ],
  });
  expect(page.excluded[0]?.reason).toContain('Skipped');
  expect(page.sessions[0]?.feedback).toBeUndefined();
  expect(page.sessions[0]?.rpe).toBeUndefined();
  expect(
    (await strengthHistoryForToken(token, { ...query, after: page.next })).sessions[0]?.sets[0]
      ?.reps,
  ).toBe(8);
  const read = async () => {
    const ui = await strengthHistory({ ...query, from: history.from, to: history.to });
    const result = await strengthHistoryForToken(token, query);
    expect(ui.sessions).toEqual(result.sessions);
    return result;
  };
  expect((await read()).changes[0]?.reps).toBe(1);
  const change = await owner([logged(1, [10, 9])]);
  expect((await read()).sessions[0]?.sets[0]?.reps).toBe(10);
  await undoChange({ id: change.id, idempotencyKey: randomUUID() });
  expect((await read()).sessions[0]?.sets[0]?.reps).toBe(9);
  const feedback = await connect({ history: { ...history, includeFollowUp: true } });
  expect(
    (await strengthHistoryForToken(feedback.token, query)).sessions[0]?.feedback?.feeling,
  ).toBe('hard');
});
it('keeps strength and feedback permissions independent with Race analysis off through correction and undo', async () => {
  const disabled = vi.spyOn(raceContext, 'isRaceAnalysisEnabled').mockReturnValue(false);
  try {
    const shared = { ...history, includeFollowUp: true };
    const plan = {
      ...historyRange(),
      allowWorkoutLogs: true,
      allowStrengthLogs: true,
      includeFollowUp: true,
      allowFeedback: true,
    };
    const { token } = await connect({ history: shared, planning: plan });
    const read = async () => {
      const result = await strengthHistoryForToken(token, query);
      const ui = await strengthHistory({ ...query, from: history.from, to: history.to });
      expect(result.sessions[0]?.sets).toEqual(ui.sessions[0]?.sets);
      expect(JSON.stringify(result)).not.toContain('Private detail');
      expect(result.strengthEvidence?.sources).toEqual(result.sessions);
      return result.sessions[0]!;
    };
    const initial = logged(1);
    if (initial.action !== 'workout.complete') throw new Error();
    initial.values.feedback = { limiterNote: 'Private detail' };
    await owner([initial]);
    expect((await read()).feedback).toBeUndefined();
    const update = logged(2, [10, 9]);
    if (update.action !== 'workout.complete') throw new Error();
    update.values = {
      performedDate: past,
      status: 'partial',
      feedback: { feeling: 'hard', limiters: ['legs', 'heat'] },
    };
    const proposal = async (grant: string) => {
      const context = await contextForToken(grant);
      expect(JSON.stringify(context)).not.toContain('Private detail');
      return submitProposal(grant, {
        contextDigest: context.contextDigest,
        commands: [update],
        athleteReported: true,
        summary: 'Correct the reported reps and feedback',
        idempotencyKey: randomUUID(),
      });
    };
    for (const denied of [
      { allowStrengthLogs: false },
      { allowFeedback: false },
      { allowWorkoutLogs: false, allowFeedback: false },
    ]) {
      const limited = await connect({ history: shared, planning: { ...plan, ...denied } });
      await expect(proposal(limited.token)).rejects.toMatchObject({ status: 403 });
    }
    const pending = await proposal(token);
    const audit = await applyProposal({
      id: pending.id,
      digest: pending.digest,
      idempotencyKey: randomUUID(),
    });
    expect(await read()).toMatchObject({
      feedback: update.values.feedback,
      sets: [{ reps: 10 }, { reps: 9 }],
    });
    const unshared = await connect();
    expect(
      (await strengthHistoryForToken(unshared.token, query)).sessions[0]?.feedback,
    ).toBeUndefined();
    const withNotes = await connect({
      history: { ...shared, includeNotes: true },
      planning: { ...plan, includeNotes: true },
    });
    expect(JSON.stringify(await contextForToken(withNotes.token))).toContain('Private detail');
    expect(JSON.stringify(await strengthHistoryForToken(withNotes.token, query))).not.toContain(
      'Private detail',
    );
    await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
    const restored = await read();
    expect(restored.feedback).toBeUndefined();
    expect(restored.sets[0]?.reps).toBe(9);
  } finally {
    disabled.mockRestore();
  }
});
it('requires performed and training, with no planning fallback, and stops on revocation', async () => {
  for (const h of [
    null,
    { ...history, includePerformedExercises: false },
    { ...history, categories: ['context'] },
  ]) {
    const { token } = await connect({
      history: h,
      planning: { ...historyRange(), allowWorkoutLogs: true, allowStrengthLogs: true },
    });
    await expect(strengthHistoryForToken(token, query)).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify(await contextForToken(token))).not.toContain('strengthSets');
  }
  const { token, grant } = await connect({ planning: null });
  const read = await strengthHistoryForToken(token, query);
  await expect(
    submitProposal(token, {
      commands: [progress],
      summary: 'Add',
      contextDigest: '0'.repeat(64),
      strengthEvidence: read.strengthEvidence,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 403 });
  await revokeGrant({ id: grant.id });
  await expect(strengthHistoryForToken(token, query)).rejects.toMatchObject({ status: 401 });
});
function historyRange() {
  return { from: history.from, to: history.to };
}
it('keeps strength citations and reports separate from race evidence before replay', async () => {
  const { token } = await connect();
  const { strengthEvidence } = await strengthHistoryForToken(token, query);
  const { contextDigest } = await contextForToken(token);
  const comparisonEvidence = {
    version: 1,
    query: { raceIds: [id, targetId], baselineId: id, metric: 'official' },
    targetRaceId: id,
    digest: '0'.repeat(64),
  };
  for (const payload of [
    { commands: [progress], strengthEvidence },
    { commands: [logged(1)], athleteReported: true },
  ]) {
    const mixed = {
      ...payload,
      comparisonEvidence,
      summary: 'Mixed citations',
      contextDigest,
      idempotencyKey: randomUUID(),
    };
    for (const send of [preflightProposal, submitProposal])
      await expect(send(token, mixed)).rejects.toMatchObject({ code: 'invalid_strength_target' });
  }
});
it('preserves nullable set facts when verifying and replacing a strength proposal', async () => {
  const { token } = await connect();
  const strengthEvidence = (await strengthHistoryForToken(token, query)).strengthEvidence!;
  const previous = await propose(token, strengthEvidence);
  const replacement = await submitProposal(token, {
    contextDigest: (await contextForToken(token)).contextDigest,
    commands: [progress],
    strengthEvidence,
    replaces: [previous.id],
    summary: 'Repeat the two recorded sets before adding a rep',
    idempotencyKey: randomUUID(),
  });
  const { id, digest } = replacement;
  expect((await proposalDetails({ id })).strengthEvidence).toEqual(strengthEvidence);
  expect((await reviewProposal({ id, digest })).applicability).toBe('ready');
  await applyProposal({ id, digest, idempotencyKey: randomUUID() });
  expect((await proposalDetails({ id: previous.id })).status).toBe('superseded');
});
it('invalidates an otherwise unchanged future prescription when past evidence changes', async () => {
  const { token } = await connect();
  const evidence = (await strengthHistoryForToken(token, query)).strengthEvidence!;
  const proposed = await propose(token, evidence);
  const ref = { id: proposed.id, digest: proposed.digest };
  expect((await proposalDetails({ id: ref.id })).strengthEvidence).toEqual(evidence);
  expect((await reviewProposal(ref)).applicability).toBe('ready');
  await owner([logged(1, [10, 10])]);
  expect((await reviewProposal(ref)).applicability).toBe('conflict');
  await expect(applyProposal({ ...ref, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'stale_strength_evidence',
  });
  await expect(propose(token, evidence)).rejects.toMatchObject({ code: 'stale_strength_evidence' });
  await rejectProposal({ id: ref.id });
});
it('requires an independent correction grant and a report, applies and undoes only the log', async () => {
  const change = logged(1, [7, 6]);
  if (change.action !== 'workout.complete') throw new Error();
  change.values = { status: 'partial', performedDate: past };
  const correct = async (allowStrengthLogs: boolean, report: boolean) => {
    const { token } = await connect({
      planning: { ...historyRange(), allowWorkoutLogs: true, allowStrengthLogs },
    });
    return submitProposal(token, {
      contextDigest: (await contextForToken(token)).contextDigest,
      commands: [change],
      summary: 'Correct reported reps',
      ...(report ? { athleteReported: true } : {}),
      idempotencyKey: randomUUID(),
    });
  };
  const logging = await connect({
    planning: {
      ...historyRange(),
      allowWorkoutLogs: true,
      includeFollowUp: true,
      allowFeedback: true,
    },
  });
  await expect(
    submitProposal(logging.token, {
      contextDigest: (await contextForToken(logging.token)).contextDigest,
      commands: [
        {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: { status: 'skipped', performedDate: past },
        },
      ],
      summary: 'Remove recorded sets via skip',
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(correct(false, true)).rejects.toMatchObject({ status: 403 });
  await expect(correct(true, false)).rejects.toMatchObject({ code: 'report_required' });
  const proposal = await correct(true, true);
  const saved = await applyProposal({
    id: proposal.id,
    digest: proposal.digest,
    idempotencyKey: randomUUID(),
  });
  const current = async () =>
    (await strengthHistory({ ...query, to: history.to })).sessions[0]?.sets[0]?.reps;
  expect(await current()).toBe(7);
  await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
  expect(await current()).toBe(9);
});

it('binds evidence to the grant and equipment, applies the reviewed dose and allows owner undo', async () => {
  const { token } = await connect();
  const evidence = (await strengthHistoryForToken(token, query)).strengthEvidence!;
  await expect(propose((await connect()).token, evidence)).rejects.toMatchObject({
    code: 'stale_strength_evidence',
  });
  await expect(
    propose(token, { ...evidence, sources: [{ ...evidence.sources[0]!, revision: 99 }] }),
  ).rejects.toMatchObject({ code: 'stale_strength_evidence' });
  const original = await contextForToken(token);
  await expect(
    submitProposal(token, {
      contextDigest: original.contextDigest,
      idempotencyKey: randomUUID(),
      summary: 'Change implements',
      strengthEvidence: evidence,
      commands: [
        {
          action: 'workout.update',
          id: targetId,
          expectedRevision: 1,
          values: {
            exercises: [
              {
                ...exercise,
                equipment: [{ equipmentId: 'kettlebells', quantity: 2, unitWeightKg: 6 }],
              },
            ],
          },
        },
      ],
    }),
  ).rejects.toMatchObject({ code: 'invalid_strength_target' });
  const p = await propose(token, evidence);
  const audit = await applyProposal({ id: p.id, digest: p.digest, idempotencyKey: randomUUID() });
  const dose = async () =>
    (await contextForToken(token)).context.workouts[0]?.exercises?.[0]?.repetitions;
  expect(await dose()).toBe('11 per side');
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect(await dose()).toBe('10 per side');
});
it('blocks review and apply when the grant expires or is withdrawn after submission', async () => {
  for (const expired of [true, false]) {
    const { token, grant } = await connect();
    const evidence = (await strengthHistoryForToken(token, query)).strengthEvidence!;
    const p = await propose(token, evidence);
    if (expired)
      await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
    else await revokeGrant({ id: grant.id });
    const ref = { id: p.id, digest: p.digest };
    expect((await reviewProposal(ref)).applicability).toBe(expired ? 'expired' : 'revoked');
    await expect(applyProposal({ ...ref, idempotencyKey: randomUUID() })).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    await expect(strengthHistoryForToken(token, query)).rejects.toMatchObject({ status: 401 });
  }
});

it('round trips Full coaching slot IDs on the target and siblings, rejecting unrelated edits', async () => {
  const sibling = { name: 'Calf raise', sets: 2, repetitions: '12' };
  const named = { name: 'Bridge', id: randomUUID(), repetitions: '8' };
  await owner([
    {
      action: 'workout.update',
      id: targetId,
      expectedRevision: 1,
      values: { exercises: [sibling, exercise, named] },
    },
  ]);
  const { token } = await createGrant({
    label: 'Synthetic Full coaching',
    ...assistantAccess({
      profile: 'Full coaching',
      rights: recommendedPermissions('Full coaching'),
      today: history.to,
      history: historyRange(),
      planning,
      categories: ['activities', 'health', 'training', 'context'],
      weekStartsOn: 1,
    }),
  });
  const { contextDigest, context, scope } = await contextForToken(token);
  expect(scope.allowWorkoutLogs).toBe(true);
  const next = context.workouts.find((w) => w.id === targetId)!;
  const rows = next.exercises!;
  expect(rows.map((row) => row.id)).toEqual(['slot-1', 'slot-2', named.id]);
  const { strengthEvidence } = await strengthHistoryForToken(token, query);
  expect(strengthEvidence).toBeDefined();
  const proposed = rows.map((row, i) => (i === 1 ? { ...row, repetitions: '11 per side' } : row));
  const send = (exercises: StrengthExercise[]) =>
    submitProposal(token, {
      contextDigest,
      strengthEvidence,
      idempotencyKey: randomUUID(),
      summary: 'One extra rep per side',
      commands: [
        {
          action: 'workout.update',
          id: next.id,
          expectedRevision: next.revision,
          values: { exercises },
        },
      ],
    });
  for (const [i, change] of [
    [0, { id: randomUUID() }],
    [1, { id: 'slot-3' }],
    [2, { id: 'slot-3' }],
    [0, { sets: 4 }],
    [1, { instructions: 'A new cue' }],
    [1, { variant: 'elevated' }],
  ] as const)
    await expect(
      send(proposed.map((row, j) => (j === i ? { ...row, ...change } : row))),
    ).rejects.toMatchObject({ code: 'invalid_strength_target' });
  await expect(send(rows)).rejects.toMatchObject({ code: 'invalid_strength_target' });
  const proposal = await send(proposed);
  const ref = { id: proposal.id, digest: proposal.digest };
  expect((await reviewProposal(ref)).applicability).toBe('ready');
  const audit = await applyProposal({ ...ref, idempotencyKey: randomUUID() });
  const readRows = async () =>
    (await contextForToken(token)).context.workouts.find((w) => w.id === targetId)!.exercises;
  expect(await readRows()).toEqual(proposed);
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect(await readRows()).toEqual(rows);
});
it('refuses a history window starting after today instead of returning reversed dates', async () => {
  await expect(strengthHistory({ ...query, from: future })).rejects.toMatchObject({ status: 400 });
});
