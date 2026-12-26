'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@athlete-panel/ui';
import type { ActivityTrack, TrackLap } from '@athlete-panel/contracts';
import {
  climbGradePercent,
  lapGradePercent,
  lapTerrain,
  spanLabel,
  type LapTerrain,
} from './track-presentation';

/** A lap's shape in one glyph: rising ground, level ground, falling ground. */
const terrainPaths: Record<LapTerrain, string> = {
  climb: 'M1 13 L17 3 L17 13 Z',
  flat: 'M1 8 L17 8',
  descent: 'M1 3 L1 13 L17 13 Z',
};
const terrainNames: Record<LapTerrain, string> = {
  climb: 'Climb',
  flat: 'Flat',
  descent: 'Descent',
};

function Terrain({ lap }: { lap: TrackLap }) {
  const kind = lapTerrain(lap);
  const grade = lapGradePercent(lap);
  if (!kind || grade === null) return <span className="track-lap-terrain">—</span>;
  return (
    <span className={`track-lap-terrain track-lap-${kind}`}>
      <svg viewBox="0 0 18 16" aria-hidden="true">
        <path d={terrainPaths[kind]} />
      </svg>
      <span className="sr-only">{terrainNames[kind]}, </span>
      <b>
        {grade > 0 ? '+' : ''}
        {grade.toFixed(1)}%
      </b>
    </span>
  );
}

/**
 * The laps the device marked, read as ground rather than as a block of figures.
 *
 * The column that earns its place is the first one: an average gradient and a glyph for it,
 * so a col and the valley road back from it are told apart without reading a single number.
 */
/**
 * The shape of the ground a lap went over, at a thumbnail's width.
 *
 * Every lap is drawn against one scale — the lowest and highest point of any lap in the ride —
 * so the column can be read down. Against its own scale each lap would look like a mountain,
 * and a flat lap would look like the col.
 */
function LapProfile({ profile, low, high }: { profile: number[]; low: number; high: number }) {
  const span = Math.max(1, high - low);
  const at = (metres: number) => 22 - ((metres - low) / span) * 22;
  const line = profile
    .map(
      (metres, point) =>
        `${point ? 'L' : 'M'}${((point / (profile.length - 1)) * 92).toFixed(1)} ${at(metres).toFixed(1)}`,
    )
    .join('');
  return (
    <svg
      className="track-lap-profile"
      viewBox="0 0 92 22"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={`${line}L92 22L0 22Z`} />
    </svg>
  );
}

export function LapTable({ track, units }: { track: ActivityTrack; units: string }) {
  const imperial = units === 'imperial';
  const ground = track.laps.flatMap((lap) => lap.elevationProfile ?? []);
  const profiled = ground.length ? { low: Math.min(...ground), high: Math.max(...ground) } : null;
  const pace = (mps: number | null) =>
    mps === null
      ? '—'
      : imperial
        ? `${(mps * 2.236936).toFixed(1)} mph`
        : `${(mps * 3.6).toFixed(1)} km/h`;
  const far = (metres: number | null) =>
    metres === null
      ? '—'
      : imperial
        ? `${(metres / 1609.344).toFixed(2)} mi`
        : `${(metres / 1000).toFixed(2)} km`;
  const climb = (metres: number | null) =>
    metres === null ? '—' : imperial ? `${Math.round(metres * 3.28084)} ft` : `${metres} m`;
  const change = (metres: number | null) => {
    if (metres === null) return '—';
    return `${metres > 0 ? '+' : ''}${climb(metres)}`;
  };
  return (
    <section className="track-laps">
      <h4>Laps</h4>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Lap</TableHead>
            <TableHead>Terrain</TableHead>
            {profiled && <TableHead className="track-lap-profile-head">Profile</TableHead>}
            <TableHead>Time</TableHead>
            <TableHead>Distance</TableHead>
            <TableHead>Avg / max speed</TableHead>
            <TableHead>Avg power</TableHead>
            <TableHead>Avg / max HR</TableHead>
            <TableHead>Net elevation</TableHead>
            <TableHead>Elevation gain</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {track.laps.map((lap) => (
            <TableRow key={lap.number}>
              <TableCell>{lap.number}</TableCell>
              <TableCell>
                <Terrain lap={lap} />
              </TableCell>
              {profiled && (
                <TableCell className="track-lap-profile-cell">
                  {lap.elevationProfile && (
                    <LapProfile
                      profile={lap.elevationProfile}
                      low={profiled.low}
                      high={profiled.high}
                    />
                  )}
                </TableCell>
              )}
              <TableCell>{spanLabel(lap.seconds)}</TableCell>
              <TableCell>{far(lap.distanceMeters)}</TableCell>
              <TableCell>
                {pace(lap.averageSpeedMps)} / {pace(lap.maxSpeedMps)}
              </TableCell>
              <TableCell>
                {lap.averagePowerWatts === null ? '—' : `${lap.averagePowerWatts} W`}
              </TableCell>
              <TableCell>
                {lap.averageHeartRateBpm === null ? '—' : `${lap.averageHeartRateBpm}`} /{' '}
                {lap.maxHeartRateBpm === null ? '—' : `${lap.maxHeartRateBpm} bpm`}
              </TableCell>
              <TableCell>{change(lap.elevationChangeMeters)}</TableCell>
              <TableCell>{climb(lap.elevationGainMeters)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="form-footnote">
        Terrain is the lap’s net elevation over its distance: a climb from {climbGradePercent}% up,
        a descent from −{climbGradePercent}% down, level ground between. Elevation gain counts every
        rise, so a lap that gives its climbing back reads as flat with metres gained.
        {profiled && ' Every profile is drawn against the lowest and highest point of the ride.'}
      </p>
    </section>
  );
}
