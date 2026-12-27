import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { libraryUpload, libraryOperations } from '../../plugins/training/file-library';
import {
  libraryFileSchema,
  activitySchema,
  type CommandInput,
  type StrengthLoadEdit,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace, persistChanges } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import { reconcileImportedCompletion } from '../../plugins/training/imported-completion';
import { autoLinkImportedActivities } from '../../plugins/training/automatic-linking';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  applyProposal,
  contextForToken,
  createGrant,
  proposalDetails,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';

const performed = '2025-03-17',
  scheduled = '2025-03-16';
const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const workoutId = randomUUID();
const squatId = randomUUID();
const carry = {
  exerciseId: 'slot-1',
  exerciseName: 'Farmer carry',
  load: { weightKg: 16, equipment: '2 × 8 kg kettlebells' },
};
const step = { exerciseId: 'slot-2', exerciseName: 'Step-up', load: { weightKg: 0 } };
const log = (expectedRevision: number, loads: StrengthLoadEdit[] = [carry, step]) => ({
  action: 'workout.logStrengthLoads' as const,
  id: workoutId,
  expectedRevision,
  loads,
});
const grant = (allowStrengthLogs?: boolean, day = performed) =>
  createGrant({
    label: 'Synthetic strength log',
    version: 2,
    history: null,
    planning: {
      from: day,
      to: day,
      ...(allowStrengthLogs === undefined ? {} : { allowStrengthLogs }),
    },
  });
async function submit(token: string, commands: CommandInput[], reported = false) {
  const { contextDigest } = await contextForToken(token);
  return submitProposal(token, {
    contextDigest,
    commands,
    ...(reported ? { athleteReported: true } : {}),
    summary: 'Log weights used',
    idempotencyKey: randomUUID(),
  });
}
const url = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  await owner([
    {
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Strength',
        sport: 'fitness_equipment',
        schedule: { kind: 'independent', date: scheduled },
        exercises: [
          { name: 'Farmer carry', weightKg: 12, instructions: 'Private cue' },
          { id: 'slot-2', name: 'Step-up' },
          { id: squatId, name: 'Squat' },
        ],
      },
    },
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: {
        status: 'partial',
        reason: 'Private reason',
        notes: 'Private notes',
        rpe: 6,
        performedDate: performed,
      },
    },
  ]);
});
afterAll(closeDatabase);

const workoutGrant = (from = performed, to = from) =>
  createGrant({
    label: 'Synthetic workout log',
    version: 2,
    history: null,
    planning: { from, to, allowWorkoutLogs: true },
  });
const recordedSets = {
  exerciseId: 'slot-1',
  exerciseName: 'Farmer carry',
  sets: { reps: [8, 8, 6], perSide: true },
};

it('corrects an in-scope skipped workout using exercise IDs from the approved context', async () => {
  await owner([
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: { status: 'skipped', performedDate: performed },
    },
  ]);
  const { token } = await workoutGrant();
  for (const restricted of [await grant(true), await workoutGrant(scheduled)]) {
    const { context } = await contextForToken(restricted.token);
    expect(context.workouts[0]!.exercises?.every((row) => row.id === undefined)).toBe(true);
  }
  const { context } = await contextForToken(token);
  const workout = context.workouts[0]!;
  expect(workout.exercises?.map((row) => row.id)).toEqual(['slot-1', 'slot-2', squatId]);
  const squat = workout.exercises!.find((row) => row.name === 'Squat')!;
  const proposal = await submit(token, [
    {
      action: 'workout.complete',
      id: workout.id,
      expectedRevision: workout.revision,
      values: { status: 'completed', performedDate: performed },
      exerciseSets: [
        { exerciseId: squat.id!, exerciseName: squat.name, sets: { reps: [8, 8, 8] } },
      ],
    },
  ]);
  await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts[0]!.completion).toMatchObject({
    status: 'completed',
    strengthSets: { [squatId]: { exerciseName: 'Squat', reps: [8, 8, 8] } },
  });
});

