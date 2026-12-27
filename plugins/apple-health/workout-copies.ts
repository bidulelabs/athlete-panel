import type { Activity } from '@athlete-panel/contracts';

export function isStravaSource(name: string) {
  return name.trim().toLowerCase() === 'strava';
}

// HealthKit gives each writer a separate UUID. A named source other than
// Strava can supply the original, but an absent source cannot establish it.
export function copySource(activity: Activity) {
  const name = activity.appleHealth?.recordingSource.trim();
  if (activity.provider !== 'apple-health' || !name || /^unknown( source)?$/i.test(name)) return;
  return isStravaSource(name) ? 'strava' : 'original';
}

export const startToleranceSeconds = 30;

function sameWorkoutType(a: Activity, b: Activity) {
  return (
    a.appleHealth?.workoutType === b.appleHealth?.workoutType &&
    a.sportResolution === 'resolved' &&
    b.sportResolution === 'resolved' &&
    a.sport === b.sport
  );
}

// Apple Health stores the indoor flag separately from the running workout type.
// Only overlook that flag for unedited runs with nearly identical measurements.
function sameRunAcrossIndoorFlags(a: Activity, b: Activity) {
  if (a.sport !== 'running' || a.appleHealth?.workoutType !== 'running') return false;
  if (a.importedSport || b.importedSport) return false;
  const subgroups = [a.sportSubgroup, b.sportSubgroup];
  return (
    subgroups.includes(null) &&
    subgroups.includes('indoor_running') &&
    Math.abs(Date.parse(a.startedAt) - Date.parse(b.startedAt)) <= 5000 &&
    a.elapsedSeconds != null &&
    b.elapsedSeconds != null &&
    Math.abs(a.elapsedSeconds - b.elapsedSeconds) <= 2
  );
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

function sameSession(a: Activity, b: Activity) {
  if (!sameWorkoutType(a, b)) return false;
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

// Both candidates already match the same original. Similarity with that original
// alone cannot establish that two different Strava IDs are repeats.
function repeatedStravaCopy(a: Activity, b: Activity) {
  return (
    a.sportSubgroup === b.sportSubgroup &&
    a.startedAt === b.startedAt &&
    a.durationSeconds === b.durationSeconds &&
    a.elapsedSeconds != null &&
    a.elapsedSeconds === b.elapsedSeconds &&
    a.distanceMeters != null &&
    a.distanceMeters > 0 &&
    a.distanceMeters === b.distanceMeters
  );
}

function originalsByDay(activities: Activity[]) {
  const byDay = new Map<string, Activity[]>();
  for (const activity of activities) {
    if (copySource(activity) !== 'original') continue;
    const day = byDay.get(activity.localDate) ?? [];
    day.push(activity);
    byDay.set(activity.localDate, day);
  }
  return byDay;
}

/** Each copy needs one original. Each original needs one distinct Strava recording. */
export function originalsForStravaCopies(activities: Activity[]) {
  const candidates = new Map<string, Activity | null>();
  const copies = new Map<string, Activity | null>();
  const byDay = originalsByDay(activities);
  for (const copy of activities) {
    if (copySource(copy) !== 'strava') continue;
    for (const original of byDay.get(copy.localDate) ?? []) {
      if (!sameSession(original, copy)) continue;
      candidates.set(copy.id, candidates.has(copy.id) ? null : original);
      const first = copies.get(original.id);
      if (first === undefined) copies.set(original.id, copy);
      else if (first && !repeatedStravaCopy(first, copy)) copies.set(original.id, null);
    }
  }
  const originals = new Map<string, Activity>();
  for (const [id, original] of candidates) {
    if (original && copies.get(original.id)) originals.set(id, original);
  }
  return originals;
}
