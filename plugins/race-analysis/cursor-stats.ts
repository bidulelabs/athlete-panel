import type { CourseEstimate, CourseSection, TrackAnalysis } from '@athlete-panel/contracts';
import { movingSecondsBetween, movingTimeRange } from './race-day';

function scaleToTotal(running: number[], total: number) {
  const last = running.at(-1)!;
  return last === 0 ? running : running.map((value) => (value / last) * total);
}
export function climbAtEachPoint(track: TrackAnalysis) {
  if (track.ascentMeters === null || track.descentMeters === null) return null;
  const climbed = [0],
    descended = [0];
  for (let index = 1; index < track.points.length; index++) {
    const before = track.points[index - 1]!,
      point = track.points[index]!;
    const change =
      point.segment === before.segment ? point.elevationMeters! - before.elevationMeters! : 0;
    climbed.push(climbed[index - 1]! + Math.max(0, change));
    descended.push(descended[index - 1]! + Math.max(0, -change));
  }
  return {
    climbed: scaleToTotal(climbed, track.ascentMeters),
    descended: scaleToTotal(descended, track.descentMeters),
  };
}
export const sectionAt = (sections: readonly CourseSection[], distanceMeters: number) =>
  sections.filter((section) => section.fromMeters <= distanceMeters).at(-1)!;

export type Stretch = { fromIndex: number; toIndex: number };
export const stretchBetween = (anchorIndex: number, otherIndex: number): Stretch | null =>
  anchorIndex === otherIndex
    ? null
    : {
        fromIndex: Math.min(anchorIndex, otherIndex),
        toIndex: Math.max(anchorIndex, otherIndex),
      };
export const stretchWithin = (stretch: Stretch | null, lastIndex: number) =>
  stretch !== null && stretch.toIndex <= lastIndex ? stretch : null;
export function extendStretch(stretch: Stretch | null, selected: number, target: number) {
  const anchor =
    stretch === null
      ? selected
      : selected === stretch.toIndex
        ? stretch.fromIndex
        : selected === stretch.fromIndex
          ? stretch.toIndex
          : selected;
  return stretchBetween(anchor, target);
}
export function stretchFigures(
  track: TrackAnalysis,
  climbAtPoints: ReturnType<typeof climbAtEachPoint>,
  estimate: CourseEstimate | null,
  stretch: Stretch,
) {
  const start = track.points[stretch.fromIndex]!,
    end = track.points[stretch.toIndex]!;
  const distanceMeters = end.distanceMeters - start.distanceMeters;
  return {
    fromMeters: start.distanceMeters,
    toMeters: end.distanceMeters,
    distanceMeters,
    climb: climbAtPoints && {
      climbedMeters:
        climbAtPoints.climbed[stretch.toIndex]! - climbAtPoints.climbed[stretch.fromIndex]!,
      descendedMeters:
        climbAtPoints.descended[stretch.toIndex]! - climbAtPoints.descended[stretch.fromIndex]!,
    },
    averageSlopePercent:
      start.elevationMeters === null || end.elevationMeters === null
        ? null
        : ((end.elevationMeters - start.elevationMeters) / distanceMeters) * 100,
    moving:
      estimate &&
      movingTimeRange(
        estimate,
        movingSecondsBetween(estimate, track.sections, start.distanceMeters, end.distanceMeters)!,
      ),
  };
}