it('reviews partial completion, sets and weights on the performed day, preserves private notes, and undoes the batch', async () => {
  const { token } = await workoutGrant();
  const initial = (await loadWorkspace()).workouts[0]!;
  const completion = {
    action: 'workout.complete' as const,
    id: workoutId,
    expectedRevision: initial.revision,
    values: { status: 'partial' as const, performedDate: performed, durationSeconds: 2100, rpe: 7 },
    exerciseSets: [recordedSets],
  };
  await expect(submit((await grant(true)).token, [completion])).rejects.toMatchObject({
    code: 'forbidden',
  });
  await expect(
    submit(token, [{ ...completion, values: { ...completion.values, notes: '' } }]),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submit(token, [
      { ...completion, values: { ...completion.values, reason: 'replace private text' } },
    ]),
  ).rejects.toMatchObject({ code: 'forbidden' });
  const proposal = await submit(token, [completion, log(initial.revision)]);
  expect((await loadWorkspace()).workouts[0]).toEqual(initial);
  const [change] = (await proposalDetails({ id: proposal.id })).changes;
  expect(change).toMatchObject({ beforeEffectiveDate: performed, afterEffectiveDate: performed });
  expect(proposalRows(change!)).toContainEqual({
    field: 'Reps per set · Farmer carry',
    before: 'Unlogged',
    after: '8, 8, 6 reps per side',
  });
  const applied = await applyProposal({
    id: proposal.id,
    digest: proposal.digest,
    idempotencyKey: randomUUID(),
  });
  const saved = (await loadWorkspace()).workouts[0]!;
  expect(saved.completion).toMatchObject({
    durationSeconds: 2100,
    rpe: 7,
    reason: 'Private reason',
    notes: 'Private notes',
    strengthSets: { 'slot-1': recordedSets.sets },
    strengthLoads: { 'slot-2': { weightKg: 0 } },
  });
  const oldContext = await contextForToken((await grant(true)).token);
  expect(oldContext.context.workouts[0]!.completion?.strengthSets).toBeUndefined();
  expect(oldContext.context.workouts[0]!.completion?.strengthLoads).toBeUndefined();
  const undo = await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect(undo.changes[0]).toMatchObject({
    beforeEffectiveDate: performed,
    afterEffectiveDate: performed,
  });
  expect((await loadWorkspace()).workouts[0]!.completion).toEqual(initial.completion);
});

it('checks dates, reviews same-day matches, and creates and logs an unplanned workout exactly once', async () => {
  const { token } = await workoutGrant();
  const id = randomUUID();
  const create: CommandInput = {
    action: 'workout.create',
    values: {
      id,
      title: 'Second strength session',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      schedule: { kind: 'independent', date: performed },
      exercises: [{ name: 'Farmer carry' }],
    },
  };
  const complete = {
    action: 'workout.complete' as const,
    id,
    expectedRevision: 1,
    values: {
      status: 'partial' as const,
      performedDate: performed,
      reason: 'Ran out of time',
      rpe: 7,
    },
    exerciseSets: [recordedSets],
  };
  await expect(submit(token, [create, complete])).rejects.toMatchObject({ code: 'workout_match' });
  await expect(
    submit(token, [
      create,
      { ...complete, values: { ...complete.values, performedDate: scheduled } },
    ]),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  const payload = {
    contextDigest: (await contextForToken(token)).contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Separate evening session',
    commands: [create, { ...complete, distinctFrom: [workoutId] }, { ...log(1, [carry]), id }],
  };
  const proposal = await submitProposal(token, payload);
  expect((await submitProposal(token, payload)).id).toBe(proposal.id);
  const apply = { id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() };
  const audit = await applyProposal(apply);
  expect((await applyProposal(apply)).id).toBe(audit.id);
  expect((await loadWorkspace()).workouts.filter((w) => w.id === id)).toMatchObject([
    {
      completion: {
        status: 'partial',
        reason: 'Ran out of time',
        strengthSets: { 'slot-1': recordedSets.sets },
        strengthLoads: { 'slot-1': carry.load },
      },
    },
  ]);
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts.some((w) => w.id === id)).toBe(false);
});

