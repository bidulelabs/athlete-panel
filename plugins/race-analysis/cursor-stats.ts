import type { CourseSection, TrackAnalysis } from '@athlete-panel/contracts';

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
