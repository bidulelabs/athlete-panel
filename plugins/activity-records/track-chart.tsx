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
  orderedSeries,
  overviewPlotHeight,
  plotHeight,
  plotWidth,
  rangeSlice,
  axisValueAt,
  gripWindow,
  panWindow,
  rangeBetween,
  readSeries,
  seriesChips,
  seriesLooks,
  seriesScale,
  showsWholeTrack,
  spanLabel,
  wholeTrack,
  type Axis,
  type Layout,
  type Range,
  type WindowGrip,
} from './track-presentation';

const metres = (value: number, units: string) =>
  units === 'imperial' ? `${(value / 1609.344).toFixed(2)} mi` : `${(value / 1000).toFixed(2)} km`;

/** How far a pointer may travel and still be a click rather than a range dragged out. */
const clickSlop = 0.012;
/** One step out of a zoom: wide enough that two steps bring most readers back to the ride. */
const zoomStep = 2.5;

/** Where a stretch of the recording sits across the plot, on whichever axis is in use. */
function spanAcross(
  track: ActivityTrack,
  positions: readonly number[],
  fromSeconds: number,
  toSeconds: number,
) {
  const last = positions.length - 1;
  const at = (seconds: number) =>
    positions[Math.max(0, Math.min(last, Math.round(seconds / track.sampleSeconds)))] ?? 0;
  const left = Math.max(0, at(fromSeconds));
  const right = Math.min(1, at(toSeconds));
  return { left, width: right - left };
}

type PlotProps = {
  track: ActivityTrack;
  keys: TrackSeriesKey[];
  positions: number[];
  shown: Range;
  height: number;
  units: string;
  cursor: number | null;
  /** The series the lane is about, when the rest is only there to place it over the ground. */
  about?: TrackSeriesKey;
};

