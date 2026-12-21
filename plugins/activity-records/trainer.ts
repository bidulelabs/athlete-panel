import { randomUUID } from 'node:crypto';
import {
  activitySchema,
  operationContracts,
  type Activity,
  type TrainerRide,
  type CommandInput,
  type OperationOutput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { loadWorkspace, persistChanges } from '../../instance/services';
import { persistAndAudit } from '../../instance/commit';
import { readSnapshot, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { applyCommands, DomainError, effectiveDate } from '../training/public/server';
import { addDays, formatDateInTimeZone } from '../training/public/shared';
import { reconcileTrainerMatches } from './trainer-reconciliation';

const contracts = operationContracts['activity-records'];
export function requireOwner(context: OperationContext) {
  assert(
    context.actor === 'owner' && !context.demoSessionHash,
    'forbidden',
    'Trainer recordings are private.',
    403,
  );
}

async function storeRide(
  tx: Transaction,
  ride: TrainerRide,
): Promise<OperationOutput<'activity-records', 'save-ride'>> {
  assert(
    await readRuntimePluginEnabled('trainer-control', tx),
    'plugin_disabled',
    'Enable Trainer to save this ride.',
    409,
  );
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const workout = state.workouts.find((w) => w.id === ride.workout?.id && w.sport === 'cycling');
  const id = randomUUID();
  const heart = ride.heartSamples.map(([, bpm]) => bpm);
  const metrics = {
    averageHeartRateBpm: heart.length
      ? Math.round(heart.reduce((a, b) => a + b, 0) / heart.length)
      : null,
    maxHeartRateBpm: heart.length ? Math.max(...heart) : null,
    averagePowerWatts: ride.averagePowerWatts,
    distanceMeters: null,
    elevationMeters: null,
    elevationLossMeters: null,
    normalizedPowerWatts: null,
    intensityFactor: null,
    trainingStressScore: null,
  };
  const activity = activitySchema.parse({
    id,
    revision: 1,
    provider: 'trainer',
    externalId: 'trainer:' + id,
    title: ride.title,
    sport: 'cycling',
    sportSubgroup: workout?.sportSubgroup ?? 'indoor_cycling',
    startedAt: ride.startedAt,
    localDate: formatDateInTimeZone(new Date(ride.startedAt), state.profile?.timezone ?? 'UTC'),
    dateSource: 'inferred',
    durationSeconds: ride.durationSeconds,
    trainerPartial: ride.partial,
    ...metrics,
    provenance: { sourceAccountId: 'trainer', source: 'trainer' },
  });
  await persistChanges([{ entity: 'activity', id, before: null, after: activity }], tx);
  await tx`insert into activity_records.trainer_rides(activity_id,heart_samples,metrics)
   values(${id},${tx.json(ride.heartSamples)},${tx.json(metrics)})`;
  if (!ride.workout || (workout && !effectiveDate(workout, state.plans)))
    return { id, link: 'independent' };
  if (
    !workout ||
    workout.revision !== ride.workout.expectedRevision ||
    workout.completion ||
    workout.kind === 'rest'
  )
    return { id, link: 'conflict' };
  const changes = automaticLinkChanges(state, activity, ride.workout);
  if (!changes) return { id, link: 'conflict' };
  await persistAndAudit(tx, changes, 'workout.autoLink', 'system');
  return { id, link: 'linked' };
}

function automaticLinkChanges(
  state: WorkspaceState,
  activity: Activity,
  workout: NonNullable<TrainerRide['workout']>,
) {
  const commands: CommandInput[] = [
    { action: 'workout.link', ...workout, activityId: activity.id },
  ];
  if (activity.trainerPartial)
    commands.push({
      action: 'workout.complete',
      ...workout,
      values: {
        status: 'partial',
        performedDate: activity.localDate,
        reason: 'Ride ended early in Trainer',
      },
    });
  // Only a rejected domain command is recoverable. Persistence and audit failures must
  // still roll back atomically so the queued ride can be retried.
  try {
    return applyCommands({ ...state, activities: [...state.activities, activity] }, commands, {
      actor: 'owner',
      linkMethod: 'automatic',
    }).changes;
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}

export function saveRide(body: unknown, context: OperationContext) {
  requireOwner(context);
  const ride = contracts['save-ride'].input.parse(body);
  return transaction((tx) =>
    idempotent(tx, ride.idempotencyKey, { operation: 'trainer.save', ride }, () =>
      storeRide(tx, ride),
    ),
  );
}

export function rideCardio(body: unknown, context: OperationContext) {
  requireOwner(context);
  const { id } = contracts['ride-cardio'].input.parse(body);
  return readSnapshot(async (tx) => {
    const [row] =
      await tx`select heart_samples from activity_records.trainer_rides where activity_id=${id}`;
    assert(row, 'NOT_FOUND', 'Ride not found.', 404);
    return { heartSamples: row.heart_samples };
  });
}

export function possibleRideMatch(trainer: Activity, watch: Activity) {
  if (
    trainer.provider !== 'trainer' ||
    watch.provider === 'trainer' ||
    trainer.sport !== 'cycling' ||
    watch.sport !== 'cycling'
  )
    return false;
  const a = Date.parse(trainer.startedAt) / 1000,
    b = Date.parse(watch.startedAt) / 1000;
  const short = Math.min(trainer.durationSeconds ?? 0, watch.durationSeconds ?? 0);
  const overlap =
    Math.min(a + (trainer.durationSeconds ?? 0), b + (watch.durationSeconds ?? 0)) - Math.max(a, b);
  return Math.abs(a - b) <= 600 && short > 0 && overlap >= short * 0.5;
}

function rideCandidate(
  activity: Activity,
): OperationOutput<'activity-records', 'ride-matches'>[number]['trainer'] {
  const { id, revision, provider, title, startedAt, durationSeconds } = activity;
  return { id, revision, provider, title, startedAt, durationSeconds };
}

export function rideMatches(body: unknown, context: OperationContext) {
  requireOwner(context);
  const { from, to } = contracts['ride-matches'].input.parse(body);
  assert(
    Date.parse(to) - Date.parse(from) <= 366 * 86400000 && from <= to,
    'range',
    'Choose up to one year.',
  );
  return readSnapshot(async (tx) => {
    // A watch may have started on the other side of midnight from the Trainer ride.
    const state = await loadWorkspace(
      tx,
      { from, to },
      {
        activityDates: [
          ...(from > '0000-01-01' ? [addDays(from, -1)] : []),
          ...(to < '9999-12-31' ? [addDays(to, 1)] : []),
        ],
      },
    );
    const rides = state.activities.filter(
      (a) => a.provider === 'trainer' && a.localDate >= from && a.localDate <= to,
    );
    if (!rides.length) return [];
    const prior = await tx<
      { trainer_id: string; watch_id: string }[]
    >`select trainer_id,watch_id from activity_records.trainer_matches where trainer_id=any(${rides.map((r) => r.id)})`;
    const reviewed = new Set(prior.map((r) => r.trainer_id + ':' + r.watch_id));
    const linked = new Set(state.workouts.map((w) => w.completion?.activityId));
    return rides.flatMap((trainer) =>
      state.activities
        .filter(
          (watch) =>
            possibleRideMatch(trainer, watch) && !reviewed.has(trainer.id + ':' + watch.id),
        )
        .map((watch) => ({
          trainer: rideCandidate(trainer),
          watch: rideCandidate(watch),
          linkedElsewhere: linked.has(watch.id),
        })),
    );
  });
}

export function resolveRide(body: unknown, context: OperationContext) {
  requireOwner(context);
  const input = contracts['resolve-ride'].input.parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'trainer.resolve', input }, async () => {
      const state = await loadWorkspace(tx, undefined, {
        records: 'linked',
        activityIds: [input.trainer.id, input.watch.id],
      });
      const trainer = state.activities.find((a) => a.id === input.trainer.id);
      const watch = state.activities.find((a) => a.id === input.watch.id);
      assert(
        trainer &&
          watch &&
          trainer.revision === input.trainer.expectedRevision &&
          watch.revision === input.watch.expectedRevision &&
          possibleRideMatch(trainer, watch),
        'STALE_REVISION',
        'Review the updated recordings.',
        409,
      );
      if (input.combine)
        assert(
          !state.workouts.some((w) => w.completion?.activityId === watch.id),
          'ALREADY_LINKED',
          'Unlink the watch activity before combining.',
          409,
        );
      const result =
        await tx`insert into activity_records.trainer_matches(trainer_id,watch_id,combined)
      values(${trainer.id},${watch.id},${input.combine}) on conflict do nothing returning trainer_id`;
      assert(result.length, 'STALE_REVISION', 'This match has already been reviewed.', 409);
      if (input.combine) {
        await tx`update activity_records.history_version set revision=revision+1 where singleton`;
        await reconcileTrainerMatches(tx, [watch.id]);
      }
      return { ok: true };
    }),
  );
}