it('allows a skipped pending session and blocks a later edit made while its log is in review', async () => {
  await owner([{ action: 'workout.clearCompletion', id: workoutId, expectedRevision: 1 }]);
  const { token } = await workoutGrant(scheduled);
  const command: CommandInput = {
    action: 'workout.complete',
    id: workoutId,
    expectedRevision: 2,
    values: { status: 'skipped', performedDate: scheduled, reason: 'Travel' },
  };
  const proposal = await submit(token, [command]);
  await owner([
    {
      action: 'workout.update',
      id: workoutId,
      expectedRevision: 2,
      values: { title: 'Changed since review' },
    },
  ]);
  await expect(
    applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  const replacement = await submit(token, [{ ...command, expectedRevision: 3 }]);
  await applyProposal({
    id: replacement.id,
    digest: replacement.digest,
    idempotencyKey: randomUUID(),
  });
  expect((await loadWorkspace()).workouts[0]!.completion).toMatchObject({
    status: 'skipped',
    reason: 'Travel',
    durationSeconds: null,
    rpe: null,
  });
});

function createRun(id: string, date = performed) {
  return {
    action: 'workout.create' as const,
    values: {
      id,
      title: 'Trail run',
      sport: 'running',
      sportSubgroup: 'trail_running',
      schedule: { kind: 'independent' as const, date },
    },
  };
}

function logRun(id: string, distinctFrom?: string[]) {
  return {
    action: 'workout.complete' as const,
    id,
    expectedRevision: 1,
    values: { status: 'completed' as const, performedDate: performed },
    distinctFrom,
  };
}

it.each(['create', 'duplicate', 'move'] as const)(
  'checks a same-batch %s on either side of the completion command',
  async (kind) => {
    const { token } = await workoutGrant(scheduled, performed);
    const id = randomUUID(),
      source = randomUUID();
    await owner([createRun(source, scheduled)]);
    const candidateId = kind === 'move' ? source : randomUUID();
    const schedule = { kind: 'independent' as const, date: performed };
    const candidate: CommandInput =
      kind === 'create'
        ? createRun(candidateId)
        : kind === 'duplicate'
          ? {
              action: 'workout.duplicate',
              id: source,
              expectedRevision: 1,
              values: { id: candidateId, schedule },
            }
          : { action: 'workout.update', id: source, expectedRevision: 1, values: { schedule } };
    for (const commands of [
      [createRun(id), logRun(id), candidate],
      [candidate, createRun(id), logRun(id)],
    ]) {
      await expect(submit(token, commands)).rejects.toMatchObject({ code: 'workout_match' });
    }
    const proposal = await submit(token, [createRun(id), logRun(id, [candidateId]), candidate]);
    await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
    expect(
      (await loadWorkspace()).workouts.find((w) => w.id === id)?.completion?.performedDate,
    ).toBe(performed);
  },
);

it('requires both unplanned sessions to acknowledge each other when logged together', async () => {
  const { token } = await workoutGrant();
  const first = randomUUID(),
    second = randomUUID();
  await expect(
    submit(token, [createRun(first), logRun(first), createRun(second), logRun(second, [first])]),
  ).rejects.toMatchObject({ code: 'workout_match' });
  const proposal = await submit(token, [
    createRun(first),
    logRun(first, [second]),
    createRun(second),
    logRun(second, [first]),
  ]);
  await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
});

it('uses the final date when a later command moves a match to another day', async () => {
  const { token } = await workoutGrant(scheduled, performed);
  const id = randomUUID(),
    other = randomUUID();
  await owner([createRun(other)]);
  const move: CommandInput = {
    action: 'workout.update',
    id: other,
    expectedRevision: 1,
    values: { schedule: { kind: 'independent', date: scheduled } },
  };
  await expect(submit(token, [createRun(id), logRun(id, [other]), move])).rejects.toMatchObject({
    code: 'workout_match',
  });
  const proposal = await submit(token, [createRun(id), logRun(id), move]);
  await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
});

it('resolves and bounds an unplanned workout scheduled within a new plan', async () => {
  const { token } = await workoutGrant();
  const id = randomUUID(),
    planId = randomUUID();
  const plan: CommandInput = {
    action: 'plan.create',
    values: { id: planId, title: 'Running', startDate: performed },
  };
  const runOnDay = (day: number): CommandInput => ({
    action: 'workout.create',
    values: { ...createRun(id).values, schedule: { kind: 'plan', planId, day } },
  });
  await expect(submit(token, [plan, runOnDay(2), logRun(id)])).rejects.toMatchObject({
    code: 'out_of_scope',
  });
  const proposal = await submit(token, [plan, runOnDay(1), logRun(id)]);
  await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts.find((w) => w.id === id)?.schedule).toEqual({
    kind: 'plan',
    planId,
    day: 1,
  });
});

