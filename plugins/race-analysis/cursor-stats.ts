import type { CourseSection, TrackAnalysis } from '@athlete-panel/contracts';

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
