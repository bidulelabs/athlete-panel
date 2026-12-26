import { gradeThresholds } from '@athlete-panel/contracts';
import type { ComparisonRow, IntervalStats } from '@athlete-panel/contracts';
const rounded = (n: number) => Number(n.toFixed(3));
export function change(
  metric: string,
  source: string,
  unit: ComparisonRow['unit'],
  basis: string,
  baseline: number | null,
  value: number | null,
  reason: string | null = null,
  lowerIsBetter = unit === 's' || unit === 's/km',
): ComparisonRow {
  const delta = baseline === null || value === null || reason ? null : rounded(value - baseline);
  return {
    metric,
    source,
    unit,
    basis,
    baseline,
    value,
    lowerIsBetter,
    delta,
    percent: delta === null || !baseline ? null : rounded((100 * delta) / baseline),
    exclusion: reason ?? (delta === null ? 'Missing measurement' : null),
  };
}

export function movingPace(s: IntervalStats | undefined) {
  return s?.movingSeconds && s.distanceMeters ? (1000 * s.movingSeconds) / s.distanceMeters : null;
}
export function timing(a?: IntervalStats, b?: IntervalStats, reason: string | null = null) {
  const rows = [
    change(
      'elapsed',
      'Elapsed',
      's',
      'including stops',
      a?.elapsedSeconds ?? null,
      b?.elapsedSeconds ?? null,
      reason,
    ),
    change(
      'moving',
      'Moving time',
      's',
      'excluding stops',
      a?.movingSeconds ?? null,
      b?.movingSeconds ?? null,
      reason,
    ),
    change(
      'stops',
      'Stopped',
      's',
      'timer or detected',
      a?.stoppedSeconds ?? null,
      b?.stoppedSeconds ?? null,
      reason,
    ),
    change(
      'pace',
      'Moving pace',
      's/km',
      'moving time / measured distance',
      movingPace(a),
      movingPace(b),
      reason,
    ),
    change(
      'distance',
      'Measured distance',
      'm',
      'continuous edges',
      a?.distanceMeters ?? null,
      b?.distanceMeters ?? null,
    ),
    change(
      'ascent',
      'Measured ascent',
      'm',
      'covered elevation',
      a?.ascentMeters ?? null,
      b?.ascentMeters ?? null,
    ),
    change(
      'descent',
      'Measured descent',
      'm',
      'covered elevation',
      a?.descentMeters ?? null,
      b?.descentMeters ?? null,
    ),
  ];
  if (a?.sensors && b?.sensors) {
    rows.push(
      change(
        'heartRate',
        'Heart rate',
        'bpm',
        'time weighted',
        a.sensors.heartRateBpm.mean,
        b.sensors.heartRateBpm.mean,
        reason,
      ),
      change(
        'cadence',
        'Cadence',
        'cycles/min',
        'time weighted',
        a.sensors.cadenceCyclesPerMinute.mean,
        b.sensors.cadenceCyclesPerMinute.mean,
        reason,
      ),
    );
  }
  return rows;
}
export function gradeBand(grade: number | null) {
  if (grade === null) return null;
  const i = gradeThresholds.findIndex((threshold) => grade < threshold);
  return i < 0 ? gradeThresholds.length : i;
}
