'use client';

import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer } from '@athlete-panel/ui/components/chart';
import { Pause, Play } from 'lucide-react';
import { Button, Field, NativeSelect, distance, elevation } from '@athlete-panel/ui';
import type { CourseEstimate, TrackAnalysis } from '@athlete-panel/contracts';
import { CourseCursor } from './course-cursor';
import { CourseStretch } from './course-stretch';
import { playbackSpeeds, type CoursePlayback } from './course-playback';
import {
  climbAtEachPoint,
  extendStretch,
  sectionAt,
  stretchBetween,
  stretchFigures,
  type Stretch,
} from './cursor-stats';
import { movingSecondsBetween, movingTimeRange } from './race-day';
import { elevationLabel, routeCoordinates, slopeBands, slopeColor } from './presentation';

type FigureProps = {
  track: TrackAnalysis;
  selected: number;
  onSelect: (index: number) => void;
  units: string;
};
export function CourseRoute({
  track,
  selected,
  onSelect,
  stretch,
}: FigureProps & { stretch: Stretch | null }) {
  const coordinates = useMemo(() => routeCoordinates(track.points), [track.points]);
  const segments = useMemo(
    () =>
      coordinates.slice(1).map((p, offset) => {
        const previous = coordinates[offset]!,
          point = track.points[offset + 1]!;
        return point.segment === track.points[offset]!.segment ? (
          <line
            key={offset}
            x1={previous.x}
            y1={previous.y}
            x2={p.x}
            y2={p.y}
            stroke={slopeColor(point.slopePercent)}
            strokeWidth="4"
            strokeLinecap="round"
          />
        ) : null;
      }),
    [coordinates, track.points],
  );
  const stretchOutline =
    stretch &&
    coordinates.slice(stretch.fromIndex + 1, stretch.toIndex + 1).map((p, offset) => {
      const index = stretch.fromIndex + 1 + offset;
      const previous = coordinates[index - 1]!;
      return track.points[index]!.segment === track.points[index - 1]!.segment ? (
        <line
          key={index}
          x1={previous.x}
          y1={previous.y}
          x2={p.x}
          y2={p.y}
          stroke="var(--accent)"
          strokeOpacity="0.35"
          strokeWidth="12"
          strokeLinecap="round"
        />
      ) : null;
    });
  const chosen = coordinates[selected] ?? coordinates[0]!;
  const first = coordinates[0]!,
    last = coordinates.at(-1)!;
  const selectPoint = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 320,
      y = ((event.clientY - rect.top) / rect.height) * 320;
    let best = 0,
      bestDistance = Infinity;
    coordinates.forEach((p, i) => {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    });
    onSelect(best);
  };
  return (
    <figure className="race-route">
      <figcaption>
        <span>Course route</span>
        <span>No base map</span>
      </figcaption>
      <svg
        viewBox="0 0 320 320"
        role="img"
        aria-label="Course route. Use the course-position slider to select a point."
        onPointerMove={selectPoint}
        onPointerDown={selectPoint}
      >
        <title>Course route without a base map</title>
        {stretchOutline}
        {segments}
        <circle
          cx={first.x}
          cy={first.y}
          r="6"
          fill="var(--surface)"
          stroke="var(--text)"
          strokeWidth="2"
        />
        <text x={first.x} y={first.y - 12} textAnchor="middle">
          Start
        </text>
        <rect
          x={last.x - 4}
          y={last.y - 4}
          width="8"
          height="8"
          fill="var(--text)"
          stroke="var(--surface)"
          strokeWidth="2"
        />
        <text x={last.x} y={last.y + 19} textAnchor="middle">
          Finish
        </text>
        <circle
          data-testid="route-selection"
          cx={chosen.x}
          cy={chosen.y}
          r="7"
          fill="var(--accent)"
          stroke="var(--surface)"
          strokeWidth="3"
        />
      </svg>
    </figure>
  );
}
export function ElevationProfile({
  track,
  selected,
  onSelect,
  units,
  playback,
  estimate,
  stretch,
  onStretch,
}: FigureProps & {
  playback: CoursePlayback;
  estimate: CourseEstimate | null;
  stretch: Stretch | null;
  onStretch: (stretch: Stretch | null) => void;
}) {
  const id = useId().replace(/:/g, '');
  const profilePoints = useMemo(
    () =>
      track.points.flatMap((point, index) =>
        index > 0 && point.segment !== track.points[index - 1]!.segment
          ? [{ ...point, elevationMeters: null }, point]
          : [point],
      ),
    [track.points],
  );
  const point = track.points[selected] ?? track.points[0]!;
  const climbAtPoints = useMemo(() => climbAtEachPoint(track), [track]);
  const climb = climbAtPoints && {
    climbedMeters: climbAtPoints.climbed[selected]!,
    descendedMeters: climbAtPoints.descended[selected]!,
    toFinishMeters: track.ascentMeters! - climbAtPoints.climbed[selected]!,
  };
  const movingTimeAtCursor =
    estimate &&
    movingTimeRange(
      estimate,
      movingSecondsBetween(estimate, track.sections, 0, point.distanceMeters)!,
    );
  const sectionAtCursor = sectionAt(track.sections, point.distanceMeters);
  const stretchMeasured = stretch && stretchFigures(track, climbAtPoints, estimate, stretch);
  const dragStart = useRef<{ index: number; clientX: number } | null>(null);
  const draggedAcrossPoints = useRef(false);
  const climbText = climb
    ? `, climbed ${elevation(climb.climbedMeters, units)}, descended ${elevation(climb.descendedMeters, units)}`
    : '';
  const heights = useMemo(
    () => track.points.flatMap((p) => (p.elevationMeters === null ? [] : [p.elevationMeters])),
    [track.points],
  );
  const gradientStops = useMemo(
    () =>
      track.points.flatMap((p, i) => {
        const start = i ? (track.points[i - 1]!.distanceMeters + p.distanceMeters) / 2 : 0;
        const end =
          i < track.points.length - 1
            ? (track.points[i + 1]!.distanceMeters + p.distanceMeters) / 2
            : track.distanceMeters;
        return [
          <stop
            key={`${i}a`}
            offset={`${(start / track.distanceMeters) * 100}%`}
            stopColor={slopeColor(p.slopePercent)}
          />,
          <stop
            key={`${i}b`}
            offset={`${(end / track.distanceMeters) * 100}%`}
            stopColor={slopeColor(p.slopePercent)}
          />,
        ];
      }),
    [track.points, track.distanceMeters],
  );
  const minimum = heights.length ? Math.floor(Math.min(...heights) / 100) * 100 : 0;
  const maximum = heights.length
    ? Math.max(minimum + 100, Math.ceil(Math.max(...heights) / 100) * 100)
    : 100;
  const nearestIndex = (value: number) => {
    let best = 0;
    track.points.forEach((p, i) => {
      if (Math.abs(p.distanceMeters - value) < Math.abs(track.points[best]!.distanceMeters - value))
        best = i;
    });
    return best;
  };
  const extendWithKeyboard = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.shiftKey) return;
    const lastIndex = track.points.length - 1;
    const target = {
      ArrowLeft: selected - 1,
      ArrowRight: selected + 1,
      Home: 0,
      End: lastIndex,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const index = Math.min(Math.max(target, 0), lastIndex);
    onStretch(extendStretch(stretch, selected, index));
    onSelect(index);
  };
  return (
    <section className="race-profile" aria-labelledby="race-profile-heading">
      <div className="race-section-heading">
        <h2 id="race-profile-heading">Elevation profile</h2>
      </div>
      <CourseCursor
        point={point}
        distanceToFinishMeters={track.distanceMeters - point.distanceMeters}
        climb={climb}
        moving={movingTimeAtCursor}
        section={{ number: sectionAtCursor.index + 1, total: track.sections.length }}
        units={units}
      />
      {heights.length ? (
        <ChartContainer
          config={{ elevationMeters: { label: 'Elevation', color: 'var(--race-flat)' } }}
          className="race-elevation-chart"
        >
          <AreaChart
            data={profilePoints}
            accessibilityLayer={false}
            margin={{ top: 10, right: 12, bottom: 0, left: 0 }}
            onMouseDown={(state, event) => {
              if (state.activeLabel === undefined) return;
              dragStart.current = {
                index: nearestIndex(Number(state.activeLabel)),
                clientX: event.clientX,
              };
              draggedAcrossPoints.current = false;
            }}
            onMouseMove={(state, event) => {
              if (state.activeLabel === undefined) return;
              const index = nearestIndex(Number(state.activeLabel));
              onSelect(index);
              const start = dragStart.current;
              if (
                start &&
                (draggedAcrossPoints.current || Math.abs(event.clientX - start.clientX) >= 4)
              ) {
                draggedAcrossPoints.current = true;
                onStretch(stretchBetween(start.index, index));
              }
            }}
            onMouseUp={() => {
              dragStart.current = null;
            }}
            onMouseLeave={() => {
              dragStart.current = null;
            }}
            onClick={(event) => {
              if (event.activeLabel === undefined) return;
              onSelect(nearestIndex(Number(event.activeLabel)));
              if (!draggedAcrossPoints.current) onStretch(null);
              draggedAcrossPoints.current = false;
            }}
          >
            <defs>
              <linearGradient id={`race-gradient-${id}`} x1="0" y1="0" x2="1" y2="0">
                {gradientStops}
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 5" />
            <XAxis
              dataKey="distanceMeters"
              type="number"
              domain={[0, track.distanceMeters]}
              tickFormatter={(value) =>
                `${(Number(value) / (units === 'imperial' ? 1609.344 : 1000)).toFixed(0)} ${units === 'imperial' ? 'mi' : 'km'}`
              }
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <YAxis
              domain={[minimum, maximum]}
              width={65}
              tickFormatter={(value) => elevationLabel(Number(value), units)}
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <Tooltip content={() => null} cursor={false} />
            <Area
              dataKey="elevationMeters"
              type="linear"
              baseValue={minimum}
              stroke={
                heights.every((height) => height === heights[0])
                  ? 'var(--race-flat)'
                  : `url(#race-gradient-${id})`
              }
              strokeWidth={1.5}
              fill={`url(#race-gradient-${id})`}
              fillOpacity={0.94}
              connectNulls={false}
              isAnimationActive={false}
            />
            {stretch && (
              <>
                <ReferenceArea
                  x1={track.points[stretch.fromIndex]!.distanceMeters}
                  x2={track.points[stretch.toIndex]!.distanceMeters}
                  y1={minimum}
                  y2={minimum + (maximum - minimum) * 0.03}
                  fill="var(--accent)"
                  fillOpacity={1}
                />
                <ReferenceLine
                  x={track.points[stretch.fromIndex]!.distanceMeters}
                  stroke="var(--accent)"
                  strokeWidth={2}
                />
                <ReferenceLine
                  x={track.points[stretch.toIndex]!.distanceMeters}
                  stroke="var(--accent)"
                  strokeWidth={2}
                />
              </>
            )}
            <ReferenceLine x={point.distanceMeters} stroke="var(--text)" strokeDasharray="3 3" />
            {point.elevationMeters !== null && (
              <ReferenceDot
                x={point.distanceMeters}
                y={point.elevationMeters}
                r={4}
                stroke="var(--surface)"
                fill="var(--text)"
              />
            )}
          </AreaChart>
        </ChartContainer>
      ) : (
        <p className="race-missing-profile">
          No elevation in this file. Upload a course with elevation to see its profile.
        </p>
      )}
      <div className="race-position">
        <Button
          variant="outline"
          className="race-play"
          aria-label="Play along the course"
          aria-pressed={playback.playing}
          onClick={playback.toggle}
        >
          {playback.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
        <label>
          <span>Course position</span>
          <input
            aria-label="Course position"
            aria-valuetext={`${distance(point.distanceMeters, units)}, elevation ${elevationLabel(point.elevationMeters, units)}${climbText}`}
            type="range"
            min="0"
            max={track.points.length - 1}
            value={selected}
            onChange={(event) => onSelect(Number(event.target.value))}
            onKeyDown={extendWithKeyboard}
          />
        </label>
        <Field label="Speed" className="race-play-speed">
          <NativeSelect
            value={playback.courseSeconds}
            onChange={(event) => playback.setCourseSeconds(Number(event.target.value))}
          >
            {playbackSpeeds.map((speed) => (
              <option key={speed.courseSeconds} value={speed.courseSeconds}>
                {speed.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {stretchMeasured && (
        <CourseStretch figures={stretchMeasured} units={units} onClear={() => onStretch(null)} />
      )}
      <ul className="race-slope-legend" aria-label="Slope bands">
        {slopeBands.map((band) => (
          <li key={band.key}>
            <i style={{ background: `var(--race-${band.key})` }} />
            <span>
              {band.name}
              <small>{band.range}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="race-hint">
        Move over the route or profile, or use the slider with the arrow keys. Drag on the profile,
        or hold Shift with the arrow keys, to measure a stretch. Colour shows slope, not trail
        difficulty.
      </p>
    </section>
  );
}
