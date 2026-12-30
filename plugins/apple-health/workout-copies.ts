import type { Activity } from '@athlete-panel/contracts';
import { distanceSport, indoorVariants } from './workout-sports';

export function isStravaSource(name: string) {
  return name.trim().toLowerCase() === 'strava';
}

export function namedSource(name: string | null | undefined): name is string {
  return !!name && !/^unknown( source)?$/i.test(name);
}

// HealthKit gives each writer a separate UUID. A named source other than
// Strava can supply the original, but an absent source cannot establish it.
export function copySource(activity: Activity) {
  const name = activity.appleHealth?.recordingSource.trim();
  if (activity.provider !== 'apple-health' || !namedSource(name)) return;
  return isStravaSource(name) ? 'strava' : 'original';
}

const standardLimits = { start: 30, timer: 0.02, distance: 0.02, paused: 0.01 };
const distanceLimits = { start: 60, timer: 0.05, distance: 0.03, paused: 0.02 };
const closeDistanceFraction = 0.002;
const exportStartSeconds = 15;

type Measured = Activity & {
  durationSeconds: number;
  elapsedSeconds: number;
  distanceMeters: number;
};

function measured(a: Activity): a is Measured {
  return (
    distanceSport(a) &&
    !!copySource(a) &&
    !!a.durationSeconds &&
    !!a.elapsedSeconds &&
    a.durationSeconds <= a.elapsedSeconds &&
    !!a.distanceMeters
  );
}

const startSeconds = (a: Activity) => Date.parse(a.startedAt) / 1000;
const startGap = (a: Activity, b: Activity) => Math.abs(startSeconds(a) - startSeconds(b));
const endSeconds = (a: Measured) => startSeconds(a) + a.elapsedSeconds;
const uninterrupted = (a: Measured) => a.durationSeconds === a.elapsedSeconds;
const sameSport = (a: Activity, b: Activity) =>
  a.sport === b.sport && a.sportSubgroup === b.sportSubgroup;

function closeDistance(a: Measured, b: Measured) {
  const limit = a.sportSubgroup === b.sportSubgroup ? 20 : 1;
  return (
    Math.abs(a.distanceMeters - b.distanceMeters) <=
    Math.min(limit, Math.min(a.distanceMeters, b.distanceMeters) * closeDistanceFraction)
  );
}

// A full-timer export can include some or all of a recorder's stopped time.
// Do not extrapolate beyond the recording or absorb a partial workout.
function pausedExport(original: Measured, copy: Measured, repeated = false) {
  if (uninterrupted(original) || !uninterrupted(copy) || !closeDistance(original, copy))
    return false;
  const start = startGap(original, copy);
  if (start > original.durationSeconds * 0.05) return false;
  const sameSpan = Math.abs(original.elapsedSeconds - copy.elapsedSeconds) <= 2;
  if (original.sportSubgroup !== copy.sportSubgroup) return sameSpan && start <= exportStartSeconds;
  if (sameSpan) return start <= (repeated ? exportStartSeconds : 2);
  return (
    start === 0 &&
    copy.elapsedSeconds >= original.durationSeconds &&
    copy.elapsedSeconds < original.elapsedSeconds &&
    original.elapsedSeconds - copy.elapsedSeconds <= Math.min(20 * 60, original.elapsedSeconds / 3)
  );
}

function compareTiming(a: Activity, b: Activity, limits: typeof standardLimits) {
  if (!a.durationSeconds || !b.durationSeconds) return;
  const start = startGap(a, b);
  const shorter = Math.min(a.durationSeconds, b.durationSeconds);
  if (start > Math.min(limits.start, shorter * 0.05)) return;

  const durationGap = Math.abs(a.durationSeconds - b.durationSeconds);
  const timerLimit = Math.min(60, shorter * limits.timer);
  if (
    a.elapsedSeconds != null &&
    b.elapsedSeconds != null &&
    Math.abs(a.elapsedSeconds - b.elapsedSeconds) > 60
  )
    return;
  if (durationGap <= timerLimit) return start <= 2 && durationGap <= 2 ? 'precise' : 'close';

  // The shorter timer must have enough extra stopped time to explain the
  // difference beyond ordinary timer drift. Equal pauses prove nothing.
  if (durationGap > Math.min(30 * 60, shorter / 2)) return;
  if (a.elapsedSeconds == null || b.elapsedSeconds == null) return;
  const pauseA = a.elapsedSeconds - a.durationSeconds;
  const pauseB = b.elapsedSeconds - b.durationSeconds;
  const extraPause = a.durationSeconds < b.durationSeconds ? pauseA - pauseB : pauseB - pauseA;
  if (extraPause >= durationGap - timerLimit) return 'paused';
}

