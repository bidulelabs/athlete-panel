'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Checkbox } from '@athlete-panel/ui';
import type { RacePoint } from '@athlete-panel/contracts';
import { baseMapHost, baseMapLayer, baseMapTiles, tileUrl } from './base-map';

const baseMapStorageKey = 'athlete-panel-race-base-map';
const tileOverlap = 0.5;

export function useBaseMap(points: RacePoint[]) {
  const [enabled, setEnabledState] = useState(false);
  useEffect(() => {
    setEnabledState(localStorage.getItem(baseMapStorageKey) === 'on');
  }, []);
  const [tileStatus, setTileStatus] = useState<Record<string, 'loaded' | 'failed'>>({});
  const tiles = useMemo(
    () =>
      enabled
        ? baseMapTiles(points).map((tile) => ({ ...tile, url: tileUrl(baseMapLayer, tile) }))
        : [],
    [enabled, points],
  );
  const statuses = tiles.map((tile) => tileStatus[tile.url]);
  return {
    enabled,
    tiles,
    shown: statuses.includes('loaded'),
    withoutCoverage: tiles.length > 0 && statuses.every((status) => status === 'failed'),
    setEnabled(next: boolean) {
      if (next) localStorage.setItem(baseMapStorageKey, 'on');
      else localStorage.removeItem(baseMapStorageKey);
      setEnabledState(next);
    },
    recordTileStatus(url: string, status: 'loaded' | 'failed') {
      setTileStatus((current) => ({ ...current, [url]: status }));
    },
  };
}
export type BaseMap = ReturnType<typeof useBaseMap>;

export function BaseMapTiles({ baseMap }: { baseMap: BaseMap }) {
  return (
    <g>
      {baseMap.tiles.map((tile) => (
        <image
          key={tile.url}
          href={tile.url}
          x={tile.x}
          y={tile.y}
          width={tile.size + tileOverlap}
          height={tile.size + tileOverlap}
          preserveAspectRatio="none"
          onLoad={() => baseMap.recordTileStatus(tile.url, 'loaded')}
          onError={() => baseMap.recordTileStatus(tile.url, 'failed')}
        />
      ))}
      {baseMap.shown ? (
        <text x="314" y="314" textAnchor="end" className="race-attribution">
          {baseMapLayer.attribution}
        </text>
      ) : null}
    </g>
  );
}

export function BaseMapControl({ baseMap }: { baseMap: BaseMap }) {
  const privacyId = useId();
  return (
    <div className="race-base-map">
      <label className="checkbox-row">
        <Checkbox
          checked={baseMap.enabled}
          aria-describedby={privacyId}
          onCheckedChange={(checked) => baseMap.setEnabled(checked === true)}
        />
        Show the {baseMapLayer.name} base map
      </label>
      <p id={privacyId} className="race-hint">
        Turning this on makes your browser request map tiles from {baseMapHost}. That server
        receives your IP address, your browser’s user agent and the coordinates of each tile, which
        show the area of the course. Nothing is requested while it is off. The choice is kept in
        this browser only.
      </p>
      {baseMap.withoutCoverage ? (
        <p className="race-hint" role="status">
          No map could be loaded from {baseMapHost} for this area, so only the route is shown.
        </p>
      ) : null}
      {baseMap.shown ? (
        <p className="race-hint">
          Map {baseMapLayer.attribution}, {baseMapLayer.name},{' '}
          <a href={baseMapLayer.licenceUrl} target="_blank" rel="noreferrer">
            {baseMapLayer.licenceName}
          </a>
          .
        </p>
      ) : null}
    </div>
  );
}
