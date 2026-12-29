import { randomUUID } from 'node:crypto';
import {
  activitySchema,
  canLinkSport,
  type Activity,
  type EntityChange,
  type Workout,
} from '@athlete-panel/contracts';
import { loadProfile, loadWorkspace, persistChanges } from '../../instance/services';
import { persistAndAudit } from '../../instance/commit';
import { canonical } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import {
  preserveSportCorrection,
  reconcileTrainerMatches,
  importedActivitiesById,
  removeActivityRoutes,
  removePowerRecordings,
  saveActivityRoute,
  type StoredImportedActivity,
} from '../activity-records/public/server';
import { autoLinkImportedActivities, reconcileImportedCompletion } from '../training/public/server';
import { effectiveDate } from '../training/public/shared';
import {
  deleteHeartRateSamples,
  importHeartRateSamples,
  removeWorkoutWindows,
  saveWorkoutWindows,
} from './heart-rate-store';
import { normalizeWorkout } from './normalize';
import { linkedWorkouts, reconcileAppleCopies } from './reconcile-copies';
import { copySource } from './workout-copies';
import { exceedsSendClockTolerance, workoutUuid, type WorkoutBatch } from './protocol';
import {
  identities,
  previouslyDeleted,
  saveIdentities,
  updateImportStatus,
  type BatchResult,
  type WorkoutIdentity,
} from './repository';

export async function persistRetractions(
  tx: Transaction,
  activities: Activity[],
  reason: 'deleted' | 'excluded',
  planned: ReadonlyMap<string, Workout>,
) {
  if (!activities.length) return [];
  const linked = activities.flatMap((activity) => {
    const workout = planned.get(activity.id);
    const change = workout ? reconcileImportedCompletion(workout, null) : null;
    return change ? [change] : [];
  });
  if (linked.length)
    await persistAndAudit(
      tx,
      linked,
      reason === 'deleted'
        ? 'Apple Health deleted an activity. Returned linked sessions to planned.'
        : 'Apple Health source excluded. Returned linked sessions to planned.',
      'system',
    );
  await persistChanges(
    activities.map((activity) => ({
      entity: 'activity',
      id: activity.id,
      before: activity,
      after: null,
    })),
    tx,
  );
  const activityIds = activities.map((activity) => activity.id);
  await reconcileTrainerMatches(tx, activityIds);
  await removeActivityRoutes(tx, activityIds);
  // Power is stored per recording like a route is, so it goes the same way the route does.
  await removePowerRecordings(tx, activityIds);
  return removeWorkoutWindows(tx, activityIds);
}

type NormalizedWorkout = NonNullable<ReturnType<typeof normalizeWorkout>>;

function updateActivity(workout: NormalizedWorkout, id: string, previous?: StoredImportedActivity) {
  const active = previous?.deleted === false ? previous.activity : null;
  const facts = { ...workout.facts };
  if (previous?.activity.startedAt === facts.startedAt && facts.dateSource === 'inferred') {
    facts.localDate = previous.activity.localDate;
    facts.dateSource = previous.activity.dateSource;
  }
  if (!workout.route && active?.appleHealth?.routeAvailable)
    facts.appleHealth = {
      ...facts.appleHealth,
      routeAvailable: true,
      estimatedElevationMeters: active.appleHealth.estimatedElevationMeters,
    };
  return preserveSportCorrection(
    activitySchema.parse({
      ...facts,
      id,
      revision: active?.revision ?? (previous ? previous.revision + 1 : 1),
    }),
    previous?.activity,
  );
}

function batchIssues(result: BatchResult, issue: string) {
  result.issueCount++;
  if (result.issues.length < 10) result.issues.push(issue);
}

function receivedWorkouts(batch: WorkoutBatch, zone: string, report: BatchResult) {
  const workouts = new Map<string, NormalizedWorkout | null>();
  for (const [index, raw] of batch.allenamenti.entries()) {
    const workout = normalizeWorkout(raw, zone);
    if (workout) workouts.set(workout.uuid, workout);
    else {
      batchIssues(report, `Workout ${index + 1} has an invalid ID, sport, or date.`);
      const uuid =
        raw && typeof raw === 'object' && 'uuid' in raw
          ? workoutUuid.safeParse(raw.uuid).data
          : null;
      if (uuid && !workouts.has(uuid)) workouts.set(uuid, null);
    }
  }
  return workouts;
}

async function observeSources(tx: Transaction, names: string[]) {
  const added = names.length
    ? await tx`insert into apple_health.sources ${tx(
        names.map((name) => ({ name })),
        'name',
      )}
      on conflict(name) do nothing returning name`
    : [];
  const rows = await tx<{ name: string }[]>`select name from apple_health.sources where excluded`;
  return { excludedSources: new Set(rows.map((row) => row.name)), added: added.length > 0 };
}

