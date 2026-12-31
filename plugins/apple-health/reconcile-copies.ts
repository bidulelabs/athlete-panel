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

// A copy decision starts with a hidden activity and may include a moved
// workout link. Only activities determine which recordings Undo restores.
async function copyHistory(tx: Transaction, stored: StoredWorkouts) {
  const hidden = [...stored].filter(([, record]) => record.deleted).map(([id]) => id);
  const rows = await tx<{ restored: boolean; revisions: Record<string, number> }[]>`
    select c.undone_at is not null as restored,
           jsonb_object_agg(item->>'id', (item#>>'{before,revision}')::int + 1) as revisions
    from host.changes c, lateral jsonb_array_elements(c.changes) as item
    where c.actor=${copyActor} and item->>'entity'='activity'
      and (c.undone_at is not null or c.changes#>>'{0,id}'=any(${hidden}))
    group by c.id
    having bool_or(item->>'id'=any(${[...stored.keys()]}))`;
  const current = new Map<string, Set<string>>();
  const restored = new Set<string>();
  const restoredPairs = new Set<string>();
  for (const row of rows) {
    const ids = Object.keys(row.revisions);
    if (row.restored) {
      for (const id of ids) restored.add(id);
      if (ids.length === 1) restoredPairs.add(ids[0]!);
      continue;
    }
    // Training checks the deletion revision of every member atomically.
    // An older decision for the same IDs cannot cover a later deletion.
    const unchanged = ids.every((id) => {
      const record = stored.get(id);
      return record?.deleted && record.revision === row.revisions[id];
    });
    if (!unchanged) continue;
    const group = new Set(ids);
    for (const id of ids) current.set(id, group);
  }
  function isCurrent(decision: Activity[]) {
    const prior = current.get(decision[0]!.id);
    return prior?.size === decision.length && decision.every((copy) => prior.has(copy.id));
  }
  return { isCurrent, restored, restoredPairs };
}

async function recordingDecisions(
  tx: Transaction,
  stored: StoredWorkouts,
  state: WorkspaceState,
  originals: ReadonlyMap<string, Activity>,
  linked: ReadonlyMap<string, Workout>,
) {
  const { isCurrent, restored, restoredPairs } = await copyHistory(tx, stored);
  const protectedIds = await reviewedRecordingIds(tx, [...stored.keys()]);
  // A correction can bring separately linked copies together. Never choose a
  // completion by row order or move two plans onto the same original.
  const claimed = new Set<string>();
  for (const [id, original] of originals) {
    if (!linked.has(id)) continue;
    if (claimed.has(original.id)) protectedIds.add(original.id);
    claimed.add(original.id);
  }
  for (const id of restored) protectedIds.add(id);
  // A corrected distance can reverse a pair's preference. Respect Undo in
  // either direction. A restored segment can still have its own matched exports.
  for (const [id, original] of originals) if (restoredPairs.has(original.id)) protectedIds.add(id);
  for (const race of state.raceLinks) if (race.activityId) protectedIds.add(race.activityId);
  for (const review of state.raceReviews) if (review.activity) protectedIds.add(review.activity.id);
  for (const benchmark of state.benchmarks)
    for (const { source } of benchmark.links)
      if (source.activityId) protectedIds.add(source.activityId);
  return { protectedIds, isCurrent };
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
  const hidden = new Set<string>();
  if (!originals.size) {
    await restoreUnmatched(tx, stored, hidden);
    return pairedOriginals;
  }
  const linked = linkedWorkouts(state.workouts, changes);
  const { protectedIds, isCurrent } = await recordingDecisions(
    tx,
    stored,
    state,
    originals,
    linked,
  );
  const groups = new Map<Activity, Activity[]>();
  for (const [id, original] of originals) {
    const group = groups.get(original) ?? [];
    group.push(stored.get(id)!.activity);
    groups.set(original, group);
  }

  for (const [original, group] of groups) {
    const keepStrava = copySource(original) === 'strava';
    // A segment can have its own Strava exports. A plan link or owner
    // decision on any of them must not be moved onto a hidden segment.
    const exports = keepStrava ? group.flatMap((a) => groups.get(a) ?? []) : [];
    if (
      keepStrava &&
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
    for (const decision of keepStrava ? [copies] : copies.map((copy) => [copy])) {
      if (!isCurrent(decision)) await hideRecordings(tx, original, decision, stored, linked);
    }
  }

  await restoreUnmatched(tx, stored, hidden);
  return pairedOriginals;
}

type StoredWorkouts = Awaited<ReturnType<typeof recordingsOnDays>>;

async function restoreUnmatched(tx: Transaction, stored: StoredWorkouts, hidden: Set<string>) {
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
}

async function hideRecordings(
  tx: Transaction,
  kept: Activity,
  decision: Activity[],
  stored: StoredWorkouts,
  linked: ReadonlyMap<string, Workout>,
) {
  // Renew even a still-hidden segment when its previous group has split.
  const changes: EntityChange[] = [];
  for (const copy of decision) {
    const before = { ...copy, revision: stored.get(copy.id)!.revision };
    changes.push({ entity: 'activity', id: copy.id, before, after: null });
    const workout = linked.get(copy.id);
    if (workout) changes.push(replaceAutomaticRecording(workout, kept));
  }
  await persistAndAudit(tx, changes, matchSummary(kept, decision), copyActor);
}

function matchSummary(kept: Activity, hidden: Activity[]) {
  const date = kept.localDate;
  if (copySource(kept) !== 'strava')
    return `Kept the recording from ${kept.appleHealth!.recordingSource} and hid the Strava copy of ${kept.title} on ${date}.`;
  if (hidden.length === 2)
    return `Kept the combined Strava workout on ${date} and hid the two segments recorded separately.`;
  const copy = hidden[0]!;
  if (copySource(copy) === 'strava' && kept.durationSeconds !== kept.elapsedSeconds)
    return `Kept the Strava workout with heart rate and pause information on ${date} and hid its duplicate.`;
  return `Kept the Strava workout with the greater distance on ${date} and hid the shorter recording from ${copy.appleHealth!.recordingSource}.`;
}
