'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
  useWorkspace,
} from '@athlete-panel/ui';
import type { ActivityTrack, TrackSeriesKey } from '@athlete-panel/contracts';
import { TrackChart } from './track-chart';
import { TrackMap } from './track-map';
import { TrackZones } from './track-zones';
import {
  clockTime,
  selectionSlice,
  seriesLooks,
  spanLabel,
  type Axis,
  type Layout,
  type Selection,
} from './track-presentation';
import './activity-track.css';

/** The series a reader sees first: enough to read the ride, not so many that none stands out. */
const openWith: TrackSeriesKey[] = ['speed', 'heartRate', 'elevation'];

function LapTable({ track, units }: { track: ActivityTrack; units: string }) {
  const pace = (mps: number | null) =>
    mps === null
      ? '—'
      : units === 'imperial'
        ? `${(mps * 2.236936).toFixed(1)} mph`
        : `${(mps * 3.6).toFixed(1)} km/h`;
  const far = (metres: number | null) =>
    metres === null
      ? '—'
      : units === 'imperial'
        ? `${(metres / 1609.344).toFixed(2)} mi`
        : `${(metres / 1000).toFixed(2)} km`;
  const climb = (metres: number | null) =>
    metres === null
      ? '—'
      : units === 'imperial'
        ? `${Math.round(metres * 3.28084)} ft`
        : `${metres} m`;
  return (
    <section className="track-laps">
      <h4>Laps</h4>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Lap</TableHead>
            <TableHead>Time</TableHead>
            <TableHead>Distance</TableHead>
            <TableHead>Avg / max speed</TableHead>
            <TableHead>Avg / max HR</TableHead>
            <TableHead>Elevation gain</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {track.laps.map((lap) => (
            <TableRow key={lap.number}>
              <TableCell>{lap.number}</TableCell>
              <TableCell>{spanLabel(lap.seconds)}</TableCell>
              <TableCell>{far(lap.distanceMeters)}</TableCell>
              <TableCell>
                {pace(lap.averageSpeedMps)} / {pace(lap.maxSpeedMps)}
              </TableCell>
              <TableCell>
                {lap.averageHeartRateBpm === null ? '—' : `${lap.averageHeartRateBpm}`} /{' '}
                {lap.maxHeartRateBpm === null ? '— bpm' : `${lap.maxHeartRateBpm} bpm`}
              </TableCell>
              <TableCell>{climb(lap.elevationGainMeters)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/**
 * The recorded track of one activity: the chart, the route beside it and the zone tabs under it.
 *
 * Nothing is shown until the recording is read, and nothing is shown at all for an activity
 * that has none — every activity imported before the store existed, and every provider that
 * does not fill it. An activity detail without a chart is the normal case, not an error.
 */
export function ActivityTrackSection({ activityId }: { activityId: string }) {
  const { request, data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const [track, setTrack] = useState<ActivityTrack | null>(null);
  const [layout, setLayout] = useState<Layout>('overlay');
  const [axis, setAxis] = useState<Axis>('time');
  const [chosen, setChosen] = useState<TrackSeriesKey[]>(openWith);
  const [cursor, setCursor] = useState<number | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);

  useEffect(() => {
    let stale = false;
    setTrack(null);
    setCursor(null);
    setSelection(null);
    void request('activity-records', 'activity-track', { id: activityId }).then(
      (result) => {
        if (stale || !result) return;
        setTrack(result);
        const recorded = result.series.map((series) => series.key);
        const opening = openWith.filter((key) => recorded.includes(key));
        setChosen(opening.length ? opening : recorded.slice(0, 2));
      },
      () => {
        /* Keep the rest of the detail readable when the recording cannot be read. */
      },
    );
    return () => {
      stale = true;
    };
  }, [activityId, request]);

  const slice = useMemo(
    () => (track && selection ? selectionSlice(track, selection) : null),
    [track, selection],
  );
  if (!track || !track.series.length) return null;
  const distanceAt = (index: number | null) =>
    index === null ? null : (track.distanceMeters?.[index] ?? null);
  const framed =
    slice && track.distanceMeters
      ? {
          fromMeters: track.distanceMeters[slice.from] ?? 0,
          toMeters: track.distanceMeters[Math.min(slice.to, track.distanceMeters.length - 1)] ?? 0,
        }
      : null;

  return (
    <section className="activity-track" aria-label="Recorded track">
      <header className="track-controls">
        <h3>Track</h3>
        <p className="track-summary">
          {clockTime(track.elapsedSeconds)} recorded ·{' '}
          {track.series.map((series) => seriesLooks[series.key].name).join(', ')}
        </p>
        <div className="track-toggles">
          <ToggleGroup
            type="single"
            className="segmented"
            value={layout}
            aria-label="Chart layout"
            onValueChange={(value) => value && setLayout(value as Layout)}
          >
            <ToggleGroupItem value="overlay">Overlay</ToggleGroupItem>
            <ToggleGroupItem value="stacked">Stacked</ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            type="single"
            className="segmented"
            value={axis}
            aria-label="Horizontal axis"
            onValueChange={(value) => value && setAxis(value as Axis)}
          >
            <ToggleGroupItem value="time">Time</ToggleGroupItem>
            <ToggleGroupItem value="distance" disabled={!track.distanceMeters}>
              Distance
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </header>
      <div className="track-body">
        <TrackChart
          track={track}
          units={units}
          layout={layout}
          axis={axis}
          chosen={chosen}
          selection={selection}
          cursor={cursor}
          onCursor={setCursor}
          onSelection={setSelection}
          onChoose={(key) =>
            setChosen((current) =>
              current.includes(key) ? current.filter((value) => value !== key) : [...current, key],
            )
          }
        />
        <TrackMap
          track={track}
          cursorDistanceMeters={distanceAt(cursor)}
          selection={framed}
          units={units}
        />
      </div>
      {track.laps.length > 1 && <LapTable track={track} units={units} />}
      <TrackZones track={track} />
    </section>
  );
}
