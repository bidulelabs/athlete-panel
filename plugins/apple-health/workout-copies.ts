import type { Activity } from '@athlete-panel/contracts';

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

const startToleranceSeconds = 30;
const pausedRunStartToleranceSeconds = 15;
const closeDistanceFraction = 0.002;

function sameWorkoutType(a: Activity, b: Activity) {
  return (
    a.appleHealth?.workoutType === b.appleHealth?.workoutType &&
    a.sportResolution === 'resolved' &&
    b.sportResolution === 'resolved' &&
    a.sport === b.sport
  );
}

// Apple Health stores the indoor flag separately from the running workout type.
function uneditedRun(a: Activity) {
  return (
    a.sport === 'running' &&
    a.appleHealth?.workoutType === 'running' &&
    !a.importedSport &&
    (a.sportSubgroup === null || a.sportSubgroup === 'indoor_running')
  );
}

function sameRunAcrossIndoorFlags(a: Activity, b: Activity) {
  return (
    uneditedRun(a) &&
    uneditedRun(b) &&
    Math.abs(Date.parse(a.startedAt) - Date.parse(b.startedAt)) <= 5000 &&
    a.elapsedSeconds != null &&
    b.elapsedSeconds != null &&
    Math.abs(a.elapsedSeconds - b.elapsedSeconds) <= 2
  );
}

function closeRunDistance(a: Activity, b: Activity) {
  if (!a.distanceMeters || !b.distanceMeters) return false;
  const limit = a.sportSubgroup === b.sportSubgroup ? 20 : 1;
  const shorter = Math.min(a.distanceMeters, b.distanceMeters);
  return (
    Math.abs(a.distanceMeters - b.distanceMeters) <=
    Math.min(limit, shorter * closeDistanceFraction)
  );
}

// Strava can use the whole exported interval as its timer. The original's
// active and elapsed times then bound how much stopped time it could include.
function pausedRunExport(original: Activity, copy: Activity) {
  if (!uneditedRun(original) || !uneditedRun(copy) || !closeRunDistance(original, copy))
    return false;
  const { durationSeconds: active, elapsedSeconds: elapsed } = original;
  const span = copy.elapsedSeconds;
  if (!active || !elapsed || !span || span !== copy.durationSeconds) return false;
  if (active >= Math.min(elapsed, span)) return false;

  const start = Math.abs(Date.parse(original.startedAt) - Date.parse(copy.startedAt)) / 1000;
  if (start > active * 0.05) return false;
  const sameSpan = Math.abs(elapsed - span) <= 2;
  if (original.sportSubgroup !== copy.sportSubgroup)
    return sameSpan && start <= pausedRunStartToleranceSeconds;
  if (sameSpan) return start <= 2;
  // When the end also differs, require the exact start and a contained run.
  return start === 0 && span < elapsed && elapsed - span <= Math.min(20 * 60, elapsed / 3);
}

function compareTiming(a: Activity, b: Activity) {
  if (!a.durationSeconds || !b.durationSeconds) return;

  const startGap = Math.abs(Date.parse(a.startedAt) - Date.parse(b.startedAt)) / 1000;
  const shorter = Math.min(a.durationSeconds, b.durationSeconds);
  if (startGap > Math.min(startToleranceSeconds, shorter * 0.05)) return;

  const durationGap = Math.abs(a.durationSeconds - b.durationSeconds);
  const compatibleElapsed =
    a.elapsedSeconds == null ||
    b.elapsedSeconds == null ||
    Math.abs(a.elapsedSeconds - b.elapsedSeconds) <= 60;
  if (durationGap <= Math.min(60, shorter * 0.02) && compatibleElapsed)
    return startGap <= 2 && durationGap <= 2 ? 'precise' : 'close';

  // One writer can count pauses in the timer or omit them from the end time.
  if (durationGap > Math.min(30 * 60, shorter / 2)) return;
  if (a.elapsedSeconds == null || b.elapsedSeconds == null) return;
  const pauseA = a.elapsedSeconds - a.durationSeconds;
  const pauseB = b.elapsedSeconds - b.durationSeconds;
  if (compatibleElapsed || Math.abs(pauseA - pauseB) <= 60) return 'paused';
}

function similarMeasurements(a: Activity, b: Activity) {
  const timing = compareTiming(a, b);
  if (!timing) return false;
  const sameSubgroup = a.sportSubgroup === b.sportSubgroup;
  if (a.distanceMeters === null || b.distanceMeters === null)
    return sameSubgroup && timing === 'precise';
  const distance = Math.min(a.distanceMeters, b.distanceMeters);
  if (distance === 0)
    return sameSubgroup && a.distanceMeters === b.distanceMeters && timing === 'precise';
  const gap = Math.abs(a.distanceMeters - b.distanceMeters);
  const tolerance = timing === 'paused' ? 0.01 : 0.02;
  if (gap > distance * tolerance) return false;
  return sameSubgroup || (timing !== 'paused' && gap <= 1 && sameRunAcrossIndoorFlags(a, b));
}

function sameSession(original: Activity, copy: Activity) {
  return (
    sameWorkoutType(original, copy) &&
    (similarMeasurements(original, copy) || pausedRunExport(original, copy))
  );
}

