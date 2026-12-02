import type { AppleHeartRateZones } from '@athlete-panel/contracts';
import { loadProfile } from '../../instance/services';
import { readTransaction } from '../../packages/host/src/db';
import { importedActivitiesById } from '../activity-records/public/server';

type Reading = { timestampMs: number; bpm: number };

export function secondsInHeartRateZones(
  readings: readonly Reading[],
  upperBoundsBpm: readonly number[],
) {
  const byTimestamp = new Map<number, number | null>();
  for (const { timestampMs, bpm } of readings) {
    const previous = byTimestamp.get(timestampMs);
    byTimestamp.set(timestampMs, previous === undefined || previous === bpm ? bpm : null);
  }
  const timeline = [...byTimestamp].sort(([left], [right]) => left - right);
  const seconds = new Array<number>(upperBoundsBpm.length + 1).fill(0);
  for (const [index, [timestampMs, bpm]] of timeline.entries()) {
    const next = timeline[index + 1];
    // An uncertain reading breaks coverage in both directions.
    if (bpm === null || !next || next[1] === null) continue;
    const interval = (next[0] - timestampMs) / 1000;
    if (interval > 30) continue;
    const upperBound = upperBoundsBpm.findIndex((upper) => bpm <= upper);
    const zone = upperBound === -1 ? upperBoundsBpm.length : upperBound;
    seconds[zone] = (seconds[zone] ?? 0) + interval;
  }
  return seconds;
}

export function readHeartRateZones(activityId: string): Promise<AppleHeartRateZones> {
  return readTransaction<AppleHeartRateZones>(async (tx) => {
    const stored = (await importedActivitiesById(tx, 'apple-health', [activityId])).get(activityId);
    const sport = stored?.activity.sport;
    if (stored?.deleted || (sport !== 'running' && sport !== 'cycling'))
      return { status: 'unavailable' };
    const readings = await tx<{ elapsed_seconds: number; started_at: Date; bpm: number }[]>`
      select extract(epoch from w.ended_at-w.started_at)::double precision as elapsed_seconds,
        s.started_at, s.bpm
      from apple_health.workouts i
      join apple_health.workout_windows w on i.uuid=w.workout_uuid
      join apple_health.sources source on w.recording_source=source.name
      join apple_health.heart_rate_samples s using (workout_uuid)
      where i.activity_id=${activityId} and not i.deleted and not source.excluded
        and w.sport in ('running','cycling')`;
    const workout = readings[0];
    if (!workout) return { status: 'unavailable' };
    const profile = await loadProfile(tx);
    const upperBoundsBpm = profile?.heartRateZones[sport] ?? [];
    const secondsByZone = secondsInHeartRateZones(
      readings.map(({ started_at, bpm }) => ({ timestampMs: started_at.getTime(), bpm })),
      upperBoundsBpm,
    );
    if (!secondsByZone.some((seconds) => seconds > 0)) return { status: 'unavailable' };
    if (!upperBoundsBpm.length) return { status: 'needs-zones', sport };
    return {
      status: 'ready',
      sport,
      upperBoundsBpm,
      secondsByZone,
      elapsedSeconds: workout.elapsed_seconds,
    };
  });
}
