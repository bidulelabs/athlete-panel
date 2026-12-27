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

function sameSport(a: Activity, b: Activity) {
  return (
    a.appleHealth?.workoutType === b.appleHealth?.workoutType &&
    a.sportResolution === 'resolved' &&
    b.sportResolution === 'resolved' &&
    a.sport === b.sport &&
    a.sportSubgroup === b.sportSubgroup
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
  if (!sameSport(a, b)) return false;
  const timing = compareTiming(a, b);
  if (!timing) return false;
  if (a.distanceMeters === null || b.distanceMeters === null) return timing === 'precise';
  const distance = Math.min(a.distanceMeters, b.distanceMeters);
  if (distance === 0) return a.distanceMeters === b.distanceMeters && timing === 'precise';
  const tolerance = timing === 'paused' ? 0.01 : 0.02;
  return Math.abs(a.distanceMeters - b.distanceMeters) <= distance * tolerance;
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

/** A second candidate on either side invalidates the pair, irrespective of arrival order. */
export function originalsForStravaCopies(activities: Activity[]) {
  const matches = new Map<string, Activity | null>();
  const byDay = originalsByDay(activities);
  for (const copy of activities) {
    if (copySource(copy) !== 'strava') continue;
    for (const original of byDay.get(copy.localDate) ?? []) {
      if (!sameSession(original, copy)) continue;
      matches.set(copy.id, matches.has(copy.id) ? null : original);
      matches.set(original.id, matches.has(original.id) ? null : copy);
    }
  }
  const originals = new Map<string, Activity>();
  for (const [id, original] of matches) {
    if (original && copySource(original) === 'original' && matches.get(original.id)?.id === id)
      originals.set(id, original);
  }
  return originals;
}
