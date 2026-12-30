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
import { copySource, originalsForStravaCopies } from './workout-copies';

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

// A late segment can start hours after the summary. Look up the affected
// local days using the window index, allowing for any writer timezone, then
// use the persisted local date to exclude adjacent days. A hidden copy retains
// its window, while a genuine withdrawal or exclusion removes it.
async function recordingsOnDays(tx: Transaction, dates: Set<string>) {
  const rows = await tx<{ activity_id: string }[]>`
    select distinct i.activity_id
    from unnest(${[...dates]}::date[]) as touched(day)
    join apple_health.workout_windows w
      on tstzrange(w.started_at, w.ended_at, '[)') &&
        tstzrange((day - 1)::timestamp at time zone 'UTC', (day + 2)::timestamp at time zone 'UTC')
    join apple_health.workouts i on i.uuid=w.workout_uuid
    where not i.deleted`;
  const stored = await importedActivitiesById(
    tx,
    'apple-health',
    rows.map((r) => r.activity_id),
  );
  for (const [id, record] of stored) if (!dates.has(record.activity.localDate)) stored.delete(id);
  return stored;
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
  // Undo protects every recording restored by the owner, including both
  // parts of a combined run. A moved automatic workout link is not a copy.
  const restored = await tx<{ id: string }[]>`
    select item->>'id' as id from host.changes, lateral jsonb_array_elements(changes) as item
    where actor=${copyActor} and undone_at is not null
      and item->>'entity'='activity' and item->>'id'=any(${ids})`;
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
  const pairedOriginals = new Map<string, string[]>();
  if (!touched.length) return pairedOriginals;
  const stored = await recordingsOnDays(tx, new Set(touched.map((a) => a.localDate)));
  const originals = originalsForStravaCopies([...stored.values()].map((record) => record.activity));
  const linked = linkedWorkouts(state.workouts, changes);
  const protectedIds = await protectedRecordings(tx, [...stored.keys()], state, originals, linked);
  const groups = new Map<Activity, Activity[]>();
  for (const [id, original] of originals) {
    const group = groups.get(original) ?? [];
    group.push(stored.get(id)!.activity);
    groups.set(original, group);
  }

  const hidden = new Set<string>();
  for (const [original, group] of groups) {
    const byDistance = copySource(original) === 'strava';
    // A segment can have its own Strava exports. A plan link or owner
    // decision on any of them must not be moved onto a hidden segment.
    const exports = byDistance ? group.flatMap((a) => groups.get(a) ?? []) : [];
    if (
      byDistance &&
      [...group, ...exports].some(
        (a) => linked.has(a.id) || protectedIds.has(a.id) || a.importedSport,
      )
    )
      continue;
    const copies = group.filter((a) => canHideCopy(a, original, linked, protectedIds));
    if (!copies.length) continue;
    pairedOriginals.set(
      original.id,
      [...copies, ...exports].map((a) => a.id),
    );
    for (const copy of copies) hidden.add(copy.id);
    // Undo both segments together. Ordinary exports remain independently undoable.
    const decisions = byDistance ? [copies] : copies.map((copy) => [copy]);
    for (const decision of decisions) {
      if (decision.every((copy) => stored.get(copy.id)!.deleted)) continue;
      // A corrected segment can reappear while its partner stays hidden.
      // Renew both revisions so the latest Undo restores the whole decision.
      const changes: EntityChange[] = [];
      for (const copy of decision) {
        const before = { ...copy, revision: stored.get(copy.id)!.revision };
        changes.push({ entity: 'activity', id: copy.id, before, after: null });
        const workout = linked.get(copy.id);
        if (workout) changes.push(replaceAutomaticRecording(workout, original));
      }
      const reason =
        copies.length === 2 ? 'the two segments recorded separately' : 'a shorter Strava run';
      const summary = byDistance
        ? `Kept the longest Strava run by distance on ${original.localDate} and hid ${reason}.`
        : `Kept the recording from ${original.appleHealth!.recordingSource} and hid the Strava copy of ${original.title} on ${original.localDate}.`;
      await persistAndAudit(tx, changes, summary, copyActor);
    }
  }

  const restored: EntityChange[] = [];
  for (const [id, record] of stored) {
    if (record.deleted && !hidden.has(id)) {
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
