'use client';

import { useEffect, useState } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@athlete-panel/ui';
import type { ActivityTrack, TrackSeriesKey } from '@athlete-panel/contracts';
import { TrackChart } from './track-chart';
import { LapTable } from './track-laps';
import { TrackMap } from './track-map';
import { TrackZones } from './track-zones';
import {
  clockTime,
  seriesLooks,
  showsWholeTrack,
  wholeTrack,
  type Axis,
  type Layout,
  type Range,
} from './track-presentation';
import './activity-track.css';

/** The series a reader sees first in Overlay: enough to read the ride, not so many that none stands out. */
const openWith: TrackSeriesKey[] = ['speed', 'heartRate', 'elevation'];

/**
 * The recorded track of one activity: the chart, the route beside it and the zone tabs under it.
 *
 * Nothing is shown for an activity that has no recording — every activity imported before the
 * store existed, and every provider that does not fill it. An activity detail without a chart
 * is the normal case, not an error.
 */
export function ActivityTrackSection({
  track,
  units,
}: {
  track: ActivityTrack | null;
  units: string;
}) {
  const [layout, setLayout] = useState<Layout>('stacked');
  const [axis, setAxis] = useState<Axis>('time');
  const [chosen, setChosen] = useState<TrackSeriesKey[]>(openWith);
  const [cursor, setCursor] = useState<number | null>(null);
  const [shown, setShown] = useState<Range | null>(null);

  const activityId = track?.activityId ?? null;
  useEffect(() => {
    setCursor(null);
    setShown(null);
  }, [activityId]);
  useEffect(() => {
    if (!track) return;
    const recorded = track.series.map((series) => series.key);
    const opening = openWith.filter((key) => recorded.includes(key));
    setChosen(opening.length ? opening : recorded.slice(0, 2));
  }, [track]);

  if (!track || !track.series.length) return null;
  const window = shown ?? wholeTrack(track);
  const distanceAt = (index: number | null) =>
    index === null ? null : (track.distanceMeters?.[index] ?? null);
  // Showing the whole ride, nothing is picked out: dimming the route to highlight all of it
  // only says the route is dim. A window whose ends do not make a stretch — a recording whose
  // odometer stood still across it — picks out nothing either, and must not dim the rest.
  const ends = track.distanceMeters && {
    fromMeters: track.distanceMeters[window.from] ?? null,
    toMeters: track.distanceMeters[window.to] ?? null,
  };
  const framed =
    ends && !showsWholeTrack(track, window) && ends.fromMeters !== null && ends.toMeters !== null
      ? { fromMeters: ends.fromMeters, toMeters: ends.toMeters }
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
            <ToggleGroupItem value="stacked">Stacked</ToggleGroupItem>
            <ToggleGroupItem value="overlay">Overlay</ToggleGroupItem>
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
          shown={window}
          cursor={cursor}
          onCursor={setCursor}
          onShown={setShown}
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