it('rechecks a generic recording imported while a more specific unplanned workout is in review', async () => {
  const { token } = await workoutGrant();
  const id = randomUUID();
  const commands: CommandInput[] = [createRun(id), logRun(id)];
  const proposed = await submit(token, commands);
  const recording = activitySchema.parse({
    id: randomUUID(),
    revision: 1,
    provider: 'garmin',
    externalId: 'synthetic-evening-run',
    sport: 'running',
    title: 'Run',
    startedAt: performed + 'T18:00:00Z',
    localDate: performed,
    dateSource: 'provider',
    durationSeconds: 1800,
    distanceMeters: 5000,
    elevationMeters: null,
    averageHeartRateBpm: null,
  });
  await transaction((tx) => recordsRepository.save('activity', recording, tx));
  await expect(submit(token, commands)).rejects.toMatchObject({ code: 'workout_match' });
  await expect(submit(token, [createRun(id), logRun(id, [recording.id])])).resolves.toHaveProperty(
    'id',
  );
  const receipt = { id: proposed.id, digest: proposed.digest };
  expect(await reviewProposal(receipt)).toMatchObject({ applicability: 'conflict' });
  await expect(applyProposal({ ...receipt, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'workout_match',
  });
  for (const sport of [
    { sportResolution: 'unresolved' as const, sportSubgroup: null },
    { sportResolution: 'resolved' as const, sportSubgroup: 'street_running' },
  ]) {
    await transaction((tx) => recordsRepository.save('activity', { ...recording, ...sport }, tx));
    await expect(submit(token, commands)).resolves.toHaveProperty('id');
  }
  expect((await loadWorkspace()).workouts.map((workout) => workout.id)).toEqual([workoutId]);
});

it('preserves equipment and recorded sets when the athlete corrects just the weight', async () => {
  const { token } = await createGrant({
    version: 2,
    label: 'Reported correction',
    history: null,
    planning: { from: performed, to: performed, allowWorkoutLogs: true, allowStrengthLogs: true },
  });
  await owner([
    log(1),
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: { status: 'partial', performedDate: performed },
      exerciseSets: [recordedSets],
    },
  ]);
  async function correct(load: StrengthLoadEdit['load']) {
    const [before] = (await loadWorkspace()).workouts;
    const proposal = await submit(token, [log(before!.revision, [{ ...carry, load }])], true);
    await applyProposal({ id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() });
    const [after] = (await loadWorkspace()).workouts;
    expect(after!.completion?.strengthSets).toEqual(before!.completion?.strengthSets);
    expect(after!.completion?.strengthLoads?.['slot-2']).toEqual(
      before!.completion?.strengthLoads?.['slot-2'],
    );
    return after!.completion?.strengthLoads?.['slot-1'];
  }
  expect(await correct({ weightKg: 18 })).toEqual({
    exerciseName: carry.exerciseName,
    weightKg: 18,
    equipment: carry.load.equipment,
  });
  expect(await correct({ weightKg: 18, equipment: null })).toEqual({
    exerciseName: carry.exerciseName,
    weightKg: 18,
  });
  await correct(carry.load);
  expect(await correct({ weightKg: 0 })).toEqual({ exerciseName: carry.exerciseName, weightKg: 0 });
});

