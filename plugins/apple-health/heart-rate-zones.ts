import type { AppleHeartRateZones } from '@athlete-panel/contracts';
import { loadProfile } from '../../instance/services';
import { readTransaction, type Transaction } from '../../packages/host/src/db';
import { importedActivitiesById } from '../activity-records/public/server';
import { heartRateIntervals, meanHeartReadings } from '../activity-records/public/shared';

type Reading = { timestampMs: number; bpm: number };

export function secondsInHeartRateZones(
  readings: readonly Reading[],
  upperBoundsBpm: readonly number[],
  perSecond = false,
) {
  const origin = readings[0]?.timestampMs ?? 0;
  const seconds = new Array<number>(upperBoundsBpm.length + 1).fill(0);
  const values = readings.map((r) => ({
    elapsedSeconds: (r.timestampMs - origin) / 1000,
    bpm: r.bpm,
  }));
  for (const { from, to, bpm } of heartRateIntervals(
    perSecond ? meanHeartReadings(values) : values,
  )) {
    const interval = to - from;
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
    const readings = await matchedWorkoutReadings(tx, activityId, true);
    const workout = readings[0];
    if (!workout) return { status: 'unavailable' };
    const profile = await loadProfile(tx);
    const upperBoundsBpm = profile?.heartRateZones[sport] ?? [];
    const secondsByZone = secondsInHeartRateZones(
      readings.map(({ started_at, bpm }) => ({ timestampMs: started_at.getTime(), bpm })),
      upperBoundsBpm,
      workout.mean_per_second,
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

export function matchedWorkoutReadings(tx: Transaction, activityId: string, zonesOnly = false) {
  return tx<{ elapsed_seconds: number; mean_per_second: boolean; started_at: Date; bpm: number }[]>`
      select extract(epoch from w.ended_at-w.started_at)::double precision as elapsed_seconds,
        w.mean_per_second, s.started_at, s.bpm
      from apple_health.workouts i
      join apple_health.workout_windows w on i.uuid=w.workout_uuid
      join apple_health.sources source on w.recording_source=source.name
      join apple_health.heart_rate_samples s using (workout_uuid)
      left join apple_health.sources writer on writer.name=s.recording_source
      where writer.excluded is not true and
        (writer.excluded is false or w.reviewed_writer=s.recording_source)
        and (w.reviewed_writer is null or w.reviewed_writer=s.recording_source)
        and i.activity_id=${activityId} and not i.deleted and not source.excluded
        ${zonesOnly ? tx`and w.sport in ('running','cycling')` : tx``}
        and s.started_at >= w.started_at and s.started_at < w.ended_at and s.ended_at <= w.ended_at
        order by s.started_at,s.bpm`;
}
