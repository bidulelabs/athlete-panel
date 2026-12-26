'use client';

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button, Modal } from '@athlete-panel/ui';
import type { ActivityTrack } from '@athlete-panel/contracts';
import { routeCoordinates, routeViewSize, wholeMap, type MapWindow } from './base-map';
import { BaseMapControl, BaseMapTiles, useBaseMap } from './base-map-view';
import { routeIndexAt } from './track-presentation';

const travelled = (metres: number, units: string) =>
  units === 'imperial'
    ? `${(metres / 1609.344).toFixed(1)} mi`
    : `${(metres / 1000).toFixed(1)} km`;

/** How far in a reader may go: past this a route is a line through an empty square. */
const closestWindow = routeViewSize / 48;
const zoomStep = 1.6;

/** Holding a square window inside the drawing, so panning can never lose the route entirely. */
function holdWindow(window: MapWindow): MapWindow {
  const size = Math.min(routeViewSize, Math.max(closestWindow, window.size));
  const room = routeViewSize - size;
  const hold = (value: number) => Math.max(Math.min(value, room + size / 2), -size / 2);
  return { x: hold(window.x), y: hold(window.y), size };
}

/**
 * Zooming a square window about a point of it, given as fractions across and down the window.
 */
function zoomWindow(window: MapWindow, factor: number, across = 0.5, down = 0.5): MapWindow {
  const size = window.size * factor;
  return holdWindow({
    x: window.x + (window.size - size) * across,
    y: window.y + (window.size - size) * down,
    size,
  });
}

type RouteProps = {
  track: ActivityTrack;
  cursorDistanceMeters: number | null;
  /** Which route points the window picks out, as indices into the route. */
  framed: readonly number[];
  window: MapWindow;
  onWindow: (window: MapWindow) => void;
  label: string;
};

/** The route points a window picks out, as indices: what the map can actually highlight. */
export function framedRoutePoints(
  route: readonly { distanceMeters: number }[],
  selection: { fromMeters: number; toMeters: number } | null,
) {
  if (!selection) return [];
  const inside: number[] = [];
  route.forEach((point, index) => {
    if (point.distanceMeters >= selection.fromMeters && point.distanceMeters <= selection.toMeters)
      inside.push(index);
  });
  return inside;
}

/**
 * The route drawn in its own square, with the window a reader has zoomed to.
 *
 * Panning and zooming move the view box rather than the line, so the route, the dot and the
 * tiles stay in one coordinate space and never drift apart.
 */