function similarMeasurements(a: Activity, b: Activity, limits: typeof standardLimits) {
  const timing = compareTiming(a, b, limits);
  if (!timing) return false;
  if (a.distanceMeters === null || b.distanceMeters === null) return timing === 'precise';
  const shorter = Math.min(a.distanceMeters, b.distanceMeters);
  if (shorter === 0) return a.distanceMeters === b.distanceMeters && timing === 'precise';
  const tolerance = timing === 'paused' ? limits.paused : limits.distance;
  return Math.abs(a.distanceMeters - b.distanceMeters) <= shorter * tolerance;
}

// The caller groups by local day and exact Apple workout type.
function sameSession(original: Activity, copy: Activity) {
  if (original.sportResolution !== 'resolved' || copy.sportResolution !== 'resolved') return false;
  const same = sameSport(original, copy);
  if (!same && !indoorVariants(original, copy)) return false;
  if (!measured(original) || !measured(copy))
    return same && similarMeasurements(original, copy, standardLimits);
  if (pausedExport(original, copy)) return true;
  if (same) return similarMeasurements(original, copy, distanceLimits);

  // Crossing an indoor flag needs much stronger evidence than sharing a type.
  const timing = compareTiming(original, copy, standardLimits);
  return (
    !!timing &&
    timing !== 'paused' &&
    Math.abs(original.distanceMeters - copy.distanceMeters) <=
      Math.min(
        1,
        Math.min(original.distanceMeters, copy.distanceMeters) * standardLimits.distance,
      ) &&
    startGap(original, copy) <= 5 &&
    Math.abs(original.elapsedSeconds - copy.elapsedSeconds) <= 2
  );
}

// Each export must match a single original. Compare the entire spread so a
// chain of small shifts cannot connect independent sessions.
function repeatedStravaCopies(original: Activity, copies: Activity[]) {
  const first = copies[0]!;
  if (!first.distanceMeters || !first.elapsedSeconds) return false;
  if (
    !copies.every(
      (c) =>
        c.durationSeconds === first.durationSeconds && c.elapsedSeconds === first.elapsedSeconds,
    )
  )
    return false;
  if (
    copies.every(
      (c) =>
        c.sportSubgroup === first.sportSubgroup &&
        c.startedAt === first.startedAt &&
        c.distanceMeters === first.distanceMeters,
    )
  )
    return true;

  if (
    !measured(original) ||
    first.elapsedSeconds !== original.elapsedSeconds ||
    !copies.every(measured)
  )
    return false;
  const distances = new Map<string, number>();
  for (const copy of copies) {
    if (!pausedExport(original, copy, true)) return false;
    const key = JSON.stringify([copy.startedAt, copy.sportSubgroup]);
    const prior = distances.get(key);
    if (prior !== undefined && prior !== copy.distanceMeters) return false;
    distances.set(key, copy.distanceMeters);
  }
  const starts = copies.map(startSeconds);
  const shortest = Math.min(...distances.values());
  return (
    Math.max(...starts) - Math.min(...starts) <= exportStartSeconds &&
    Math.max(...distances.values()) - shortest <= Math.min(10, shortest * closeDistanceFraction)
  );
}

function sameInterval(a: Measured, b: Measured) {
  const start = startGap(a, b);
  const end = Math.abs(endSeconds(a) - endSeconds(b));
  return (
    start <= 5 && end <= 5 && start + end <= Math.min(a.elapsedSeconds, b.elapsedSeconds) * 0.01
  );
}

function hasHeartRate(a: Activity) {
  return !!a.averageHeartRateBpm || !!a.maxHeartRateBpm;
}

function richerStravaRecording(a: Measured, b: Measured) {
  const [detail, simple] = uninterrupted(a) ? [b, a] : [a, b];
  if (
    hasHeartRate(detail) &&
    !hasHeartRate(simple) &&
    simple.durationSeconds >= detail.durationSeconds &&
    simple.durationSeconds <= detail.elapsedSeconds &&
    pausedExport(detail, simple)
  )
    return detail;
}

// Ordinary exports were resolved first. Only isolated pairs can use the
// wider distance limits. Conflicting intervals must stay separate.
function preferredRecording(a: Measured, b: Measured) {
  const sameSource = copySource(a) === copySource(b);
  if (sameSource) {
    if (copySource(a) !== 'strava') return;
    if (!uninterrupted(a) || !uninterrupted(b)) return richerStravaRecording(a, b);
  } else {
    if (!uninterrupted(a) && !uninterrupted(b)) return;
    if (!compareTiming(a, b, distanceLimits)) return;
  }
  if (!sameInterval(a, b) || a.distanceMeters === b.distanceMeters) return;
  const [longer, shorter] = a.distanceMeters > b.distanceMeters ? [a, b] : [b, a];
  const tolerance = sameSource ? 0.25 : 0.1;
  if (longer.distanceMeters - shorter.distanceMeters <= shorter.distanceMeters * tolerance)
    return longer;
}

