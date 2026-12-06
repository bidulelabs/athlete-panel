import type { TrackAnalysis } from '@athlete-panel/contracts';

export const climbAtPoint = (track: TrackAnalysis, point: TrackAnalysis['points'][number]) =>
  point.ascentSoFarMeters === null
    ? null
    : {
        climbedMeters: point.ascentSoFarMeters,
        descendedMeters: point.descentSoFarMeters!,
        toFinishMeters: track.ascentMeters! - point.ascentSoFarMeters,
      };