it('reviews the performed day, applies every named load together and undoes the exact change', async () => {
  const { token } = await grant(true);
  const [before] = (await loadWorkspace()).workouts;
  const proposed = await submit(token, [log(before!.revision)]);
  expect((await loadWorkspace()).workouts[0]).toEqual(before);
  const [change] = (await proposalDetails({ id: proposed.id })).changes;
  expect(change).toMatchObject({ beforeEffectiveDate: performed, afterEffectiveDate: performed });
  expect(proposalRows(change!)).toEqual([
    {
      field: 'Weight used · Farmer carry',
      before: 'Unlogged',
      after: '16 kg · 2 × 8 kg kettlebells',
    },
    { field: 'Weight used · Step-up', before: 'Unlogged', after: '0 kg added' },
  ]);
  const apply = { id: proposed.id, digest: proposed.digest, idempotencyKey: randomUUID() };
  const result = await applyProposal(apply);
  expect((await applyProposal(apply)).id).toBe(result.id);
  const [saved] = (await loadWorkspace()).workouts;
  expect(saved!.exercises).toEqual(before!.exercises);
  expect(saved!.completion).toEqual({
    ...before!.completion,
    strengthLoads: {
      'slot-1': { ...carry.load, exerciseName: carry.exerciseName },
      'slot-2': { ...step.load, exerciseName: step.exerciseName },
    },
  });
  const shared = (await contextForToken(token)).context.workouts[0]!;
  expect(shared.exercises?.map((row) => row.id)).toEqual(['slot-1', 'slot-2', squatId]);
  expect(shared.completion?.strengthLoads).toBeUndefined();
  const authorized = await createGrant({
    label: 'Shared performed weights',
    version: 2,
    history: {
      from: performed,
      to: performed,
      categories: ['training'],
      weekStartsOn: 1,
      includePerformedExercises: true,
    },
    planning: { from: performed, to: performed, allowStrengthLogs: true },
  });
  const resultWithHistory = await contextForToken(authorized.token);
  expect(resultWithHistory.context.workouts[0]?.completion?.strengthLoads).toEqual(
    saved!.completion!.strengthLoads,
  );
  expect(JSON.stringify(shared)).not.toContain('Private');
  for (const access of [await grant(), await grant(false), await grant(true, scheduled)]) {
    const visible = (await contextForToken(access.token)).context.workouts[0]!;
    expect(visible.completion?.strengthLoads).toBeUndefined();
    expect(visible.exercises?.map((row) => row.id)).toEqual([undefined, undefined, undefined]);
  }
  const undone = await undoChange({ id: result.id, idempotencyKey: randomUUID() });
  expect(undone.changes[0]).toMatchObject({
    beforeEffectiveDate: performed,
    afterEffectiveDate: performed,
  });
  expect((await loadWorkspace()).workouts[0]!.completion).toEqual(before!.completion);
});

it('preserves stored exercise IDs for editing a pending prescription without a strength log grant', async () => {
  await owner([{ action: 'workout.clearCompletion', id: workoutId, expectedRevision: 1 }]);
  const { token } = await grant(false, scheduled);
  const [workout] = (await contextForToken(token)).context.workouts;
  expect(workout!.exercises?.map((row) => row.id)).toEqual([undefined, 'slot-2', squatId]);
});

it('uses the scheduled day for an owner edit that changes both weights and effort, including undo', async () => {
  const [before] = (await loadWorkspace()).workouts;
  const saved = await owner([
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: before!.revision,
      values: { status: 'partial', reason: 'Private reason', performedDate: performed, rpe: 8 },
    },
    log(before!.revision, [carry]),
  ]);
  expect(saved.changes).toHaveLength(1);
  expect(saved.changes[0]).toMatchObject({
    beforeEffectiveDate: scheduled,
    afterEffectiveDate: scheduled,
    after: {
      completion: { performedDate: performed, rpe: 8, strengthLoads: { 'slot-1': carry.load } },
    },
  });
  const undone = await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
  expect(undone.changes[0]).toMatchObject({
    beforeEffectiveDate: scheduled,
    afterEffectiveDate: scheduled,
  });
  expect((await loadWorkspace()).workouts[0]!.completion).toEqual(before!.completion);
});

