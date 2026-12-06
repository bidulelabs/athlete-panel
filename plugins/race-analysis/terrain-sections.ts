import type { RacePoint } from '@athlete-panel/contracts';

export type TerrainKind = 'climb' | 'descent' | 'flat';
type Stretch = { from: number; to: number };

export const maxSectionCount = 200;
const breakpointToleranceMeters = 15;
const mostBreakpoints = 1000;
const sameKindMergeToleranceMeters = 40;
const sameKindMergeToleranceShare = 0.12;
const shortestSectionMeters = 1000;
const shortestFlatSectionMeters = 2000;
const smallestRiseMeters = 100;
const flatSlopePercent = 3;

export function terrainKind(riseMeters: number, lengthMeters: number): TerrainKind {
  const slopePercent = (100 * riseMeters) / lengthMeters;
  return slopePercent > flatSlopePercent
    ? 'climb'
    : slopePercent < -flatSlopePercent
      ? 'descent'
      : 'flat';
}
export function fixedSectionLimits(distanceMeters: number, sectionMeters = 5000) {
  const count = Math.max(1, Math.ceil(distanceMeters / sectionMeters));
  return Array.from({ length: count + 1 }, (_, i) => Math.min(distanceMeters, i * sectionMeters));
}
function widestGap(points: readonly RacePoint[], from: number, to: number) {
  const start = points[from]!,
    end = points[to]!;
  let index = from,
    gap = 0;
  for (let i = from + 1; i < to; i++) {
    const p = points[i]!;
    const onChord =
      start.elevationMeters! +
      ((end.elevationMeters! - start.elevationMeters!) *
        (p.distanceMeters - start.distanceMeters)) /
        (end.distanceMeters - start.distanceMeters);
    const distance = Math.abs(p.elevationMeters! - onChord);
    if (distance > gap) {
      gap = distance;
      index = i;
    }
  }
  return { index, gap };
}
function breakpointIndexes(
  points: readonly RacePoint[],
  toleranceMeters = breakpointToleranceMeters,
): number[] {
  const kept = new Set([0, points.length - 1]);
  const pending: [number, number][] = [[0, points.length - 1]];
  while (pending.length) {
    const [from, to] = pending.pop()!;
    const widest = widestGap(points, from, to);
    if (widest.gap <= toleranceMeters) continue;
    kept.add(widest.index);
    pending.push([from, widest.index], [widest.index, to]);
  }
  return kept.size > mostBreakpoints
    ? breakpointIndexes(points, toleranceMeters * 2)
    : [...kept].sort((a, b) => a - b);
}
export function terrainSectionLimits(
  points: readonly RacePoint[],
  shortestMeters = shortestSectionMeters,
): number[] {
  const cuts = breakpointIndexes(points);
  const stretches: Stretch[] = cuts.slice(1).map((to, i) => ({ from: cuts[i]!, to }));
  const lengthOf = (s: Stretch) => points[s.to]!.distanceMeters - points[s.from]!.distanceMeters;
  const riseOf = (s: Stretch) => points[s.to]!.elevationMeters! - points[s.from]!.elevationMeters!;
  const kindOf = (s: Stretch) => terrainKind(riseOf(s), lengthOf(s));
  const isTooSmall = (s: Stretch) =>
    lengthOf(s) < shortestMeters ||
    (kindOf(s) === 'flat'
      ? lengthOf(s) < shortestFlatSectionMeters
      : Math.abs(riseOf(s)) < smallestRiseMeters);
  const joinWithNext = (i: number): Stretch => ({
    from: stretches[i]!.from,
    to: stretches[i + 1]!.to,
  });
  const joinCost = (i: number) => widestGap(points, stretches[i]!.from, stretches[i + 1]!.to).gap;
  const joinCosts = stretches.slice(1).map((_, i) => joinCost(i));
  const joinPair = (i: number) => {
    stretches.splice(i, 2, joinWithNext(i));
    joinCosts.splice(i, 1);
    if (i > 0) joinCosts[i - 1] = joinCost(i - 1);
    if (i < joinCosts.length) joinCosts[i] = joinCost(i);
  };
  while (stretches.length > 1) {
    let sameKindPair = -1,
      sameKindCost = Infinity;
    for (let i = 0; i + 1 < stretches.length; i++) {
      if (kindOf(stretches[i]!) !== kindOf(stretches[i + 1]!)) continue;
      const cost = joinCosts[i]!;
      const allowed = Math.max(
        sameKindMergeToleranceMeters,
        sameKindMergeToleranceShare * Math.abs(riseOf(joinWithNext(i))),
      );
      if (cost <= allowed && cost < sameKindCost) {
        sameKindPair = i;
        sameKindCost = cost;
      }
    }
    if (sameKindPair >= 0) {
      joinPair(sameKindPair);
      continue;
    }
    let smallest = -1;
    stretches.forEach((s, i) => {
      if (isTooSmall(s) && (smallest < 0 || lengthOf(s) < lengthOf(stretches[smallest]!)))
        smallest = i;
    });
    if (smallest < 0) break;
    const costWithPrevious = smallest > 0 ? joinCosts[smallest - 1]! : Infinity;
    const costWithNext = smallest + 1 < stretches.length ? joinCosts[smallest]! : Infinity;
    const pair = costWithPrevious <= costWithNext ? smallest - 1 : smallest;
    joinPair(pair);
  }
  const limits = [0, ...stretches.map((s) => points[s.to]!.distanceMeters)];
  return limits.length - 1 > maxSectionCount
    ? terrainSectionLimits(points, shortestMeters * 2)
    : limits;
}
