import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { activitySchema, type CommandInput, type StrengthLoadEdit } from '@athlete-panel/contracts';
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
async function submit(token: string, commands: CommandInput[]) {
  const { contextDigest } = await contextForToken(token);
  return submitProposal(token, {
    contextDigest,
    commands,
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
  await connection()`truncate host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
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
  expect(shared.completion?.strengthLoads).toEqual(saved!.completion!.strengthLoads);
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

it('preserves manual and agent loads through an activity link and a later provider correction', async () => {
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
    strengthLoads: { 'slot-1': carry.load, 'slot-2': step.load },
  });
});
