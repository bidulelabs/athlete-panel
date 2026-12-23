/**
 * How often a recording actually sampled, shared by every importer that lays one out on an even
 * grid. [ADR 062](../../docs/decisions/062-recorded-activity-streams.md)
 *
 * Reading the cadence off the recording matters more than it looks. A head unit that samples
 * every four seconds, laid out on a grid of one, leaves three slots in four empty — and an empty
 * slot counts as nought watts in the mean-maximal table, which would quietly report a quarter of
 * what the rider actually held. For the series beside the watts it is just as wrong the other
 * way: three quarters of the line would be drawn as a sensor dropout that never happened.
 */

/**
 * The gap the samples most often sit at, which is the recording's own cadence. The smallest gap
 * wins a tie, so one dropout in a second-by-second recording does not widen the whole series.
 */
export function commonGap(seconds: readonly number[]): number {
  const counts = new Map<number, number>();
  for (let index = 1; index < seconds.length; index++) {
    const gap = seconds[index]! - seconds[index - 1]!;
    if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 1;
  let seen = 0;
  for (const [gap, count] of [...counts].sort((a, b) => a[0] - b[0]))
    if (count > seen) {
      best = gap;
      seen = count;
    }
  return best;
}
