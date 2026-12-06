import type { CourseEstimate, CourseSection, TrackAnalysis } from '@athlete-panel/contracts';
import { movingSecondsBetween, movingTimeRange } from './race-day';

export const climbAtPoint = (track: TrackAnalysis, point: TrackAnalysis['points'][number]) =>
  point.ascentSoFarMeters === null
    ? null
    : {
        climbedMeters: point.ascentSoFarMeters,
        descendedMeters: point.descentSoFarMeters!,
        toFinishMeters: track.ascentMeters! - point.ascentSoFarMeters,
      };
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
    climb:
      start.ascentSoFarMeters === null
        ? null
        : {
            climbedMeters: end.ascentSoFarMeters! - start.ascentSoFarMeters,
            descendedMeters: end.descentSoFarMeters! - start.descentSoFarMeters!,
          },
    averageSlopePercent:
      start.segment !== end.segment ||
      start.elevationMeters === null ||
      end.elevationMeters === null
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