/** One plot: the ground behind, every chosen line over it, and the cursor through all of them. */
function TrackPlot({ track, keys, positions, shown, height, units, cursor, about }: PlotProps) {
  // Every lane draws its own hatch and its own gradient, so each needs a name of its own in the
  // document. React's generated ids carry punctuation that `url(#…)` would have to escape; strip
  // it.
  const unique = useId().replace(/[^a-zA-Z0-9]/g, '');
  const hatch = `track-hatch-${unique}`;
  const ground = `track-ground-${unique}`;
  const faint = `track-ghost-${unique}`;
  const drawn = keys.flatMap((key) => {
    const series = track.series.find((candidate) => candidate.key === key);
    if (!series) return [];
    const look = seriesLooks[key];
    const values = series.values.map((value) =>
      value === null ? null : look.display(value, units),
    );
    const window = values.slice(shown.from, shown.to + 1);
    // Ground drawn behind another measurement is a backdrop: it says where the hard part of
    // the ride was, and must not compete with the line it is behind.
    const ghost = about !== undefined && key !== about;
    return [{ key, look, ghost, values, scale: seriesScale(window, look.fill) }];
  });
  // A recording pause is a break in every line at once, which the reader can already see.
  // Only a sensor that failed while the recording went on is worth a band.
  const bands = track.dropouts.filter((span) => keys.includes(span.key));
  const within = cursor !== null && cursor >= shown.from && cursor <= shown.to;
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
        <linearGradient id={ground} x1="0" x2="0" y1="0" y2="1">
          <stop className="track-ground-top" offset="0%" />
          <stop className="track-ground-foot" offset="100%" />
        </linearGradient>
        <linearGradient id={faint} x1="0" x2="0" y1="0" y2="1">
          <stop className="track-ghost-top" offset="0%" />
          <stop className="track-ghost-foot" offset="100%" />
        </linearGradient>
      </defs>
      {[0.33, 0.66].map((line) => (
        <line
          key={line}
          className="track-grid"
          x1="0"
          x2={plotWidth}
          y1={height * line}
          y2={height * line}
        />
      ))}
      {bands.map((span) => {
        const place = spanAcross(track, positions, span.fromSeconds, span.toSeconds);
        if (place.width <= 0) return null;
        return (
          <rect
            key={`${span.key}-${span.fromSeconds}`}
            className="track-dropout"
            x={place.left * plotWidth}
            width={Math.max(1, place.width * plotWidth)}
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
            className={`track-area track-${entry.key}${entry.ghost ? ' track-ghost' : ''}`}
            fill={`url(#${entry.ghost ? faint : ground})`}
            d={areaPath(entry.values, positions, entry.scale, height, shown)}
          />
        ))}
      {drawn
        .filter((entry) => !entry.ghost)
        .map((entry) => (
          <path
            key={entry.key}
            className={`track-line track-${entry.key}`}
            d={linePath(entry.values, positions, entry.scale, height, shown)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      {within && (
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

/** The whole ride under the zoom, with the window that is on show drawn over it. */
function TrackOverview({
  track,
  shown,
  positions,
  units,
}: {
  track: ActivityTrack;
  shown: Range;
  /** The same axis the window is chosen on, or pressing the strip moves it somewhere else. */
  positions: readonly number[];
  units: string;
}) {
  const whole = wholeTrack(track);
  const ground = track.series.find((series) => series.key === 'elevation') ?? track.series[0];
  if (!ground) return null;
  const values = ground.values.map((value) =>
    value === null ? null : seriesLooks[ground.key].display(value, units),
  );
  const scale = seriesScale(values, true);
  const left = (positions[shown.from] ?? 0) * plotWidth;
  const right = (positions[shown.to] ?? 1) * plotWidth;
  return (
    <svg
      className="track-overview"
      viewBox={`0 0 ${plotWidth} ${overviewPlotHeight}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        className="track-overview-ground"
        d={areaPath(values, positions, scale, overviewPlotHeight, whole)}
      />
      <rect
        className="track-overview-mask"
        x="0"
        y="0"
        width={Math.max(0, left)}
        height={overviewPlotHeight}
      />
      <rect
        className="track-overview-mask"
        x={right}
        y="0"
        width={Math.max(0, plotWidth - right)}
        height={overviewPlotHeight}
      />
      <rect
        className="track-overview-window"
        x={left}
        y="1"
        width={Math.max(2, right - left)}
        height={overviewPlotHeight - 2}
      />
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
  shown: Range;
  cursor: number | null;
  onCursor: (index: number | null) => void;
  onShown: (shown: Range) => void;
  onChoose: (key: TrackSeriesKey) => void;
};

/**
 * The recording as a chart: one plot with every chosen series over each other, or one lane per
 * series recorded, with a single cursor and a single window across all of them. Both layouts
 * read the same numbers, so switching between them never changes what the ride did.
 *
 * A two-hundred-kilometre ride drawn whole is a smear, so the chart zooms: drag out the stretch
 * to look at, roll the wheel over it, or step back out with a click. The figures beside every
 * series follow the window, and the route beside the chart frames the same stretch.
 */
export function TrackChart({
  track,
  units,
  layout,
  axis,
  chosen,
  shown,
  cursor,
  onCursor,
  onShown,
  onChoose,
}: TrackChartProps) {
  const cursorLabel = useId();
  const frame = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [grip, setGrip] = useState<WindowGrip | null>(null);
  const [drawn, setDrawn] = useState<{ from: number; to: number } | null>(null);
  const positions = useMemo(() => axisPositions(track, axis, shown), [track, axis, shown]);
  // The same axis over the whole recording, which is the space a window is chosen in: the
  // drawn positions are renormalised to what is on show and cannot say where a wider window
  // would reach. Inside a stop, distance is one value repeated over every sample on show and
  // can place nothing, so the choosing falls back to time exactly as the drawing does.
  const drawnOn = useMemo(() => axisPositions(track, axis), [track, axis]);
  const byTime = useMemo(() => axisPositions(track, 'time'), [track]);
  const wholeAxis =
    (drawnOn[shown.to] ?? 0) > (drawnOn[shown.from] ?? 0) || axis === 'time' ? drawnOn : byTime;
  const whole = showsWholeTrack(track, shown);
  const slice = whole ? null : rangeSlice(shown);
  const chips = seriesChips(track);
  // Stacked gives every series the recording carried a lane of its own, so there is nothing to
  // choose between: the chips belong to Overlay, where a reader picks what to lay over what.
  const visible =
    layout === 'stacked'
      ? orderedSeries(track).map((series) => series.key)
      : chosen.filter((key) => track.series.some((series) => series.key === key));
  const facts = cursor === null ? null : cursorFacts(track, cursor, positions);

  const fractionIn = (element: HTMLElement | null, clientX: number) => {
    const box = element?.getBoundingClientRect();
    if (!box?.width) return 0;
    return Math.max(0, Math.min(1, (clientX - box.left) / box.width));
  };
  const zoomAround = (fraction: number, factor: number) => {
    const span = (axisValueAt(wholeAxis, shown, 1) - axisValueAt(wholeAxis, shown, 0)) * factor;
    const anchor = axisValueAt(wholeAxis, shown, fraction);
    onShown(
      rangeBetween(track, wholeAxis, anchor - fraction * span, anchor + (1 - fraction) * span),
    );
  };
  // A drag of the strip holds the axis and the width it began with: see WindowGrip. Without
  // that, a window dragged across the edge of a stop switches axis on every other pixel.
  const moveWindow = (centre: number, held: WindowGrip = grip ?? gripWindow(wholeAxis, shown)) => {
    onShown(panWindow(track, held, centre));
  };

  const moveCursor = (event: ReactPointerEvent) => {
    const fraction = fractionIn(frame.current, event.clientX);
    onCursor(nearestIndex(positions, fraction, shown));
    if (dragging !== null)
      setDrawn({ from: Math.min(dragging, fraction), to: Math.max(dragging, fraction) });
  };
  const endDrag = (event: ReactPointerEvent) => {
    if (dragging === null) return;
    const fraction = fractionIn(frame.current, event.clientX);
    const from = Math.min(dragging, fraction);
    const to = Math.max(dragging, fraction);
    setDragging(null);
    setDrawn(null);
    // A click, not a drag. When the chart is zoomed in, that steps back out around the point
    // clicked, so one or two clicks return a reader to the whole ride without hunting for a
    // button. On the whole ride it does nothing, because there is nowhere further out to go.
    if (to - from < clickSlop) {
      if (!whole) zoomAround(fraction, zoomStep);
      return;
    }
    onShown(
      rangeBetween(
        track,
        wholeAxis,
        axisValueAt(wholeAxis, shown, from),
        axisValueAt(wholeAxis, shown, to),
        // A drag can only choose from what it was drawn over.
        shown,
      ),
    );
  };

  return (
    <div className="track-chart" data-layout={layout}>
      {layout === 'overlay' && (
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
      )}
      <div className="track-zoom">
        <p className="track-zoom-range" role="status">
          {whole ? (
            <>Showing the whole recording. Drag a stretch of the chart to look closer.</>
          ) : (
            <>
              Showing <b>{clockTime(shown.from * track.sampleSeconds)}</b> to{' '}
              <b>{clockTime(shown.to * track.sampleSeconds)}</b> ·{' '}
              {spanLabel((shown.to - shown.from) * track.sampleSeconds)} · the figures follow the
              window. Click the chart to step back out.
            </>
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Zoom out"
          disabled={whole}
          onClick={() => zoomAround(0.5, zoomStep)}
        >
          −
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Zoom in"
          onClick={() => zoomAround(0.5, 1 / zoomStep)}
        >
          +
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={whole}
          onClick={() => onShown(wholeTrack(track))}
        >
          Whole ride
        </Button>
      </div>
      <div
        className="track-frame"
        ref={frame}
        onPointerMove={moveCursor}
        onPointerLeave={() => {
          if (dragging === null) onCursor(null);
        }}
        onPointerDown={(event) => {
          // Without this a mouse released outside the frame leaves the drag open, and the next
          // movement anywhere over the chart carries on a selection the reader abandoned.
          frame.current?.setPointerCapture(event.pointerId);
          setDragging(fractionIn(frame.current, event.clientX));
        }}
        onPointerUp={endDrag}
        onLostPointerCapture={() => {
          setDragging(null);
          setDrawn(null);
        }}
        onPointerCancel={() => {
          setDragging(null);
          setDrawn(null);
        }}
        onDoubleClick={() => onShown(wholeTrack(track))}
      >
        {drawn && drawn.to - drawn.from >= clickSlop && (
          <div
            className="track-drawn"
            aria-hidden="true"
            style={{ left: `${drawn.from * 100}%`, width: `${(drawn.to - drawn.from) * 100}%` }}
          />
        )}
        {layout === 'overlay' ? (
          <div className="track-lane">
            <TrackPlot
              track={track}
              keys={visible}
              positions={positions}
              shown={shown}
              height={plotHeight}
              units={units}
              cursor={cursor}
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
                about={key}
                positions={positions}
                shown={shown}
                height={lanePlotHeight}
                units={units}
                cursor={cursor}
              />
            </section>
          ))
        )}
        <label className="track-cursor-input" htmlFor={cursorLabel}>
          <span>Move the cursor along the recording</span>
          <input
            id={cursorLabel}
            type="range"
            min={shown.from}
            max={shown.to}
            step={1}
            value={cursor ?? shown.from}
            onChange={(event) => onCursor(Number(event.target.value))}
          />
        </label>
      </div>
      <div className="track-axis" aria-hidden="true">
        <span>
          {axis === 'time'
            ? clockTime(shown.from * track.sampleSeconds)
            : metres(track.distanceMeters?.[shown.from] ?? 0, units)}
        </span>
        <span>
          {axis === 'time'
            ? clockTime(shown.to * track.sampleSeconds)
            : metres(track.distanceMeters?.[shown.to] ?? 0, units)}
        </span>
      </div>
      {!whole && (
        <div
          className="track-overview-frame"
          ref={overview}
          onPointerDown={(event) => {
            overview.current?.setPointerCapture(event.pointerId);
            const held = gripWindow(wholeAxis, shown);
            setGrip(held);
            moveWindow(fractionIn(overview.current, event.clientX), held);
          }}
          onPointerMove={(event) => {
            if (event.buttons) moveWindow(fractionIn(overview.current, event.clientX));
          }}
          onPointerUp={() => setGrip(null)}
          onPointerCancel={() => setGrip(null)}
          onLostPointerCapture={() => setGrip(null)}
        >
          <TrackOverview
            track={track}
            shown={shown}
            positions={grip?.axis ?? wholeAxis}
            units={units}
          />
          <p className="form-footnote">The whole ride · drag the window.</p>
        </div>
      )}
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
      <TrackDropoutNotes track={track} chosen={visible} />
    </div>
  );
}

/** What a hatched band means, in the athlete's words rather than as a gap in a line. */
function TrackDropoutNotes({ track, chosen }: { track: ActivityTrack; chosen: TrackSeriesKey[] }) {
  const notes = chosen.flatMap((key) => {
    const series = track.series.find((candidate) => candidate.key === key);
    const spans = track.dropouts.filter((span) => span.key === key);
    if (!series || !spans.length) return [];
    return [{ key, series, spans }];
  });
  const paused = track.pauses.reduce(
    (total, span) => total + (span.toSeconds - span.fromSeconds),
    0,
  );
  if (!notes.length && !paused) return null;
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
      {paused > 0 && (
        <li>
          {track.pauses.length === 1 ? 'One stop' : `${track.pauses.length} stops`} ·{' '}
          {spanLabel(paused)} paused. That is the break in every line, not a sensor failing.
        </li>
      )}
    </ul>
  );
}