// Two separate workouts are only parts of a summary when their own clocks
// and distances account for it. Never infer a segment from containment alone.
function combinedWorkout(summary: Measured, first: Measured, last: Measured) {
  const gap = startSeconds(last) - endSeconds(first);
  const total = first.distanceMeters + last.distanceMeters;
  return (
    uninterrupted(summary) &&
    summary.distanceMeters > Math.max(first.distanceMeters, last.distanceMeters) &&
    sameSport(summary, first) &&
    sameSport(last, first) &&
    Math.abs(startSeconds(summary) - startSeconds(first)) <=
      Math.min(30, first.elapsedSeconds * 0.05) &&
    gap >= 0 &&
    gap <= 60 &&
    Math.abs(endSeconds(summary) - endSeconds(last)) <=
      Math.min(300, summary.elapsedSeconds * 0.05, last.elapsedSeconds * 0.25) &&
    Math.abs(total - summary.distanceMeters) <=
      Math.min(50, Math.min(total, summary.distanceMeters) * closeDistanceFraction)
  );
}

// A short final segment can put the complete summary inside the first
// segment's ordinary copy limits. Check the whole interval before pairing.
function matchSummary(group: Activity[], retained: Map<string, Activity>) {
  if (group.length < 3 || !group.every(measured)) return false;
  const originals = group.filter((a) => copySource(a) === 'original');
  if (originals.length !== 1) return false;
  const first = originals[0]!;
  const strava = group.filter((a) => a !== first);
  const tails = strava.filter((a) => startSeconds(a) >= endSeconds(first));
  if (tails.length !== 1) return false;
  const last = tails[0]!;
  const summaries = strava.filter((a) => a !== last && combinedWorkout(a, first, last));
  if (summaries.length !== 1) return false;
  const summary = summaries[0]!;

  // An extra export must fit the first segment and finish closer to its end.
  // A second recording covering the finish could be a competing summary.
  const exports = strava.filter((a) => a !== last && a !== summary);
  for (const copy of exports) {
    const finish = endSeconds(copy);
    if (Math.abs(finish - endSeconds(first)) >= Math.abs(finish - endSeconds(last))) return false;
    if (copy.distanceMeters >= summary.distanceMeters || !sameSession(first, copy)) return false;
  }
  if (exports.length > 1 && !repeatedStravaCopies(first, exports)) return false;
  for (const copy of exports) retained.set(copy.id, first);
  retained.set(first.id, summary);
  retained.set(last.id, summary);
  return true;
}

function matchOverlap(group: Activity[], retained: Map<string, Activity>) {
  if (group.length < 2 || matchSummary(group, retained)) return;
  matchOriginals(group, retained);
  if (group.length !== 2 || !group.every(measured)) return;
  const first = group[0]!;
  const second = group[1]!;
  if (retained.has(first.id) || retained.has(second.id)) return;
  if (!sameSport(first, second)) return;
  const keep = preferredRecording(first, second);
  if (keep) retained.set((keep === first ? second : first).id, keep);
}

// Group by overlapping intervals, so an adjacent session is independent. A
// previously matched export stays attached to its segment even under a summary.
function matchOverlappingWorkouts(day: Activity[], retained: Map<string, Activity>) {
  const workouts = day.sort((a, b) => startSeconds(a) - startSeconds(b));
  let group: Activity[] = [];
  let end = -Infinity;
  for (const activity of workouts) {
    const start = startSeconds(activity);
    if (start >= end) {
      matchOverlap(group, retained);
      group = [];
    }
    group.push(activity);
    end = Math.max(end, start + (activity.elapsedSeconds ?? activity.durationSeconds ?? 0));
  }
  matchOverlap(group, retained);
}

function recordingsByDayAndType(activities: Activity[]) {
  const groups = new Map<string, Activity[]>();
  for (const activity of activities) {
    if (activity.provider !== 'apple-health' || !activity.appleHealth?.workoutType) continue;
    const key = activity.localDate + '/' + activity.appleHealth.workoutType;
    const group = groups.get(key) ?? [];
    group.push(activity);
    groups.set(key, group);
  }
  return groups;
}

function matchOriginals(day: Activity[], originals: Map<string, Activity>) {
  const ambiguous = new Set<Activity>();
  const copies = new Map<Activity, Activity[]>();
  const candidates = day.filter((a) => copySource(a) === 'original');
  for (const copy of day) {
    if (copySource(copy) !== 'strava') continue;
    const matches = candidates.filter((original) => sameSession(original, copy));
    if (!matches.length) continue;
    if (matches.length > 1) {
      for (const candidate of matches) ambiguous.add(candidate);
      continue;
    }
    const original = matches[0]!;
    const group = copies.get(original) ?? [];
    group.push(copy);
    copies.set(original, group);
  }
  for (const [original, group] of copies) {
    if (ambiguous.has(original)) continue;
    if (group.length > 1 && !repeatedStravaCopies(original, group)) continue;
    for (const copy of group) originals.set(copy.id, original);
  }
}

/** Resolve complete summaries, ordinary recorder copies, then isolated pairs. */
export function originalsForStravaCopies(activities: Activity[]) {
  const retained = new Map<string, Activity>();
  for (const day of recordingsByDayAndType(activities).values()) {
    matchOverlappingWorkouts(day, retained);
  }
  return retained;
}
