'use client';

import { useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from '@athlete-panel/ui';
import type { ActivityTrack, TrackSeriesKey } from '@athlete-panel/contracts';
import {
  areaPath,
  axisPositions,
  clockTime,
  cursorFacts,
  lanePlotHeight,
  linePath,
  nearestIndex,
  plotHeight,
  plotWidth,
  readSeries,
  selectionSlice,
  seriesChips,
  seriesLooks,
  seriesScale,
  spanLabel,
  type Axis,
  type Layout,
  type Selection,
} from './track-presentation';

const metres = (value: number, units: string) =>
  units === 'imperial' ? `${(value / 1609.344).toFixed(2)} mi` : `${(value / 1000).toFixed(2)} km`;

/** Where a stretch of the recording sits across the plot, on whichever axis is in use. */
function spanAcross(
  track: ActivityTrack,
  positions: readonly number[],
  fromSeconds: number,
  toSeconds: number,
) {
  const last = positions.length - 1;
  const at = (seconds: number) =>
    (positions[Math.max(0, Math.min(last, Math.round(seconds / track.sampleSeconds)))] ?? 0) * 100;
  const left = at(fromSeconds);
  return { left, width: Math.max(0.3, at(toSeconds) - left) };
}

type PlotProps = {
  track: ActivityTrack;
  keys: TrackSeriesKey[];
  positions: number[];
  height: number;
  units: string;
  cursor: number | null;
  selection: Selection | null;
};

/** One plot: the ground behind, every chosen line over it, and the cursor through all of them. */
function TrackPlot({ track, keys, positions, height, units, cursor, selection }: PlotProps) {
  // Every lane draws its own hatch, so the pattern needs a name of its own in the document.
  // React's generated ids carry punctuation that `url(#…)` would have to escape; strip it.
  const hatch = `track-hatch-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const drawn = keys.flatMap((key) => {
    const series = track.series.find((candidate) => candidate.key === key);
    if (!series) return [];
    const look = seriesLooks[key];
    const values = series.values.map((value) =>
      value === null ? null : look.display(value, units),
    );
    const scale = seriesScale(values, look.fill);
    return [{ key, look, values, scale, series }];
  });
  const bands = track.dropouts.filter((span) => keys.includes(span.key));
  return (
    <svg
      className="track-plot"
      viewBox={`0 0 ${plotWidth} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse">
          <path className="track-dropout-hatch" d="M0 8 L8 0" />
        </pattern>
      </defs>
      {[0.25, 0.5, 0.75].map((line) => (
        <line
          key={line}
          className="track-grid"
          x1="0"
          x2={plotWidth}
          y1={height * line}
          y2={height * line}
        />
      ))}
      {selection && (
        <rect
          className="track-selection"
          x={selection.from * plotWidth}
          width={Math.max(1, (selection.to - selection.from) * plotWidth)}
          y="0"
          height={height}
        />
      )}
      {bands.map((span) => {
        const place = spanAcross(track, positions, span.fromSeconds, span.toSeconds);
        return (
          <rect
            key={`${span.key}-${span.fromSeconds}`}
            className="track-dropout"
            x={(place.left / 100) * plotWidth}
            width={(place.width / 100) * plotWidth}
            y="0"
            height={height}
            fill={`url(#${hatch})`}
          />
        );
      })}
      {drawn
        .filter((entry) => entry.look.fill)
        .map((entry) => (
          <path
            key={`${entry.key}-area`}
            className={`track-area track-${entry.key}`}
            d={areaPath(entry.values, positions, entry.scale, height)}
          />
        ))}
      {drawn
        .filter((entry) => !entry.look.fill)
        .map((entry) => (
          <path
            key={entry.key}
            className={`track-line track-${entry.key}`}
            d={linePath(entry.values, positions, entry.scale, height)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      {cursor !== null && (
        <line
          className="track-cursor-line"
          x1={(positions[cursor] ?? 0) * plotWidth}
          x2={(positions[cursor] ?? 0) * plotWidth}
          y1="0"
          y2={height}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

/** The figures that head a lane, or sit beside a chip: what this series did over what is shown. */
function SeriesFigures({
  track,
  seriesKey,
  slice,
  units,
}: {
  track: ActivityTrack;
  seriesKey: TrackSeriesKey;
  slice: { from: number; to: number } | null;
  units: string;
}) {
  const series = track.series.find((candidate) => candidate.key === seriesKey);
  if (!series) return null;
  const look = seriesLooks[seriesKey];
  const read = readSeries(series, slice);
  const show = (value: number | null) => (value === null ? '—' : look.value(value, units));
  return (
    <dl className="track-series-figures">
      <div>
        <dt>Average</dt>
        <dd>{show(read.average)}</dd>
      </div>
      <div>
        <dt>Max</dt>
        <dd>{show(read.maximum)}</dd>
      </div>
      {seriesKey === 'elevation' && (
        <div>
          <dt>Low</dt>
          <dd>{show(read.minimum)}</dd>
        </div>
      )}
    </dl>
  );
}

export type TrackChartProps = {
  track: ActivityTrack;
  units: string;
  layout: Layout;
  axis: Axis;
  chosen: TrackSeriesKey[];
  selection: Selection | null;
  cursor: number | null;
  onCursor: (index: number | null) => void;
  onSelection: (selection: Selection | null) => void;
  onChoose: (key: TrackSeriesKey) => void;
};

/**
 * The recording as a chart: one plot with every chosen series over each other, or one lane each,
 * with a single cursor and a single selected range across all of them. Both layouts read the
 * same numbers, so switching between them never changes what the ride did.
 */
export function TrackChart({
  track,
  units,
  layout,
  axis,
  chosen,
  selection,
  cursor,
  onCursor,
  onSelection,
  onChoose,
}: TrackChartProps) {
  const cursorLabel = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const positions = useMemo(() => axisPositions(track, axis), [track, axis]);
  const points = positions.length;
  const slice = selection ? selectionSlice(track, selection) : null;
  const chips = seriesChips(track);
  const visible = chosen.filter((key) => track.series.some((series) => series.key === key));
  const facts = cursor === null ? null : cursorFacts(track, cursor, positions);

  const fractionAt = (event: ReactPointerEvent) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box?.width) return 0;
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  };
  const moveCursor = (event: ReactPointerEvent) => {
    const fraction = fractionAt(event);
    onCursor(nearestIndex(positions, fraction));
    if (dragging !== null) {
      const from = Math.min(dragging, fraction);
      const to = Math.max(dragging, fraction);
      onSelection(to - from < 0.01 ? null : { from, to });
    }
  };

  return (
    <div className="track-chart" data-layout={layout}>
      <div className="track-chips" role="group" aria-label="Series shown">
        {chips.map((chip) => (
          <Button
            key={chip.key}
            type="button"
            variant={chosen.includes(chip.key) ? 'default' : 'outline'}
            size="sm"
            className="track-chip"
            disabled={!chip.series}
            aria-pressed={chip.series ? chosen.includes(chip.key) : undefined}
            onClick={() => onChoose(chip.key)}
          >
            {chip.name}
            {!chip.series && <small> · not recorded</small>}
          </Button>
        ))}
      </div>
      <div
        className="track-frame"
        ref={frame}
        onPointerMove={moveCursor}
        onPointerLeave={() => {
          if (dragging === null) onCursor(null);
        }}
        onPointerDown={(event) => {
          setDragging(fractionAt(event));
          onSelection(null);
        }}
        onPointerUp={() => setDragging(null)}
      >
        {layout === 'overlay' ? (
          <div className="track-lane">
            <TrackPlot
              track={track}
              keys={visible}
              positions={positions}
              height={plotHeight}
              units={units}
              cursor={cursor}
              selection={selection}
            />
          </div>
        ) : (
          visible.map((key) => (
            <section className="track-lane" key={key}>
              <header>
                <h4>
                  {seriesLooks[key].name} <small>{seriesLooks[key].unit(units)}</small>
                </h4>
                <SeriesFigures track={track} seriesKey={key} slice={slice} units={units} />
              </header>
              <TrackPlot
                track={track}
                keys={
                  key === 'elevation' || !track.series.some((series) => series.key === 'elevation')
                    ? [key]
                    : ['elevation', key]
                }
                positions={positions}
                height={lanePlotHeight}
                units={units}
                cursor={cursor}
                selection={selection}
              />
            </section>
          ))
        )}
        <label className="track-cursor-input" htmlFor={cursorLabel}>
          <span>Move the cursor along the recording</span>
          <input
            id={cursorLabel}
            type="range"
            min={0}
            max={Math.max(0, points - 1)}
            step={1}
            value={cursor ?? 0}
            onChange={(event) => onCursor(Number(event.target.value))}
          />
        </label>
      </div>
      <div className="track-axis" aria-hidden="true">
        <span>{axis === 'time' ? '0:00' : metres(0, units)}</span>
        <span>
          {axis === 'time'
            ? clockTime(track.elapsedSeconds)
            : metres(track.distanceMeters?.at(-1) ?? 0, units)}
        </span>
      </div>
      {facts && (
        <div className="track-cursor" role="status">
          <p className="track-cursor-at">
            {clockTime(facts.seconds)}
            {facts.distanceMeters !== null && <> · {metres(facts.distanceMeters, units)}</>}
          </p>
          <dl>
            {visible.map((key) => {
              const series = track.series.find((candidate) => candidate.key === key);
              const value = series?.values[facts.index] ?? null;
              return (
                <div key={key}>
                  <dt>{seriesLooks[key].name}</dt>
                  <dd>{value === null ? 'Not recorded' : seriesLooks[key].value(value, units)}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      )}
      {selection && slice && (
        <p className="track-range" role="status">
          Selected {clockTime(slice.from * track.sampleSeconds)} –{' '}
          {clockTime(slice.to * track.sampleSeconds)} ·{' '}
          {spanLabel((slice.to - slice.from) * track.sampleSeconds)} · the figures follow the
          selection.{' '}
          <Button type="button" variant="outline" size="sm" onClick={() => onSelection(null)}>
            Reset range
          </Button>
        </p>
      )}
      {layout === 'overlay' && (
        <div className="track-overlay-figures">
          {visible.map((key) => (
            <section key={key}>
              <h4>
                {seriesLooks[key].name} <small>{seriesLooks[key].unit(units)}</small>
              </h4>
              <SeriesFigures track={track} seriesKey={key} slice={slice} units={units} />
            </section>
          ))}
        </div>
      )}
      <TrackDropoutNotes track={track} chosen={visible} units={units} />
    </div>
  );
}

/** What a hatched band means, in the athlete's words rather than as a gap in a line. */
function TrackDropoutNotes({
  track,
  chosen,
  units: _units,
}: {
  track: ActivityTrack;
  chosen: TrackSeriesKey[];
  units: string;
}) {
  const notes = chosen.flatMap((key) => {
    const series = track.series.find((candidate) => candidate.key === key);
    if (!series?.dropoutSeconds) return [];
    const spans = track.dropouts.filter((span) => span.key === key);
    return [{ key, series, spans }];
  });
  if (!notes.length) return null;
  return (
    <ul className="track-dropout-notes">
      {notes.map(({ key, series, spans }) => (
        <li key={key}>
          {spans.length === 1 && spans[0] ? (
            <>
              {clockTime(spans[0].fromSeconds)} – {clockTime(spans[0].toSeconds)} ·{' '}
            </>
          ) : (
            <>{spans.length} stretches · </>
          )}
          {seriesLooks[key].name.toLowerCase()} not recorded. The figures cover the recorded{' '}
          {spanLabel(series.recordedSeconds)}.
        </li>
      ))}
    </ul>
  );
}
