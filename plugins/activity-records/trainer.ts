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
import { possibleRideMatch } from './ride-matching';
import { densePowerSeries } from './trainer-power';
import { savePowerStream } from './power-repository';
import { pairSavedTrainer } from './automatic-ride-links';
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

function rideMetrics(ride: TrainerRide) {
  const heart = ride.heartSamples.map(([, bpm]) => bpm);
  return {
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
  const metrics = rideMetrics(ride);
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
  // A trainer ride is the first recording to reach the power store through the application.
  // It carries no route, so it can never be replayed against a course, but its watts are
  // what the critical-power fit is built on — and that fit is what a pacing plan waits for.
  const series = densePowerSeries(ride.powerSamples, ride.durationSeconds);
  if (series)
    await savePowerStream(tx, {
      activityId: id,
      startedAt: activity.startedAt,
      sampleSeconds: series.sampleSeconds,
      watts: series.watts,
      distanceMeters: null,
      localDate: activity.localDate,
    });
  if (await pairSavedTrainer(tx, activity, state.workouts, ride.workout?.id))
    return { id, link: 'linked' };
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
    idempotent(
      tx,
      ride.idempotencyKey,
      { operation: 'trainer.save', ride: fingerprinted(ride) },
      () => storeRide(tx, ride),
    ),
  );
}

/**
 * The ride as the idempotency fingerprint sees it.
 *
 * A ride with no recorded watts is fingerprinted without the `powerSamples` key at all, which
 * is the shape every ride had before this version. The queued copy of a finished ride is
 * retried with the same key until the server acknowledges it, so a ride that committed just
 * before an upgrade and lost its acknowledgement is retried just after one. Letting the parsed
 * default put an empty array into the payload would change the fingerprint and answer that
 * retry with a permanent 409, stranding a ride that is already saved. A ride that does carry
 * watts is new by definition and is fingerprinted whole.
 */
function fingerprinted(ride: TrainerRide) {
  if (ride.powerSamples.length) return ride;
  const { powerSamples: _omitted, ...legacy } = ride;
  return legacy;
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
      { trainer_id: string; watch_id: string; auto_source: string | null }[]
    >`select trainer_id,watch_id,auto_source from activity_records.trainer_matches where trainer_id=any(${rides.map((r) => r.id)})`;
    // A second watch would prevent Undo from restoring the original Garmin ride.
    const reserved = new Set(
      prior.filter((p) => p.auto_source === 'garmin').map((p) => p.trainer_id),
    );
    const reviewed = new Set(prior.map((r) => r.trainer_id + ':' + r.watch_id));
    const linked = new Set(state.workouts.map((w) => w.completion?.activityId));
    return rides
      .filter((r) => !reserved.has(r.id))
      .flatMap((trainer) =>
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
      if (input.combine) {
        const [reserved] = await tx`select 1 from activity_records.trainer_matches
          where trainer_id=${trainer.id} and auto_source='garmin' and combined limit 1`;
        assert(
          !reserved,
          'ALREADY_LINKED',
          'Undo the automatic Garmin link before combining another watch.',
          409,
        );
        assert(
          !state.workouts.some((w) => w.completion?.activityId === watch.id),
          'ALREADY_LINKED',
          'Unlink the watch activity before combining.',
          409,
        );
      }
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
