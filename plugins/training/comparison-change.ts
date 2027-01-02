import type { ComparisonRow, Workout } from '@athlete-panel/contracts';
const rounded = (n: number) => Number(n.toFixed(3));
export function comparisonChange(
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

/** Missing comparisons have no direction. Equal values are never improvements. */
export function comparisonImproved(change: ComparisonRow | null) {
  if (change?.delta == null) return null;
  return change.lowerIsBetter ? change.delta < 0 : change.delta > 0;
}

type Volume = Pick<Workout, 'durationSeconds' | 'distanceMeters'>;

/** Signed differences from the prescription, with durations compared at display precision. */
export function workoutDifference(plan: Volume, recorded: Volume) {
  const seconds = comparisonChange(
    'Duration',
    'Recording',
    's',
    'Plan',
    plan.durationSeconds,
    recorded.durationSeconds,
  ).delta;
  const meters = comparisonChange(
    'Distance',
    'Recording',
    'm',
    'Plan',
    plan.distanceMeters,
    recorded.distanceMeters,
  ).delta;
  return {
    seconds: seconds == null ? null : Math.sign(seconds) * Math.round(Math.abs(seconds)) || 0,
    meters,
  };
}
