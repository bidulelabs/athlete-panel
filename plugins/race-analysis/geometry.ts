import type { CourseSection, RacePoint, TrackAnalysis } from '@athlete-panel/contracts';
import { assert } from '../../packages/host/src/errors';
import { groundDistance, smoothTrackElevation } from '../activity-records/public/shared';
import type { ParsedTrack, SourcePoint } from './parse';
import { fixedSectionLimits, terrainSectionLimits } from './terrain-sections';

export { groundDistance };

const slowestMovingMetersPerSecond = 0.3;
const slowestClimbingMetersPerSecond = 0.05;
const shortestWindowSeconds = 60;
const shortestChordSeconds = 30;
export function movingSeconds(points: readonly SourcePoint[]): number | null {
  if (points.some((p, i) => p.time === null || (i > 0 && p.time < points[i - 1]!.time!)))
    return null;
  const secondsBetween = (from: number, to: number) =>
    (points[to]!.time! - points[from]!.time!) / 1000;
  let seconds = 0;
  let windowStart = 0;
  const closeWindowAt = (end: number) => {
    let pathMeters = 0,
      chordStart = windowStart;
    for (let i = windowStart + 1; i <= end; i++) {
      if (i < end && secondsBetween(chordStart, i) < shortestChordSeconds) continue;
      const a = points[chordStart]!,
        b = points[i]!;
      pathMeters += groundDistance(a, b);
      chordStart = i;
    }
    const first = points[windowStart]!.elevation,
      last = points[end]!.elevation;
    const climbMeters = first !== null && last !== null ? Math.abs(last - first) : 0;
    const duration = secondsBetween(windowStart, end);
    if (
      duration > 0 &&
      (pathMeters / duration >= slowestMovingMetersPerSecond ||
        climbMeters / duration >= slowestClimbingMetersPerSecond)
    )
      seconds += duration;
    windowStart = end;
  };
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.segment !== points[i - 1]!.segment) {
      if (i - 1 > windowStart) closeWindowAt(i - 1);
      windowStart = i;
      continue;
    }
    if (secondsBetween(i - 1, i) >= shortestWindowSeconds && i - 1 > windowStart)
      closeWindowAt(i - 1);
    if (secondsBetween(windowStart, i) >= shortestWindowSeconds) closeWindowAt(i);
  }
  if (points.length - 1 > windowStart) closeWindowAt(points.length - 1);
  return seconds > 0 ? seconds : null;
}

