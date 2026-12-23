import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { Layers, Maximize, Minus, Plus } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@athlete-panel/ui';
import type { RaceInterval, RacePoint, TracePoint } from '@athlete-panel/contracts';
import { BaseMapControl, BaseMapTiles, useBaseMap } from './base-map-view';
import { routeCoordinates, routeViewSize } from './presentation';
import type { TraceUnits } from './trace-display';

type XY = { x: number; y: number };
function track(points: TracePoint[], units: TraceUnits) {
  const fixes: RacePoint[] = [];
  const indices: number[] = [];
  for (const [i, p] of points.entries()) {
    if (!p.position) continue;
    fixes.push({
      latitude: p.position[0],
      longitude: p.position[1],
      distanceMeters: p.meters,
      elevationMeters: p.elevation,
      slopePercent: p.gradient,
      segment: 0,
    });
    indices.push(i);
  }
  const locations = routeCoordinates(fixes);
  const coords = new Map<number, XY>();
  const marks: { x: number; y: number; label: number }[] = [];
  const interval = Math.max(1, Math.ceil(points.at(-1)!.meters / units.length / 7));
  let next = interval;
  let path = '';
  for (const [j, { x, y }] of locations.entries()) {
    const i = indices[j]!;
    const p = points[i]!;
    coords.set(i, { x, y });
    const connected = j > 0 && indices[j - 1] === i - 1 && !p.breakBefore;
    path += (connected ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
    if (p.meters >= next * units.length) {
      if (
        connected &&
        marks.every((m) => Math.hypot(m.x - x, m.y - y) > 22) &&
        Math.hypot(x - locations[0]!.x, y - locations[0]!.y) > 21 &&
        Math.hypot(x - locations.at(-1)!.x, y - locations.at(-1)!.y) > 21
      )
        marks.push({ x, y, label: next });
      next = (Math.floor(p.meters / units.length / interval) + 1) * interval;
    }
  }
  return { fixes, coords, path, marks, first: locations[0]!, last: locations.at(-1)! };
}

function selectedPath(points: TracePoint[], coords: Map<number, XY>, range?: RaceInterval) {
  if (!range) return '';
  const { axis, from, to } = range;
  let path = '',
    previous = -2;
  for (const [i, { x, y }] of coords) {
    const p = points[i]!;
    if (p[axis] < from) continue;
    if (p[axis] > to) break;
    path += (previous === i - 1 && !p.breakBefore ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
    previous = i;
  }
  return path;
}

export function TraceMap({
  range,
  points,
  units,
  index,
  select,
}: {
  range: RaceInterval | undefined;
  points: TracePoint[];
  units: TraceUnits;
  index: number;
  select: (i: number) => void;
}) {
  const { fixes, coords, path, marks, first, last } = useMemo(
    () => track(points, units),
    [points, units],
  );
  const selected = useMemo(() => selectedPath(points, coords, range), [points, coords, range]);
  const baseMap = useBaseMap(fixes);
  const [viewport, view] = useState({ scale: 1, x: 0, y: 0, index });
  const { scale } = viewport;
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  const cursor = coords.get(index);
  const size = routeViewSize / scale;
  const bound = (v: number, s: number) => Math.max(0, Math.min(routeViewSize - s, v));
  // Manual pan holds until the selection moves. Follow chart and replay changes at any zoom.
  const follow = cursor && index !== viewport.index;
  const x = follow ? bound(cursor.x - size / 2, size) : viewport.x;
  const y = follow ? bound(cursor.y - size / 2, size) : viewport.y;
  function zoom(factor: number) {
    const value = Math.min(8, Math.max(1, scale * factor));
    const s = routeViewSize / value;
    const center = factor > 1 && cursor ? cursor : { x: x + size / 2, y: y + size / 2 };
    view({ index, scale: value, x: bound(center.x - s / 2, s), y: bound(center.y - s / 2, s) });
  }
  function locate(e: PointerEvent<SVGSVGElement>) {
    const svg = e.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    let best = Infinity,
      at = -1;
    for (const [i, c] of coords) {
      const d = (c.x - pt.x) ** 2 + (c.y - pt.y) ** 2;
      if (d < best || (d === best && Math.abs(index - i) < Math.abs(index - at))) {
        best = d;
        at = i;
      }
    }
    if (at >= 0) select(at);
  }
  return (
    <section className="trace-map" aria-label="Recorded route">
      <svg
        role="img"
        aria-label="Recorded GPS track. Use the recording slider to explore each point."
        className="trace-geo"
        viewBox={[x, y, size, size].join(' ')}
        data-zoomed={scale > 1}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          if (scale === 1) locate(e);
          else drag.current = { x: e.clientX, y: e.clientY, left: x, top: y, moved: false };
        }}
        onPointerMove={(e) => {
          if (scale === 1) {
            if (e.pointerType === 'mouse' || e.buttons) locate(e);
            return;
          }
          const d = drag.current;
          if (!d) return;
          const ratio = e.currentTarget.getScreenCTM()?.a ?? 1;
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) d.moved = true;
          if (d.moved)
            view({
              index,
              scale,
              x: bound(d.left - (e.clientX - d.x) / ratio, size),
              y: bound(d.top - (e.clientY - d.y) / ratio, size),
            });
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={(e) => {
          if (drag.current && !drag.current.moved) locate(e);
          drag.current = null;
        }}
      >
        <BaseMapTiles baseMap={baseMap} />
        <RoutePath {...{ selected, path, marks, first, last, scale, cursor }} />
      </svg>
      <MapTools {...{ baseMap, scale, zoom, cursor, units }} />
    </section>
  );
}

function RoutePath({
  selected,
  path,
  marks,
  first,
  last,
  scale,
  cursor,
}: Pick<ReturnType<typeof track>, 'path' | 'marks' | 'first' | 'last'> & {
  selected: string;
  scale: number;
  cursor: XY | undefined;
}) {
  const close = Math.hypot(last.x - first.x, last.y - first.y) < 15;
  return (
    <>
      {' '}
      <g fill="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={path} stroke="var(--trace-halo)" strokeWidth={6 / scale} />
        <path d={path} stroke="var(--trace-route)" strokeWidth={3.3 / scale} />
        {selected && (
          <path
            className="trace-selected-route"
            d={selected}
            stroke="var(--accent)"
            strokeWidth={4 / scale}
          />
        )}
      </g>
      {marks.map((m) => (
        <g key={m.label} transform={'translate(' + m.x + ' ' + m.y + ') scale(' + 1 / scale + ')'}>
          <circle
            className="trace-marker"
            r="7"
            stroke="var(--trace-route)"
            strokeWidth="1.2"
            fill="var(--surface)"
          />
          <text y="3" textAnchor="middle" fill="var(--text)" fontSize="8.5" fontWeight="650">
            {m.label}
          </text>
        </g>
      ))}
      {!close && (
        <circle
          cx={first.x}
          cy={first.y}
          r={5 / scale}
          fill="#209665"
          stroke="#fff"
          strokeWidth={1.6 / scale}
        />
      )}
      <g transform={'translate(' + last.x + ' ' + last.y + ') scale(' + 1 / scale + ')'}>
        <circle r="8.5" stroke="white" strokeWidth="1.5" fill="#222b34" />
        <path d="M-5 -5h10v10h-10z" fill="#fff" />
        <path d="M-5 -5h5v5h-5z M0 0h5v5h-5z" fill="#222b34" />
      </g>
      {cursor && (
        <g transform={'translate(' + cursor.x + ' ' + cursor.y + ') scale(' + 1 / scale + ')'}>
          <circle r="13" fill="var(--accent)" opacity=".28" />
          <circle r="6.1" fill="var(--accent)" stroke="white" strokeWidth="2.4" />
        </g>
      )}
    </>
  );
}

function MapTools({
  baseMap,
  scale,
  zoom,
  cursor,
  units,
}: {
  baseMap: ReturnType<typeof useBaseMap>;
  scale: number;
  zoom: (factor: number) => void;
  cursor: XY | undefined;
  units: TraceUnits;
}) {
  return (
    <>
      {' '}
      <div className="trace-layers">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm">
              <Layers />
              Map
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start">
            <BaseMapControl baseMap={baseMap} />
          </PopoverContent>
        </Popover>
      </div>
      <div className="trace-zoom">
        {(
          [
            [Plus, 'Zoom in', 2],
            [Minus, 'Zoom out', 0.5],
            [Maximize, 'Fit route', 0],
          ] as const
        ).map(([Icon, label, factor]) => (
          <Button
            key={label}
            variant="ghost"
            size="icon"
            aria-label={label}
            title={label}
            disabled={factor === 2 ? scale === 8 : scale === 1}
            onClick={() => zoom(factor)}
          >
            <Icon />
          </Button>
        ))}
      </div>
      <span className="trace-map-note">
        {!cursor
          ? 'No GPS at this point'
          : scale > 1
            ? 'Drag to pan · Tap to select'
            : baseMap.mapShown
              ? '© IGN · ' + units.unit
              : 'GPS track · ' + units.unit}
      </span>
      <span className="trace-compass" aria-hidden="true">
        N
        <svg width="14" height="18" viewBox="0 0 14 18">
          <path fill="currentColor" d="M7 0 14 18 7 14 0 18Z" />
        </svg>
      </span>
    </>
  );
}
