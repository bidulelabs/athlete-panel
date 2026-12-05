import { Button, distance, elevation } from '@athlete-panel/ui';
import { finishTime } from './presentation';
import type { stretchFigures } from './cursor-stats';

export function CourseStretch({
  figures,
  units,
  onClear,
}: {
  figures: ReturnType<typeof stretchFigures>;
  units: string;
  onClear: () => void;
}) {
  const { climb, averageSlopePercent, moving } = figures;
  return (
    <div className="race-cursor race-stretch" role="group" aria-labelledby="race-stretch-title">
      <div className="race-cursor-heading">
        <h3 id="race-stretch-title">
          Stretch from {distance(figures.fromMeters, units)} to {distance(figures.toMeters, units)}
        </h3>
        <Button variant="outline" onClick={onClear}>
          Clear stretch
        </Button>
      </div>
      <dl className="race-cursor-facts">
        <div>
          <dt>Distance</dt>
          <dd>{distance(figures.distanceMeters, units)}</dd>
        </div>
        {climb && (
          <>
            <div>
              <dt>Climb</dt>
              <dd>+{elevation(climb.climbedMeters, units)}</dd>
            </div>
            <div>
              <dt>Descent</dt>
              <dd>−{elevation(climb.descendedMeters, units)}</dd>
            </div>
          </>
        )}
        {averageSlopePercent !== null && (
          <div>
            <dt>Average slope</dt>
            <dd>
              {averageSlopePercent > 0 ? '+' : ''}
              {averageSlopePercent.toFixed(1)}%
            </dd>
          </div>
        )}
        {moving && (
          <div>
            <dt>Moving time</dt>
            <dd>
              {finishTime(moving.seconds)}
              <small>
                {' '}
                {finishTime(moving.lowSeconds)} to {finishTime(moving.highSeconds)}
              </small>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
