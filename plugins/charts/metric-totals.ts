import type { MetricTotal } from '../training/public/shared';

export function addMetricTotals(a: MetricTotal, b: MetricTotal): MetricTotal {
  const knownCount = a.knownCount + b.knownCount;
  const missingCount = a.missingCount + b.missingCount;
  return {
    value: knownCount ? (a.value ?? 0) + (b.value ?? 0) : missingCount ? null : 0,
    knownCount,
    missingCount,
  };
}