function RoutePicture({
  track,
  cursorDistanceMeters,
  framed,
  window,
  onWindow,
  label,
}: RouteProps) {
  const route = useMemo(() => track.route ?? [], [track.route]);
  const baseMap = useBaseMap(route, window);
  const coordinates = useMemo(() => routeCoordinates(route), [route]);
  const picture = useRef<SVGSVGElement>(null);
  const dragFrom = useRef<{ x: number; y: number } | null>(null);
  const cursorIndex = routeIndexAt(track.route, cursorDistanceMeters);
  const line = coordinates
    .map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join('');
  const stretch = framed.map((index) => coordinates[index]).filter((point) => point !== undefined);
  const dot = cursorIndex === null ? null : coordinates[cursorIndex];
  // Everything drawn keeps its weight on screen however far the window has zoomed in.
  const weight = window.size / routeViewSize;

  const placeIn = (event: ReactPointerEvent | ReactMouseEvent) => {
    const box = picture.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return { across: 0.5, down: 0.5 };
    return {
      across: (event.clientX - box.left) / box.width,
      down: (event.clientY - box.top) / box.height,
    };
  };

  return (
    <div className="track-map-picture">
      <svg
        ref={picture}
        viewBox={`${window.x} ${window.y} ${window.size} ${window.size}`}
        role="img"
        aria-label={label}
        onPointerDown={(event) => {
          dragFrom.current = { x: event.clientX, y: event.clientY };
          picture.current?.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const from = dragFrom.current;
          const box = picture.current?.getBoundingClientRect();
          if (!from || !box?.width) return;
          const across = ((event.clientX - from.x) / box.width) * window.size;
          const down = ((event.clientY - from.y) / box.height) * window.size;
          dragFrom.current = { x: event.clientX, y: event.clientY };
          onWindow(holdWindow({ ...window, x: window.x - across, y: window.y - down }));
        }}
        onPointerUp={() => {
          dragFrom.current = null;
        }}
        onPointerCancel={() => {
          dragFrom.current = null;
        }}
        onDoubleClick={(event) => {
          const place = placeIn(event);
          onWindow(zoomWindow(window, 1 / zoomStep, place.across, place.down));
        }}
      >
        <BaseMapTiles baseMap={baseMap} />
        {baseMap.mapShown && (
          <path className="track-route-casing" d={line} strokeWidth={6 * weight} />
        )}
        <path className="track-route" d={line} strokeWidth={3 * weight} />
        {stretch.length > 1 && (
          <path
            className="track-route-framed"
            strokeWidth={4 * weight}
            d={stretch
              .map(
                (point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
              )
              .join('')}
          />
        )}
        {dot && (
          <circle
            className="track-route-dot"
            cx={dot.x}
            cy={dot.y}
            r={5 * weight}
            strokeWidth={2 * weight}
          />
        )}
      </svg>
      <div className="track-map-tools">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Zoom in"
          onClick={() => onWindow(zoomWindow(window, 1 / zoomStep))}
        >
          +
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Zoom out"
          onClick={() => onWindow(zoomWindow(window, zoomStep))}
        >
          −
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Fit the whole route"
          disabled={
            // Panning is allowed at full size, so a full-size window can still be off-centre.
            window.size === wholeMap.size && window.x === wholeMap.x && window.y === wholeMap.y
          }
          onClick={() => onWindow(wholeMap)}
        >
          ⤢
        </Button>
      </div>
      <BaseMapControl baseMap={baseMap} />
    </div>
  );
}

/**
 * The route the recording followed, with a dot where the chart's cursor is.
 *
 * The dot is placed by how far the rider had travelled, not by which sample it is: that is the
 * one measure the recording and the stored route agree on, and it keeps the dot in the right
 * place even where the route was written with points of its own. The picture zooms and pans,
 * and opens full size, because a two-hundred-kilometre loop in a thumbnail is a scribble.
 */
export function TrackMap({
  track,
  cursorDistanceMeters,
  selection,
  units,
}: {
  track: ActivityTrack;
  cursorDistanceMeters: number | null;
  selection: { fromMeters: number; toMeters: number } | null;
  units: string;
}) {
  const route = track.route ?? [];
  const [window, setWindow] = useState<MapWindow>(wholeMap);
  const [full, setFull] = useState<MapWindow | null>(null);
  const openFull = useCallback(() => setFull(window), [window]);
  const length = travelled(route.at(-1)?.distanceMeters ?? 0, units);
  const label = `The route of this activity, ${length} long`;
  // The route is sampled and thinned on its own, so a short window can fall between two of
  // its points. Fewer than two is no stretch to draw, and the rest must not be dimmed to
  // highlight a line that will not appear: the dimming and the line answer to one count.
  const framed = framedRoutePoints(route, selection);
  if (route.length < 2) return null;
  return (
    <figure className="track-map" data-framed={framed.length > 1}>
      <figcaption>
        <span className="track-map-badge">Route · {length}</span>
        <Button type="button" variant="outline" size="sm" onClick={openFull}>
          Open full size
        </Button>
      </figcaption>
      <RoutePicture
        track={track}
        cursorDistanceMeters={cursorDistanceMeters}
        framed={framed}
        window={window}
        onWindow={setWindow}
        label={label}
      />
      <p className="form-footnote">
        {cursorDistanceMeters !== null
          ? 'The dot follows the chart cursor.'
          : 'Hover the chart to move a dot along the route.'}{' '}
        Drag to move the map, double-click or use + and − to zoom.
      </p>
      <Modal
        open={full !== null}
        onClose={() => setFull(null)}
        title="Route"
        description={label}
        wide
        className="track-map-modal"
      >
        {full !== null && (
          <RoutePicture
            track={track}
            cursorDistanceMeters={cursorDistanceMeters}
            framed={framed}
            window={full}
            onWindow={setFull}
            label={label}
          />
        )}
      </Modal>
    </figure>
  );
}
