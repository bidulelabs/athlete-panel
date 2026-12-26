import type { ComparisonRow } from '@athlete-panel/contracts';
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
