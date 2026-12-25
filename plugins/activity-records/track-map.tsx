'use client';

import { useMemo } from 'react';
import type { ActivityTrack } from '@athlete-panel/contracts';
import { routeCoordinates, routeViewSize } from './base-map';
import { BaseMapControl, BaseMapCredit, BaseMapTiles, useBaseMap } from './base-map-view';
import { routeIndexAt } from './track-presentation';

const travelled = (metres: number, units: string) =>
  units === 'imperial'
    ? `${(metres / 1609.344).toFixed(1)} mi`
    : `${(metres / 1000).toFixed(1)} km`;

/**
 * The route the recording followed, with a dot where the chart's cursor is.
 *
 * The dot is placed by how far the rider had travelled, not by which sample it is: that is the
 * one measure the recording and the stored route agree on, and it keeps the dot in the right
 * place even where the route was written with points of its own.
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
  const baseMap = useBaseMap(route);
  const coordinates = useMemo(() => routeCoordinates(route), [route]);
  const cursorIndex = routeIndexAt(track.route, cursorDistanceMeters);
  const line = coordinates
    .map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join('');
  const framed = selection
    ? coordinates.filter((_, index) => {
        const metres = route[index]?.distanceMeters ?? 0;
        return metres >= selection.fromMeters && metres <= selection.toMeters;
      })
    : [];
  const dot = cursorIndex === null ? null : coordinates[cursorIndex];
  if (route.length < 2) return null;
  return (
    <figure className="track-map" data-framed={framed.length > 1}>
      <figcaption>
        <span className="track-map-badge">
          Route · {travelled(route.at(-1)?.distanceMeters ?? 0, units)}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${routeViewSize} ${routeViewSize}`}
        role="img"
        aria-label={`The route of this activity, ${travelled(route.at(-1)?.distanceMeters ?? 0, units)} long`}
      >
        <BaseMapTiles baseMap={baseMap} />
        {baseMap.mapShown && <path className="track-route-casing" d={line} />}
        <path className="track-route" d={line} />
        {framed.length > 1 && (
          <path
            className="track-route-framed"
            d={framed
              .map(
                (point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
              )
              .join('')}
          />
        )}
        {dot && <circle className="track-route-dot" cx={dot.x} cy={dot.y} r="5" />}
      </svg>
      <p className="form-footnote">
        {dot
          ? 'The dot follows the chart cursor.'
          : 'Hover the chart to move a dot along the route.'}
      </p>
      <BaseMapControl baseMap={baseMap} />
      <BaseMapCredit baseMap={baseMap} />
    </figure>
  );
}
