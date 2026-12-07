import { distance, elevation } from '@athlete-panel/ui';
import type { RacePoint } from '@athlete-panel/contracts';
import { elevationLabel, slopeBandKey, slopeBands, slopeColor } from './presentation';

type CourseCursorProps = {
  point: RacePoint;
  distanceToFinishMeters: number;
  climb: { climbedMeters: number; descendedMeters: number; toFinishMeters: number } | null;
  units: string;
};
export function CourseCursor({ point, distanceToFinishMeters, climb, units }: CourseCursorProps) {
  const band = slopeBands.find((candidate) => candidate.key === slopeBandKey(point.slopePercent));
  return (
    <div className="race-cursor" role="group" aria-labelledby="race-cursor-title">
      <div className="race-cursor-heading">
        <h3 id="race-cursor-title">At the cursor</h3>
        {band && (
          <span className="race-cursor-band">
            <i style={{ background: slopeColor(point.slopePercent) }} />
            {band.name}
          </span>
        )}
      </div>
      <dl className="race-cursor-facts">
        <div>
          <dt>Distance</dt>
          <dd>{distance(point.distanceMeters, units)}</dd>
        </div>
        <div>
          <dt>Altitude</dt>
          <dd>{elevationLabel(point.elevationMeters, units)}</dd>
        </div>
        <div>
          <dt>Slope</dt>
          <dd>
            {point.slopePercent === null
              ? 'Unknown'
              : `${point.slopePercent > 0 ? '+' : ''}${point.slopePercent.toFixed(1)}%`}
          </dd>
        </div>
        {climb && (
          <>
            <div>
              <dt>Climbed so far</dt>
              <dd>+{elevation(climb.climbedMeters, units)}</dd>
            </div>
            <div>
              <dt>Descended so far</dt>
              <dd>−{elevation(climb.descendedMeters, units)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>To finish</dt>
          <dd>
            {distance(distanceToFinishMeters, units)}
            {climb && <small> +{elevation(climb.toFinishMeters, units)}</small>}
          </dd>
        </div>
      </dl>
    </div>
  );
}