function stageWorkoutUpdates(
  workouts: ReturnType<typeof receivedWorkouts>,
  sentAt: Date,
  previousRecords: {
    existing: ReadonlyMap<string, WorkoutIdentity>;
    stored: ReadonlyMap<string, StoredImportedActivity>;
    linked: ReadonlyMap<string, Workout>;
    excludedSources: ReadonlySet<string>;
  },
  report: BatchResult,
) {
  const { existing, stored, linked, excludedSources } = previousRecords;
  const changed: EntityChange[] = [];
  const touched: WorkoutIdentity[] = [];
  const retracted: Activity[] = [];
  const tracks: { id: string; gpx: string }[] = [];
  const accepted: Activity[] = [];
  const inserted: Activity[] = [];
  let allWorkoutsAccepted = report.issueCount === 0;
  const windows: NormalizedWorkout['window'][] = [];
  for (const [uuid, workout] of workouts) {
    const identity = existing.get(uuid);
    const id = identity?.activity_id ?? randomUUID();
    const record: WorkoutIdentity = {
      uuid,
      activity_id: id,
      sent_at: sentAt,
      deleted: false,
      recording_source:
        workout?.facts.appleHealth.recordingSource ?? identity?.recording_source ?? null,
      issues: { ...identity?.issues },
    };
    touched.push(record);
    if (record.recording_source !== null && excludedSources.has(record.recording_source)) {
      report.excluded++;
      // A corrected source label may put a previously visible activity in an excluded source.
      const prior = stored.get(id);
      if (prior && !prior.deleted) retracted.push(prior.activity);
      record.issues = {};
      continue;
    }
    if (!workout) {
      record.issues.invalid = `Workout ${uuid} has an invalid sport or date. Correct it on the iPhone and resend history.`;
      continue;
    }
    delete record.issues.invalid;
    const previous = stored.get(id);
    const before = previous?.deleted === false ? previous.activity : null;
    const next = updateActivity(workout, id, previous);
    const planned = linked.get(id);
    if (planned && !canLinkSport(planned, next)) {
      allWorkoutsAccepted = false;
      record.issues.sport = `The workout linked to “${planned.title}” on ${next.localDate} changed sport. Unlink the planned workout and resend history from the iPhone.`;
      batchIssues(report, record.issues.sport);
      continue;
    }
    delete record.issues.sport;
    if (workout.invalidRoute) {
      record.issues.route = `${next.title} on ${next.localDate} had an invalid or oversized GPS route. Resend the route from the iPhone.`;
      batchIssues(report, record.issues.route);
    } else if (workout.route) delete record.issues.route;
    accepted.push(next);
    windows.push(workout.window);
    if (workout.route) tracks.push({ id, gpx: workout.route.gpx });
    if (before && canonical(before) === canonical(next)) continue;
    const after = before ? { ...next, revision: before.revision + 1 } : next;
    changed.push({ entity: 'activity', id, before, after });
    if (!previous) inserted.push(after);
    if (planned) {
      const correction = reconcileImportedCompletion(planned, after);
      if (correction) changed.push(correction);
    }
    report.imported++;
  }

  return {
    changed,
    touched,
    retracted,
    tracks,
    windows,
    accepted,
    candidates: allWorkoutsAccepted ? inserted : [],
  };
}

async function storedWorkouts(tx: Transaction, existing: Awaited<ReturnType<typeof identities>>) {
  const stored = await importedActivitiesById(
    tx,
    'apple-health',
    [...existing.values()].map((row) => row.activity_id),
  );
  // A hidden Strava copy is still a live import. Compare retries with its
  // saved facts, retain its route, and process actual deletions normally.
  for (const { activity_id, has_window } of existing.values()) {
    const record = stored.get(activity_id);
    if (record?.deleted && has_window && copySource(record.activity) === 'strava') {
      record.deleted = false;
      record.activity.revision = record.revision;
    }
  }
  return stored;
}

