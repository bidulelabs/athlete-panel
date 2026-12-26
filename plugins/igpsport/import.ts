import { randomUUID, createHash } from 'node:crypto';
import {
  activitySchema,
  canLinkSport,
  type Activity,
  type EntityChange,
  type IgpsportFileImport,
  type Workout,
} from '@athlete-panel/contracts';
import { canonical } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { loadProfile, loadWorkspace, persistChanges } from '../../instance/services';
import {
  importedActivitiesById,
  preserveSportCorrection,
  reconcileTrainerMatches,
  removeActivityRoutes,
  removePowerRecordings,
  savePowerStream,
  saveActivityRoute,
  type StoredImportedActivity,
} from '../activity-records/public/server';
import { autoLinkImportedActivities, reconcileImportedCompletion } from '../training/public/server';
import { effectiveDate } from '../training/public/shared';
import { readFitFacts, trackGpx } from './fit';
import { normalizeRide, type ImportedActivity, type RideSummary } from './normalize';
import { forgetRideId, rideByFitIdentity, rideIdentity, saveRideIdentity } from './repository';

export class RideImportError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = 'RideImportError';
  }
}

/** Identity of the exact bytes, so re-reading an unchanged ride writes nothing. */
export function fitDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

function linkedWorkouts(workouts: readonly Workout[]) {
  const linked = new Map<string, Workout>();
  for (const workout of workouts)
    if (workout.completion?.activityId) linked.set(workout.completion.activityId, workout);
  return linked;
}

function nextActivity(
  facts: ImportedActivity,
  id: string,
  previous?: StoredImportedActivity,
): Activity {
  const active = previous?.deleted === false ? previous.activity : null;
  const next = { ...facts };
  // A date the device dated itself wins; never downgrade a provider date to a guess.
  if (active?.startedAt === next.startedAt && next.dateSource === 'inferred') {
    next.localDate = active.localDate;
    next.dateSource = active.dateSource;
  }
  return preserveSportCorrection(
    activitySchema.parse({
      ...next,
      id,
      revision: active?.revision ?? (previous ? previous.revision + 1 : 1),
    }),
    previous?.activity,
  );
}

/** `rideId` is null for a FIT the owner imported over USB; the file supplies its own key. */
export type RideFile = {
  ride: { rideId: string | null; title: string | null };
  bytes: Uint8Array;
};

/** A provider ride id is numeric; a ride imported over USB gets a `file:` key instead. */
export function isProviderRideId(value: string): boolean {
  return /^[1-9][0-9]{0,18}$/.test(value);
}

/** Stable key for a FIT imported over USB, so re-uploading it changes nothing. */
export function manualRideId(fileIdentity: string): string {
  return `file:${fileIdentity}`;
}

/**
 * Imports one original FIT file as the ride's activity. Re-importing the same bytes
 * is a no-op, the same recording arriving by the other route resolves to the one
 * activity, and a ride already linked to a planned workout keeps its link unless the
 * recorded sport stopped being compatible.
 */
/**
 * Finds the ride this recording already belongs to, under either import route, and
 * the key it should be stored under. A row that only records failed attempts carries
 * no activity, so the recording identity still decides: without that, retrying a ride
 * the owner imported over USB meanwhile would start a second activity for it. The
 * provider's own id wins once sync learns it.
 */
async function resolveRide(tx: Transaction, requested: string, fileIdentity: string) {
  const byRideId = await rideIdentity(tx, requested);
  const existing = byRideId?.activity_id
    ? byRideId
    : ((await rideByFitIdentity(tx, fileIdentity)) ?? byRideId);
  const rideKey = existing && isProviderRideId(existing.ride_id) ? existing.ride_id : requested;
  return { existing, rideKey, id: existing?.activity_id ?? randomUUID() };
}

export async function importRideFile(
  tx: Transaction,
  { ride, bytes }: RideFile,
): Promise<IgpsportFileImport> {
  const facts = readFitFacts(bytes);
  const digest = fitDigest(bytes);
  const { existing, rideKey, id } = await resolveRide(
    tx,
    ride.rideId ?? manualRideId(facts.fileIdentity),
    facts.fileIdentity,
  );
  const effective: RideSummary = { rideId: rideKey, title: ride.title };
  const stored = await importedActivitiesById(tx, 'igpsport', [id]);
  const previous = stored.get(id);
  const before = previous?.deleted === false ? previous.activity : null;
  if (
    existing?.fit_digest === digest &&
    existing.ride_id === rideKey &&
    before?.igpsport?.exactSampleGrid !== undefined
  )
    return {
      outcome: 'unchanged',
      activityId: id,
      title: before.title,
      localDate: before.localDate,
      routeStored: before.igpsport?.routeAvailable ?? false,
    };

  const profile = await loadProfile(tx);
  // Built before the activity so the stored facts say whether a route was actually
  // kept: an oversized track is dropped, and nothing downstream may offer it.
  const gpx = trackGpx(facts.points);
  const normalized = normalizeRide(facts, effective, profile?.timezone ?? 'UTC', gpx !== null);
  const next = nextActivity(normalized, id, previous);
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const planned = linkedWorkouts(state.workouts).get(id);
  if (planned && !canLinkSport(planned, next))
    throw new RideImportError(
      `${next.title} on ${next.localDate} changed sport and is linked to “${planned.title}”. Unlink the planned workout, then import the ride again.`,
    );

  const changes: EntityChange[] = [];
  const unchanged = Boolean(before) && canonical(before) === canonical(next);
  if (!unchanged) {
    const after = before ? { ...next, revision: before.revision + 1 } : next;
    changes.push({ entity: 'activity', id, before, after });
    if (planned) {
      const correction = reconcileImportedCompletion(planned, after);
      if (correction) changes.push(correction);
    }
    await persistChanges(changes, tx);
    await reconcileTrainerMatches(tx, [id]);
  }
  // A replacement recording without a usable track takes the old one away: race
  // matching and past efforts read the saved row itself, so leaving it there would
  // offer a track this ride no longer has while its details hide the download.
  if (gpx) await saveActivityRoute(tx, id, gpx);
  else await removeActivityRoutes(tx, [id]);
  // The recording itself. This is the first importer to fill the stream store, which until now
  // only ever heard from a trainer ride, so an outdoor ride's watts reach the power curve and
  // the pacing plan from here. A recording that carries no readings at all, or one replaced by
  // a file that carries none, leaves nothing behind to be read as this ride's shape.
  if (facts.samples)
    await savePowerStream(tx, {
      activityId: id,
      startedAt: next.startedAt,
      localDate: next.localDate,
      ...facts.samples,
    });
  else await removePowerRecordings(tx, [id]);
  if (existing && existing.ride_id !== rideKey) await forgetRideId(tx, existing.ride_id);
  await saveRideIdentity(tx, {
    ride_id: rideKey,
    activity_id: id,
    fit_identity: facts.fileIdentity,
    fit_digest: digest,
    local_date: next.localDate,
  });
  if (!before && !unchanged) {
    const dates = new Set(
      state.workouts.flatMap((workout) => [
        effectiveDate(workout, state.plans),
        workout.completion?.performedDate,
      ]),
    );
    if (dates.has(next.localDate)) await autoLinkImportedActivities(tx, [next.localDate], [id]);
  }
  return {
    outcome: before ? (unchanged ? 'unchanged' : 'updated') : 'imported',
    activityId: id,
    title: next.title,
    localDate: next.localDate,
    routeStored: Boolean(gpx),
  };
}