it('requires explicit permission and the performed day even when the scheduled day is visible', async () => {
  for (const access of [
    await grant(),
    await grant(false),
    await createGrant({ label: 'Legacy', from: performed, to: performed }),
  ])
    await expect(submit(access.token, [log(1)])).rejects.toMatchObject({ code: 'forbidden' });
  await expect(submit((await grant(true, scheduled)).token, [log(1)])).rejects.toMatchObject({
    code: 'out_of_scope',
  });
  const { token } = await grant(true);
  await expect(
    submit(token, [
      log(1),
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { title: 'Change prescription' },
      },
    ]),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('rejects a stale proposal after an owner correction, including when a second load was proposed', async () => {
  const { token } = await grant(true);
  const proposed = await submit(token, [log(1)]);
  await owner([log(1, [{ ...carry, load: { weightKg: 20, equipment: '2 × 10 kg' } }])]);
  const receipt = { id: proposed.id, digest: proposed.digest };
  expect(await reviewProposal(receipt)).toMatchObject({ applicability: 'conflict' });
  await expect(applyProposal({ ...receipt, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'STALE_REVISION',
  });
  expect((await loadWorkspace()).workouts[0]!.completion!.strengthLoads).toEqual({
    'slot-1': { exerciseName: carry.exerciseName, weightKg: 20, equipment: '2 × 10 kg' },
  });
});

it('uses imported measurements and preserves weights and sets through a provider correction', async () => {
  await owner([log(1, [step])]);
  const activity = activitySchema.parse({
    id: randomUUID(),
    revision: 1,
    provider: 'garmin',
    externalId: 'synthetic-strength',
    sport: 'fitness_equipment',
    title: 'Gym',
    startedAt: performed + 'T07:00:00Z',
    localDate: performed,
    dateSource: 'provider',
    durationSeconds: 1800,
    distanceMeters: null,
    elevationMeters: null,
    averageHeartRateBpm: 100,
  });
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    expect(await autoLinkImportedActivities(tx, performed, [activity.id])).toBe(1);
  });
  const proposed = await submit((await grant(true)).token, [log(3, [carry])]);
  await applyProposal({ id: proposed.id, digest: proposed.digest, idempotencyKey: randomUUID() });
  const { token } = await workoutGrant();
  const complete = {
    action: 'workout.complete' as const,
    id: workoutId,
    expectedRevision: (await loadWorkspace()).workouts[0]!.revision,
    values: { status: 'partial' as const, performedDate: performed, rpe: 7 },
    exerciseSets: [recordedSets],
  };
  await expect(
    submit(token, [{ ...complete, values: { ...complete.values, durationSeconds: 2400 } }]),
  ).rejects.toMatchObject({ code: 'HISTORY_CONFLICT' });
  const annotations = await submit(token, [complete]);
  await applyProposal({
    id: annotations.id,
    digest: annotations.digest,
    idempotencyKey: randomUUID(),
  });
  await transaction(async (tx) => {
    const [workout] = (await loadWorkspace(tx)).workouts;
    const corrected = { ...activity, revision: 2, durationSeconds: 1860 };
    await recordsRepository.save('activity', corrected, tx);
    await persistChanges([reconcileImportedCompletion(workout!, corrected)!], tx);
  });
  expect((await loadWorkspace()).workouts[0]!.completion).toMatchObject({
    source: 'garmin',
    linkMethod: 'automatic',
    activityId: activity.id,
    durationSeconds: 1860,
    status: 'partial',
    reason: 'Private reason',
    rpe: 7,
    strengthSets: { 'slot-1': recordedSets.sets },
    strengthLoads: { 'slot-1': carry.load, 'slot-2': step.load },
  });
});

it('keeps log files private through automatic and manual matching and detaches them on unlink', async () => {
  const file = libraryFileSchema.parse(
    await libraryUpload.handle(
      {
        name: 'private-strength-log.gif',
        bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      },
      { idempotencyKey: randomUUID() },
      { actor: 'owner' },
    ),
  );
  const links = () =>
    libraryOperations['workout-files'](
      { workoutIds: [workoutId], preparationOnly: false },
      { actor: 'owner' },
    );
  const attach = (expectedRevision: number) =>
    mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.complete',
          id: workoutId,
          expectedRevision,
          values: { performedDate: performed, status: 'completed' },
        },
      ],
      fileEdits: [
        { workoutId, fileId: file.id, exerciseId: 'slot-1', usage: 'log', remove: false },
      ],
    });
  await attach(1);
  const context = JSON.stringify(await contextForToken((await grant(true)).token));
  for (const privateValue of [file.name, file.id]) {
    expect(context).not.toContain(privateValue);
    expect(JSON.stringify(await loadWorkspace())).not.toContain(privateValue);
  }
  const activity = activitySchema.parse({
    id: randomUUID(),
    revision: 1,
    provider: 'garmin',
    externalId: 'synthetic-log-files',
    sport: 'fitness_equipment',
    title: 'Gym',
    startedAt: performed + 'T07:00:00Z',
    localDate: performed,
    dateSource: 'provider',
    durationSeconds: 1800,
    distanceMeters: null,
    elevationMeters: null,
    averageHeartRateBpm: 100,
  });
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    expect(await autoLinkImportedActivities(tx, performed, [activity.id])).toBe(1);
  });
  expect(await links()).toHaveLength(1);
  await owner([{ action: 'workout.unlink', id: workoutId, expectedRevision: 3 }]);
  expect(await links()).toHaveLength(0);
  await attach(4);
  await owner([
    { action: 'workout.link', id: workoutId, expectedRevision: 5, activityId: activity.id },
  ]);
  expect(await links()).toHaveLength(1);
  await owner([{ action: 'workout.unlink', id: workoutId, expectedRevision: 6 }]);
  expect(await links()).toHaveLength(0);
});