async function importWorkouts(tx: Transaction, batch: WorkoutBatch) {
  if (!batch.allenamenti.length && !batch.eliminati.length)
    return { ranges: [], reconsider: [], added: false };
  const report: BatchResult = { imported: 0, removed: 0, excluded: 0, issues: [], issueCount: 0 };
  const sentAt = new Date(batch.inviato);
  const zone = batch.allenamenti.length ? (await loadProfile(tx))?.timezone : null;
  const workouts = receivedWorkouts(batch, zone ?? 'UTC', report);
  const deleted = new Set(batch.eliminati);
  const existing = await identities(tx, [...new Set([...workouts.keys(), ...deleted])]);
  for (const uuid of deleted) if (!existing.has(uuid) && !workouts.has(uuid)) deleted.delete(uuid);
  const blocked = await previouslyDeleted(
    tx,
    [...workouts.keys()].filter((uuid) => !existing.has(uuid)),
  );
  const sources = new Set<string>();
  for (const [uuid, workout] of workouts) {
    const identity = existing.get(uuid);
    if (
      blocked.has(uuid) ||
      deleted.has(uuid) ||
      identity?.deleted ||
      // A valid resend can repair a future timestamp accepted by an earlier receiver.
      (identity &&
        identity.sent_at > sentAt &&
        !exceedsSendClockTolerance(identity.sent_at.getTime()))
    )
      workouts.delete(uuid);
    else if (workout) sources.add(workout.facts.appleHealth.recordingSource);
  }
  if (!workouts.size && !deleted.size) {
    if (report.issueCount) await updateImportStatus(tx, report, false, null, null);
    return { ranges: [], reconsider: [], added: false };
  }
  const stored = await storedWorkouts(tx, existing);
  // Only load the linked records in the workspace. Backfill is not a full activity-history read.
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const linked = linkedWorkouts(state.workouts);
  const { excludedSources, added } = await observeSources(tx, [...sources]);
  const { changed, touched, retracted, tracks, windows, candidates, accepted } =
    stageWorkoutUpdates(workouts, sentAt, { existing, stored, linked, excludedSources }, report);

  const removed: Activity[] = [];
  for (const uuid of deleted) {
    const identity = existing.get(uuid);
    if (identity?.deleted) continue;
    const id = identity?.activity_id ?? randomUUID();
    const previous = stored.get(id);
    if (previous && !previous.deleted) removed.push(previous.activity);
    touched.push({
      uuid,
      activity_id: id,
      sent_at: sentAt,
      deleted: true,
      recording_source: null,
      issues: {},
    });
  }
  report.removed = removed.length;
  const retractedWindows = await persistRetractions(tx, retracted, 'excluded', linked);
  const removedWindows = await persistRetractions(tx, removed, 'deleted', linked);
  if (changed.length) {
    await persistChanges(changed, tx);
    await reconcileTrainerMatches(
      tx,
      changed.filter((c) => c.entity === 'activity').map((c) => c.id),
    );
  }
  for (const { id, gpx } of tracks) await saveActivityRoute(tx, id, gpx);
  await saveIdentities(tx, touched);
  const changedWindows = await saveWorkoutWindows(tx, windows);
  // Include old starts for moves and source changes, and unchanged accepted
  // uploads for the first history resend after an upgrade.
  const affected = [...removed, ...retracted, ...accepted];
  for (const change of changed)
    if (change.entity === 'activity' && change.before) affected.push(change.before as Activity);
  const copiesByOriginal = await reconcileAppleCopies(tx, affected, state, changed);
  // A retraction in this batch can switch a workout from its performed date back to its plan date.
  const workoutDates = new Set(
    state.workouts.flatMap((workout) => [
      effectiveDate(workout, state.plans),
      workout.completion?.performedDate,
    ]),
  );
  // A replacement is not a new session. In particular, do not redo an
  // explicit unlink of a previously imported Strava activity.
  const inserted = new Set(candidates.map((activity) => activity.id));
  const eligible = candidates.filter((activity) => {
    const copies = copiesByOriginal.get(activity.id) ?? [];
    return workoutDates.has(activity.localDate) && copies.every((id) => inserted.has(id));
  });
  if (eligible.length)
    await autoLinkImportedActivities(
      tx,
      eligible.map((activity) => activity.localDate),
      eligible.map((activity) => activity.id),
    );
  else if (changed.length || removed.length || retracted.length)
    await loadWorkspace(tx, undefined, { records: 'linked' });
  const dates = accepted.map((activity) => activity.localDate).sort();
  if (touched.length || report.issueCount)
    await updateImportStatus(tx, report, sources.size > 0, dates[0] ?? null, dates.at(-1) ?? null);
  return {
    ranges: [...retractedWindows, ...removedWindows, ...changedWindows],
    reconsider: touched.map((row) => row.uuid),
    added,
  };
}

export async function importAppleBatch(tx: Transaction, batch: WorkoutBatch) {
  const removed = await deleteHeartRateSamples(tx, batch.eliminati);
  const { ranges, reconsider, added } = await importWorkouts(tx, batch);
  return importHeartRateSamples(tx, batch.campioni, {
    ranges,
    reconsider: [...removed, ...reconsider],
    // A newly registered writer or a removed conflict may unblock an older batch.
    recoverPending: added || batch.eliminati.length > 0,
  });
}