// Compare the entire set. A series of small start shifts must never chain
// together into a match that depends on which ID arrived first.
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

  // Only a full-span export of a paused run can account for variant writes.
  if (
    first.elapsedSeconds !== original.elapsedSeconds ||
    !copies.every((c) => pausedRunExport(original, c))
  )
    return false;
  const distances = new Map<Activity['sportSubgroup'], number>();
  const starts = copies.map((c) => Date.parse(c.startedAt));
  for (const copy of copies) {
    const prior = distances.get(copy.sportSubgroup);
    if (prior !== undefined && prior !== copy.distanceMeters) return false;
    distances.set(copy.sportSubgroup, copy.distanceMeters!);
  }
  const spreadSeconds = (Math.max(...starts) - Math.min(...starts)) / 1000;
  if (spreadSeconds > pausedRunStartToleranceSeconds) return false;
  if (distances.size === 1) return true;
  const shortest = Math.min(...distances.values());
  return (
    Math.max(...distances.values()) - shortest <= Math.min(10, shortest * closeDistanceFraction)
  );
}

type MeasuredRun = Activity & {
  durationSeconds: number;
  elapsedSeconds: number;
  distanceMeters: number;
};

function measuredRun(a: Activity): a is MeasuredRun {
  return (
    uneditedRun(a) &&
    a.sportResolution === 'resolved' &&
    !!copySource(a) &&
    !!a.durationSeconds &&
    !!a.elapsedSeconds &&
    !!a.distanceMeters
  );
}

const startSeconds = (a: Activity) => Date.parse(a.startedAt) / 1000;
const endSeconds = (a: MeasuredRun) => startSeconds(a) + a.elapsedSeconds;

// A distance disagreement alone is not evidence of a duplicate. Compare
// both endpoints of two uninterrupted Strava timers, with a unique winner.
function sameStravaRun(a: MeasuredRun, b: MeasuredRun) {
  const start = Math.abs(startSeconds(a) - startSeconds(b));
  const end = Math.abs(endSeconds(a) - endSeconds(b));
  return (
    copySource(b) === 'strava' &&
    b.durationSeconds === b.elapsedSeconds &&
    start <= 5 &&
    end <= 5 &&
    start + end <= Math.min(a.elapsedSeconds, b.elapsedSeconds) * 0.01 &&
    a.distanceMeters <= b.distanceMeters * 1.25
  );
}

// Two separate runs are only parts of a summary when their own clocks
// and distances account for it. Never infer a segment from containment alone.
function combinedRun(summary: MeasuredRun, first: MeasuredRun, last: MeasuredRun) {
  const gap = startSeconds(last) - endSeconds(first);
  const total = first.distanceMeters + last.distanceMeters;
  return (
    copySource(first) === 'original' &&
    copySource(last) === 'strava' &&
    Math.abs(startSeconds(summary) - startSeconds(first)) <=
      Math.min(startToleranceSeconds, first.elapsedSeconds * 0.05) &&
    gap >= 0 &&
    gap <= 60 &&
    Math.abs(endSeconds(summary) - endSeconds(last)) <=
      Math.min(300, summary.elapsedSeconds * 0.05, last.elapsedSeconds * 0.25) &&
    Math.abs(total - summary.distanceMeters) <=
      Math.min(50, Math.min(total, summary.distanceMeters) * closeDistanceFraction)
  );
}

function matchByDistance(group: Activity[], retained: Map<string, Activity>) {
  if (group.length !== 2 && group.length !== 3) return;
  if (!group.every(measuredRun)) return;
  const longest = group.reduce((a, b) => (a.distanceMeters > b.distanceMeters ? a : b));
  if (
    copySource(longest) !== 'strava' ||
    longest.durationSeconds !== longest.elapsedSeconds ||
    group.some((a) => a.sportSubgroup !== longest.sportSubgroup)
  )
    return;
  const others = group.filter((a) => a !== longest);
  if (others.some((a) => a.distanceMeters === longest.distanceMeters)) return;
  if (
    others.length === 1
      ? sameStravaRun(longest, others[0]!)
      : combinedRun(longest, others[0]!, others[1]!)
  ) {
    for (const other of others) retained.set(other.id, longest);
  }
}

// A third competing timer must not turn a pair into an order-dependent
// choice. Adjacent runs that do not overlap form separate groups.
function matchOverlappingRuns(day: Activity[], retained: Map<string, Activity>) {
  // Count a segment and its ordinary Strava exports as one run. Preserve
  // their own match in case the summary goes away or the owner undoes it.
  const runs = day
    .filter((a) => a.appleHealth?.workoutType === 'running' && !retained.has(a.id))
    .sort((a, b) => startSeconds(a) - startSeconds(b));
  let group: Activity[] = [];
  let end = -Infinity;
  for (const run of runs) {
    const start = startSeconds(run);
    if (start >= end) {
      matchByDistance(group, retained);
      group = [];
    }
    group.push(run);
    end = Math.max(end, start + (run.elapsedSeconds ?? run.durationSeconds ?? 0));
  }
  matchByDistance(group, retained);
}

function recordingsByDay(activities: Activity[]) {
  const byDay = new Map<string, Activity[]>();
  for (const activity of activities) {
    if (activity.provider !== 'apple-health') continue;
    const day = byDay.get(activity.localDate) ?? [];
    day.push(activity);
    byDay.set(activity.localDate, day);
  }
  return byDay;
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

/** Prefer a matching recorder. Only use distance for otherwise unmatched runs. */
export function originalsForStravaCopies(activities: Activity[]) {
  const retained = new Map<string, Activity>();
  for (const day of recordingsByDay(activities).values()) {
    matchOriginals(day, retained);
    matchOverlappingRuns(day, retained);
  }
  return retained;
}
