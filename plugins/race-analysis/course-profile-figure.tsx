import { slopeBands } from './presentation';
import type { CourseProfile } from './course-profile';

export function CourseProfileFigure({ profile }: { profile: CourseProfile }) {
  return (
    <figure className="race-card-profile" role="img" aria-label={profile.description}>
      <p className="race-card-profile-title">{profile.summary}</p>
      <div className="race-card-profile-frame" aria-hidden="true">
        <div className="race-card-lane">
          {profile.pins.map((pin) => (
            <span
              key={pin.label}
              className={pin.filled ? 'race-card-pin solid' : 'race-card-pin'}
              style={{ left: `${pin.leftPercent}%` }}
            >
              {pin.label}
            </span>
          ))}
        </div>
        <div className="race-card-yaxis">
          {profile.elevationTicks.map((tick) => (
            <span key={tick.label} style={{ top: `${tick.topPercent}%` }}>
              {tick.label}
            </span>
          ))}
        </div>
        <div className="race-card-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            {profile.elevationTicks.map((tick) => (
              <line
                key={tick.label}
                className="grid"
                x1="0"
                x2="100"
                y1={tick.topPercent}
                y2={tick.topPercent}
              />
            ))}
            <path className="area" d={profile.areaPath} />
            <path className="line" d={profile.linePath} />
          </svg>
          {profile.pins.map((pin) => (
            <span key={pin.label}>
              <i className="race-card-vline" style={{ left: `${pin.leftPercent}%` }} />
              {pin.topPercent !== null && (
                <i
                  className="race-card-dot"
                  style={{ left: `${pin.leftPercent}%`, top: `${pin.topPercent}%` }}
                />
              )}
            </span>
          ))}
        </div>
        <svg className="race-card-band" viewBox="0 0 100 10" preserveAspectRatio="none">
          {profile.slopeBands.map((run) => (
            <rect
              key={run.leftPercent}
              className={`slope-${run.band}`}
              x={run.leftPercent}
              width={run.widthPercent}
              y="0"
              height="10"
            />
          ))}
        </svg>
        <div className="race-card-xaxis">
          {profile.distanceTicks.map((tick) => (
            <span key={tick.label} style={{ left: `${tick.leftPercent}%` }}>
              {tick.label}
            </span>
          ))}
        </div>
        <div className="race-card-legend">
          <span>{slopeBands[0]!.name}</span>
          {slopeBands.map((band) => (
            <i key={band.key} className={`slope-${band.key}`} />
          ))}
          <span>{slopeBands.at(-1)!.name}</span>
        </div>
      </div>
    </figure>
  );
}
