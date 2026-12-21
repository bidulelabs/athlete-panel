'use client';

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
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
import { Maximize2 } from 'lucide-react';
import { Button, Modal, distance, elevation } from '@athlete-panel/ui';
import type { CourseEstimate, CourseSection, TrackAnalysis } from '@athlete-panel/contracts';
import { BaseMapControl, BaseMapCredit, BaseMapTiles, useBaseMap } from './base-map-view';
import { CourseCursor } from './course-cursor';
import { CourseStretch } from './course-stretch';
import {
  climbAtPoint,
  extendStretch,
  sectionAt,
  stretchBetween,
  stretchFigures,
  type Stretch,
} from './cursor-stats';
import { movingSecondsBetween, movingTimeRange } from './race-day';
import {
  elevationLabel,
  routeCoordinates,
  slopeBands,
  slopeColor,
  slopeStripGradient,
} from './presentation';

type FigureProps = {
  track: TrackAnalysis;
  selected: number;
  onSelect: (index: number) => void;
  units: string;
};
export function nearestCoursePoint(track: TrackAnalysis, value: number) {
  let best = 0;
  track.points.forEach((p, i) => {
    if (Math.abs(p.distanceMeters - value) < Math.abs(track.points[best]!.distanceMeters - value))
      best = i;
  });
  return best;
}
export function CourseRoute({
  track,
  selected,
  onSelect,
  units,
  stretch,
  stations = [],
}: FigureProps & { stretch: Stretch | null; stations?: number[] }) {
  const [fullScreen, setFullScreen] = useState(false);
  const coordinates = useMemo(() => routeCoordinates(track.points), [track.points]);
  const baseMap = useBaseMap(track.points);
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
  const drawRoute = (label: string, inDialog = false) => (
    <svg
      viewBox="0 0 320 320"
      role="img"
      aria-label={label}
      onPointerMove={selectPoint}
      onPointerDown={selectPoint}
    >
      <title>
        {baseMap.enabled ? 'Course route over a base map' : 'Course route without a base map'}
      </title>
      <BaseMapTiles baseMap={baseMap} loadedOnly={inDialog} />
      {baseMap.mapShown ? <g className="race-route-casing">{segments}</g> : null}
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
      {stations.map((meters, i) => {
        if (meters > track.distanceMeters) return null;
        const position = coordinates[nearestCoursePoint(track, meters)]!;
        return (
          <g key={i} pointerEvents="none">
            <circle
              cx={position.x}
              cy={position.y}
              r="8"
              fill="var(--surface)"
              stroke="var(--text)"
            />
            <text x={position.x} y={position.y + 3} textAnchor="middle">
              {i + 1}
            </text>
          </g>
        );
      })}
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
  );
  const point = track.points[selected] ?? track.points[0]!;
  const pointText = `${distance(point.distanceMeters, units)}, elevation ${elevationLabel(point.elevationMeters, units)}`;
  return (
    <figure className="race-route">
      <figcaption>
        <span>Course route</span>
        <Button variant="outline" className="race-route-expand" onClick={() => setFullScreen(true)}>
          <Maximize2 aria-hidden="true" />
          Full screen
        </Button>
      </figcaption>
      {drawRoute('Course route. Use the course-position slider to select a point.')}
      <BaseMapControl baseMap={baseMap} />
      <Modal
        open={fullScreen}
        onClose={() => setFullScreen(false)}
        title="Course route"
        className="race-route-fullscreen"
        closeLabel="Close full screen"
      >
        <figure className="race-route race-route-full">
          <div className="race-route-stage">
            {drawRoute('Course route. Move over it to select a point.', true)}
          </div>
          <figcaption>{pointText}</figcaption>
          <div className="race-position">
            <label>
              <span>Course position</span>
              <input
                aria-label="Course position"
                aria-valuetext={pointText}
                type="range"
                min="0"
                max={track.points.length - 1}
                value={selected}
                onChange={(event) => onSelect(Number(event.target.value))}
              />
            </label>
          </div>
          <BaseMapCredit baseMap={baseMap} />
        </figure>
      </Modal>
    </figure>
  );
}

const profileAxisWidth = 65;
const profileMargin = { top: 10, right: 12, bottom: 0, left: 0 };

export function ElevationProfile({
  track,
  selected,
  onSelect,
  units,
  estimate,
  sections,
  stretch,
  onStretch,
}: FigureProps & {
  estimate: CourseEstimate | null;
  sections: readonly CourseSection[];
  stretch: Stretch | null;
  onStretch: (stretch: Stretch | null) => void;
}) {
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
  const climb = climbAtPoint(track, point);
  const movingTimeAtCursor =
    estimate &&
    movingTimeRange(estimate, movingSecondsBetween(estimate, sections, 0, point.distanceMeters)!);
  const sectionAtCursor = sectionAt(sections, point.distanceMeters);
  const stretchMeasured = stretch && stretchFigures(track, sections, estimate, stretch);
  const dragStart = useRef<{ index: number; clientX: number } | null>(null);
  const draggedAcrossPoints = useRef(false);
  const climbText = climb
    ? `, climbed ${elevation(climb.climbedMeters, units)}, descended ${elevation(climb.descendedMeters, units)}`
    : '';
  const heights = useMemo(
    () => track.points.flatMap((p) => (p.elevationMeters === null ? [] : [p.elevationMeters])),
    [track.points],
  );
  const slopeStrip = useMemo(() => slopeStripGradient(track.points, track.distanceMeters), [track]);
  const minimum = heights.length ? Math.floor(Math.min(...heights) / 100) * 100 : 0;
  const maximum = heights.length
    ? Math.max(minimum + 100, Math.ceil(Math.max(...heights) / 100) * 100)
    : 100;
  const nearestIndex = (value: number) => nearestCoursePoint(track, value);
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
        section={{ number: sectionAtCursor.index + 1, total: sections.length }}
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
            margin={profileMargin}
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
              width={profileAxisWidth}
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
              stroke="var(--text)"
              strokeWidth={1.5}
              fill="var(--race-profile-fill)"
              fillOpacity={1}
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
      {heights.length > 0 && slopeStrip && (
        <div
          className="race-slope-strip"
          aria-hidden="true"
          style={{
            gridTemplateColumns: `${profileAxisWidth}px minmax(0, 1fr) ${profileMargin.right}px`,
          }}
        >
          <span>Slope</span>
          <div style={{ background: slopeStrip }}>
            <i style={{ left: `${(point.distanceMeters / track.distanceMeters) * 100}%` }} />
          </div>
        </div>
      )}
      <div className="race-position">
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
        or hold Shift with the arrow keys, to measure a stretch. The band under the profile shows
        slope, not trail difficulty.
      </p>
    </section>
  );
}
