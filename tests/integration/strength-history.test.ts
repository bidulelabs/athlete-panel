import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import type { CommandInput, StrengthExercise, StrengthEvidence } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate, undoChange } from '../../plugins/training/service';
import { strengthTarget } from '../../plugins/training/public/shared';
import { strengthHistory } from '../../plugins/training/strength-history';
import { strengthHistoryForToken } from '../../plugins/agent-bridge/public/server';
import {
  createGrant,
  contextForToken,
  revokeGrant,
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
