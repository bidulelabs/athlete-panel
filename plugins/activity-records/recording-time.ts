import { maxPowerWatts, type Activity } from '@athlete-panel/contracts';

/** Inputs must be independent source fields, before any duration fallback. */
export function recordingTime(
  elapsedSeconds: number | null,
  timerSeconds: number | null,
  averagePowerWatts?: number | null,
): Pick<Activity, 'elapsedSeconds' | 'averagePowerBasis'> {
  if (
    elapsedSeconds === null ||
    elapsedSeconds <= 0 ||
    (timerSeconds !== null && timerSeconds > elapsedSeconds)
  )
    return {};
  return {
    elapsedSeconds,
    ...(timerSeconds === elapsedSeconds &&
      averagePowerWatts != null &&
      averagePowerWatts >= 0 &&
      averagePowerWatts <= maxPowerWatts && { averagePowerBasis: 'elapsed' }),
  };
}
