import {
  appleHealthCopyActor as copyActor,
  canLinkSport,
  type Activity,
  type EntityChange,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { persistAndAudit } from '../../instance/commit';
import { persistChanges } from '../../instance/services';
import type { Transaction } from '../../packages/host/src/db';
import { importedActivitiesById, reviewedRecordingIds } from '../activity-records/public/server';
import { replaceAutomaticRecording } from '../training/public/server';
import {
  copySource,
  isStravaSource,
  originalsForStravaCopies,
  startToleranceSeconds,
} from './workout-copies';

export function linkedWorkouts(
  workouts: readonly Workout[],
  changes: readonly EntityChange[] = [],
) {
  const linked = new Map<string, Workout>();
  for (const workout of workouts)
    if (workout.completion?.activityId) linked.set(workout.completion.activityId, workout);
  // A correction in this upload can already have advanced the linked workout.
  for (const change of changes) {
    if (change.entity !== 'workout' || !change.after) continue;
    const updated = change.after as Workout;
    if (updated.completion?.activityId) linked.set(updated.completion.activityId, updated);
  }
  return linked;
}

function canHideCopy(
  copy: Activity,
  original: Activity,
  linked: ReadonlyMap<string, Workout>,
  protectedIds: ReadonlySet<string>,
) {
  if (copy.importedSport || protectedIds.has(copy.id)) return false;
  const workout = linked.get(copy.id);
  return (
    !workout ||
    (workout.completion?.linkMethod === 'automatic' &&
      !linked.has(original.id) &&
      !protectedIds.has(original.id) &&
      canLinkSport(workout, original))
  );
}

// The active HealthKit window survives hiding a copy. Real deletions and
// exclusions remove the window, so they cannot be undone by this projection.
async function nearbyRecordings(tx: Transaction, starts: string[]) {
  // Two Strava workouts can compete for the same original. Check each
  // affected copy's alternatives in both directions before choosing a pair.
  const affected = 2 * startToleranceSeconds;
  const radius = 2 * affected;
  return tx<{ activity_id: string; recording_source: string; affected: boolean }[]>`
    select i.activity_id, w.recording_source, bool_or(abs(extract(epoch from (w.started_at - anchor))) <= ${affected}) as affected
    from unnest(${starts}::timestamptz[]) as anchors(anchor)
    join apple_health.workout_windows w
      on tstzrange(w.started_at, w.ended_at, '[)') &&
        tstzrange(anchor - ${radius} * interval '1 second', anchor + ${radius} * interval '1 second', '[]')
      and abs(extract(epoch from (w.started_at - anchor))) <= ${radius}
    join apple_health.workouts i on i.uuid=w.workout_uuid
    where not i.deleted and w.recording_source is not null
    group by i.activity_id, w.recording_source`;
}

async function protectedRecordings(
  tx: Transaction,
  ids: string[],
  state: WorkspaceState,
  originals: ReadonlyMap<string, Activity>,
  linked: ReadonlyMap<string, Workout>,
) {
  if (!originals.size) return new Set<string>();
  const protectedIds = await reviewedRecordingIds(tx, ids);
  // A correction can bring separately linked copies together. Never choose a
  // completion by row order or move two plans onto the same original.
  const claimed = new Set<string>();
  for (const [id, original] of originals) {
    if (!linked.has(id)) continue;
    if (claimed.has(original.id)) protectedIds.add(original.id);
    claimed.add(original.id);
  }
  // The first change is always the hidden activity. Undo is the owner's
  // decision to count that recording separately, including on history resends.
  const restored = await tx<{ id: string }[]>`
    select changes#>>'{0,id}' as id from host.changes
    where actor=${copyActor} and undone_at is not null and changes#>>'{0,id}'=any(${ids})`;
  for (const { id } of restored) protectedIds.add(id);
  for (const race of state.raceLinks) if (race.activityId) protectedIds.add(race.activityId);
  for (const review of state.raceReviews) if (review.activity) protectedIds.add(review.activity.id);
  for (const benchmark of state.benchmarks)
    for (const { source } of benchmark.links)
      if (source.activityId) protectedIds.add(source.activityId);
  return protectedIds;
}

export async function reconcileAppleCopies(
  tx: Transaction,
  touched: Activity[],
  state: WorkspaceState,
  changes: EntityChange[] = [],
) {
  const starts = [...new Set(touched.filter(copySource).map((a) => a.startedAt))];
  const pairedOriginals = new Map<string, string[]>();
  if (!starts.length) return pairedOriginals;
  const rows = await nearbyRecordings(tx, starts);
  if (!rows.some((row) => row.affected && isStravaSource(row.recording_source)))
    return pairedOriginals;
  const ids = rows.map((row) => row.activity_id);
  const stored = await importedActivitiesById(tx, 'apple-health', ids);
  const originals = originalsForStravaCopies([...stored.values()].map((record) => record.activity));
  const linked = linkedWorkouts(state.workouts, changes);
  const protectedIds = await protectedRecordings(tx, ids, state, originals, linked);
  const restored: EntityChange[] = [];
  for (const { activity_id: id, affected } of rows) {
    const record = stored.get(id);
    if (!affected || !record || copySource(record.activity) !== 'strava') continue;
    const original = originals.get(id);
    if (original && canHideCopy(record.activity, original, linked, protectedIds)) {
      const copies = pairedOriginals.get(original.id) ?? [];
      copies.push(id);
      pairedOriginals.set(original.id, copies);
      if (record.deleted) continue;
      // Hide only the shared activity. Each pair can be undone independently
      // with its automatic link. Both private windows, routes and readings stay.
      const decision: EntityChange[] = [
        { entity: 'activity', id, before: record.activity, after: null },
      ];
      const workout = linked.get(id);
      if (workout) decision.push(replaceAutomaticRecording(workout, original));
      await persistAndAudit(
        tx,
        decision,
        `Kept the recording from ${original.appleHealth!.recordingSource} and hid the Strava copy of ${original.title} on ${original.localDate}.`,
        copyActor,
      );
    } else if (record.deleted) {
      restored.push({
        entity: 'activity',
        id,
        before: null,
        after: { ...record.activity, revision: record.revision + 1 },
      });
    }
  }
  if (restored.length) await persistChanges(restored, tx);
  return pairedOriginals;
}