function sections(points: RacePoint[], limits: number[], complete: boolean): CourseSection[] {
  const output = limits.slice(1).map((toMeters, index) => ({
    index,
    fromMeters: limits[index]!,
    toMeters,
    ascentMeters: complete ? 0 : null,
    descentMeters: complete ? 0 : null,
  }));
  if (!complete) return output;
  let first = 0;
  points.forEach((p, i) => {
    const a = points[i - 1];
    if (!a || a.segment !== p.segment || p.distanceMeters <= a.distanceMeters) return;
    const delta = p.elevationMeters! - a.elevationMeters!;
    while (first < output.length - 1 && output[first]!.toMeters <= a.distanceMeters) first++;
    for (let s = first; s < output.length && output[s]!.fromMeters < p.distanceMeters; s++) {
      const section = output[s]!;
      const overlap = Math.max(
        0,
        Math.min(section.toMeters, p.distanceMeters) -
          Math.max(section.fromMeters, a.distanceMeters),
      );
      const share = overlap / (p.distanceMeters - a.distanceMeters);
      section.ascentMeters! += Math.max(0, delta) * share;
      section.descentMeters! += Math.max(0, -delta) * share;
    }
  });
  return output;
}
function climbSoFar(points: RacePoint[]) {
  const ascent = [0],
    descent = [0];
  for (let index = 1; index < points.length; index++) {
    const before = points[index - 1]!,
      point = points[index]!;
    const change =
      before.segment === point.segment && point.distanceMeters > before.distanceMeters
        ? point.elevationMeters! - before.elevationMeters!
        : 0;
    ascent.push(ascent[index - 1]! + Math.max(0, change));
    descent.push(descent[index - 1]! + Math.max(0, -change));
  }
  return { ascent, descent };
}
export function analyzeTrack(track: ParsedTrack): TrackAnalysis {
  let distance = 0,
    rawAscent = 0,
    hasGaps = false;
  const points: RacePoint[] = [];
  track.points.forEach((p, i) => {
    const a = track.points[i - 1];
    if (a) {
      const step = groundDistance(a, p);
      if (a.segment !== p.segment) {
        if (step > 1) hasGaps = true;
      } else {
        distance += step;
        if (step > 5000) hasGaps = true;
        if (p.elevation !== null && a.elevation !== null)
          rawAscent += Math.max(0, p.elevation - a.elevation);
      }
    }
    points.push({
      latitude: p.latitude,
      longitude: p.longitude,
      elevationMeters: p.elevation,
      distanceMeters: distance,
      slopePercent: null,
      segment: p.segment,
    });
  });
  assert(
    distance >= 100,
    'short_track',
    'The track is shorter than 100 m. Choose the complete course or effort.',
  );
  assert(
    distance <= 1000000,
    'long_track',
    'Tracks longer than 1,000 km are not supported. Check for GPS jumps.',
  );
  const coverage = track.points.filter((p) => p.elevation !== null).length / track.points.length;
  const sampled = smoothTrackElevation(points);
  sampled.forEach((p, i) => {
    const a = sampled[Math.max(0, i - 1)],
      b = sampled[Math.min(sampled.length - 1, i + 1)];
    if (
      a &&
      b &&
      a.segment === b.segment &&
      a.elevationMeters !== null &&
      b.elevationMeters !== null &&
      p.elevationMeters !== null &&
      b.distanceMeters > a.distanceMeters
    )
      p.slopePercent =
        (100 * (b.elevationMeters - a.elevationMeters)) / (b.distanceMeters - a.distanceMeters);
  });
  const followsTerrain = coverage === 1 && !hasGaps;
  const sectionValues = sections(
    sampled,
    followsTerrain ? terrainSectionLimits(sampled) : fixedSectionLimits(distance),
    coverage === 1,
  );
  const ascentMeters =
    coverage === 1 ? sectionValues.reduce((sum, s) => sum + s.ascentMeters!, 0) : null;
  const descentMeters =
    coverage === 1 ? sectionValues.reduce((sum, s) => sum + s.descentMeters!, 0) : null;
  const sampledClimb = coverage === 1 ? climbSoFar(sampled) : null;
  const stride = Math.max(1, Math.ceil(sampled.length / 1700));
  const display = sampled.flatMap((p, i) =>
    i % stride === 0 ||
    i === sampled.length - 1 ||
    sampled[i - 1]?.segment !== p.segment ||
    sampled[i + 1]?.segment !== p.segment
      ? [
          {
            ...p,
            ascentSoFarMeters: sampledClimb && Math.min(ascentMeters!, sampledClimb.ascent[i]!),
            descentSoFarMeters: sampledClimb && Math.min(descentMeters!, sampledClimb.descent[i]!),
          },
        ]
      : [],
  );
  if (sampledClimb) {
    display.at(-1)!.ascentSoFarMeters = ascentMeters;
    display.at(-1)!.descentSoFarMeters = descentMeters;
  }
  const warnings: string[] = [];
  if (coverage < 1)
    warnings.push(
      coverage === 0
        ? 'This file has no elevation. The route is available, but climbing, slope and a personal estimate need elevation data.'
        : 'Some elevation points are missing. Climbing and the finish estimate are unavailable; missing height is not treated as flat terrain.',
    );
  if (hasGaps)
    warnings.push(
      'This track contains disconnected segments or a GPS jump over 5 km. The distance may be incomplete; use a continuous export before relying on an estimate.',
    );
  return {
    distanceMeters: distance,
    ascentMeters,
    descentMeters,
    rawAscentMeters: coverage === 1 ? rawAscent : null,
    elevationCoverage: coverage,
    elapsedSeconds: track.elapsedSeconds,
    movingSeconds: movingSeconds(track.points),
    pointCount: track.points.length,
    hasGaps,
    warnings,
    points: display,
    sectionLayout: followsTerrain ? 'terrain' : 'fixed',
    sections: sectionValues,
  };
}
