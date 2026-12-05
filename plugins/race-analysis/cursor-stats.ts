import type { CourseSection, TrackAnalysis } from '@athlete-panel/contracts';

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
