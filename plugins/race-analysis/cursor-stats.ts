import type { CourseEstimate, CourseSection, TrackAnalysis } from '@athlete-panel/contracts';
import { movingSecondsBetween, movingTimeRange } from './race-day';

export function climbAtPoint(track: TrackAnalysis, point: TrackAnalysis['points'][number]) {
  const { ascentMeters, descentMeters } = track;
  if (
    ascentMeters === null ||
    descentMeters === null ||
    point.ascentSoFarMeters === null ||
    point.descentSoFarMeters === null
  )
    return null;
  const atFinish = point.distanceMeters === track.distanceMeters;
  const climbedMeters = atFinish ? ascentMeters : Math.min(ascentMeters, point.ascentSoFarMeters);
  return {
    climbedMeters,
    descendedMeters: atFinish ? descentMeters : Math.min(descentMeters, point.descentSoFarMeters),
    toFinishMeters: ascentMeters - climbedMeters,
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
  sections: readonly CourseSection[],
  estimate: CourseEstimate | null,
  stretch: Stretch,
) {
  const start = track.points[stretch.fromIndex]!,
    end = track.points[stretch.toIndex]!;
  const distanceMeters = end.distanceMeters - start.distanceMeters;
  const climbAtStart = climbAtPoint(track, start),
    climbAtEnd = climbAtPoint(track, end);
  return {
    fromMeters: start.distanceMeters,
    toMeters: end.distanceMeters,
    distanceMeters,
    climb: climbAtStart &&
      climbAtEnd && {
        climbedMeters: climbAtEnd.climbedMeters - climbAtStart.climbedMeters,
        descendedMeters: climbAtEnd.descendedMeters - climbAtStart.descendedMeters,
      },
    averageSlopePercent:
      distanceMeters <= 0 ||
      start.segment !== end.segment ||
      start.elevationMeters === null ||
      end.elevationMeters === null
        ? null
        : ((end.elevationMeters - start.elevationMeters) / distanceMeters) * 100,
    moving:
      estimate &&
      movingTimeRange(
        estimate,
        movingSecondsBetween(estimate, sections, start.distanceMeters, end.distanceMeters)!,
      ),
  };
}
