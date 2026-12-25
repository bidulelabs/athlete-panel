'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Checkbox } from '@athlete-panel/ui';
import {
  baseMapHost,
  baseMapLayer,
  baseMapTiles,
  reliefLayer,
  tileUrl,
  wholeMap,
  type MapPoint,
  type MapWindow,
} from './base-map';
import './base-map.css';

/**
 * Map tiles are off until the athlete turns them on, and the choice stays in their browser.
 * Turning them on makes that browser tell a public tile server where the ride went, which is
 * nobody's business but theirs: it is asked for plainly, once, beside the control.
 */
// These keys still say "race" because a reader opted in under them before this component moved
// here, and the choice is theirs to keep: renaming the key would silently reset the opt-in to off
// and make them ask for the base map again. One key covers every route, a course and a ride
// recording alike, because the decision is the same one — whether this instance may fetch tiles
// from IGN at all.
const baseMapStorageKey = 'athlete-panel-race-base-map';
const reliefStorageKey = 'athlete-panel-race-relief';
const tileOverlap = 0.5;

export function useBaseMap<T extends MapPoint>(points: readonly T[], window: MapWindow = wholeMap) {
  const [enabled, setEnabledState] = useState(false);
  const [reliefEnabled, setReliefEnabledState] = useState(false);
  useEffect(() => {
    setEnabledState(localStorage.getItem(baseMapStorageKey) === 'on');
    setReliefEnabledState(localStorage.getItem(reliefStorageKey) === 'on');
  }, []);
  const [tileStatus, setTileStatus] = useState<Record<string, 'loaded' | 'failed'>>({});
  const tileAddresses = useMemo(
    () => (enabled ? baseMapTiles(points, window) : []),
    [enabled, points, window],
  );
  const tiles = useMemo(
    () => tileAddresses.map((tile) => ({ ...tile, url: tileUrl(baseMapLayer, tile), opacity: 1 })),
    [tileAddresses],
  );
  const reliefTiles = useMemo(
    () =>
      reliefEnabled
        ? tileAddresses.map((tile) => ({
            ...tile,
            url: tileUrl(reliefLayer, tile),
            opacity: reliefLayer.opacity,
          }))
        : [],
    [reliefEnabled, tileAddresses],
  );
  const statuses = tiles.map((tile) => tileStatus[tile.url]);
  const reliefStatuses = reliefTiles.map((tile) => tileStatus[tile.url]);
  return {
    enabled,
    reliefEnabled,
    tiles: [...tiles, ...reliefTiles],
    loadedTiles: [...tiles, ...reliefTiles].filter((tile) => tileStatus[tile.url] === 'loaded'),
    shown: statuses.includes('loaded'),
    reliefShown: reliefStatuses.includes('loaded'),
    mapShown: statuses.includes('loaded') || reliefStatuses.includes('loaded'),
    withoutCoverage: enabled && statuses.every((status) => status === 'failed'),
    reliefWithoutCoverage:
      reliefTiles.length > 0 && reliefStatuses.every((status) => status === 'failed'),
    setEnabled(next: boolean) {
      if (next) localStorage.setItem(baseMapStorageKey, 'on');
      else localStorage.removeItem(baseMapStorageKey);
      setEnabledState(next);
    },
    setReliefEnabled(next: boolean) {
      if (next) localStorage.setItem(reliefStorageKey, 'on');
      else localStorage.removeItem(reliefStorageKey);
      setReliefEnabledState(next);
    },
    recordTileStatus(url: string, status: 'loaded' | 'failed') {
      setTileStatus((current) => ({ ...current, [url]: status }));
    },
  };
}
export type BaseMap = ReturnType<typeof useBaseMap>;

export function BaseMapTiles({
  baseMap,
  loadedOnly = false,
}: {
  baseMap: BaseMap;
  loadedOnly?: boolean;
}) {
  return (
    <g>
      {(loadedOnly ? baseMap.loadedTiles : baseMap.tiles).map((tile) => (
        <image
          key={tile.url}
          href={tile.url}
          x={tile.x}
          y={tile.y}
          width={tile.size + tileOverlap}
          height={tile.size + tileOverlap}
          preserveAspectRatio="none"
          opacity={tile.opacity}
          onLoad={loadedOnly ? undefined : () => baseMap.recordTileStatus(tile.url, 'loaded')}
          onError={loadedOnly ? undefined : () => baseMap.recordTileStatus(tile.url, 'failed')}
        />
      ))}
      {baseMap.mapShown ? (
        <text x="314" y="314" textAnchor="end" className="base-map-attribution">
          {baseMapLayer.attribution}
        </text>
      ) : null}
    </g>
  );
}

export function BaseMapControl({ baseMap }: { baseMap: BaseMap }) {
  const privacyId = useId();
  return (
    <div className="base-map">
      <label className="checkbox-row">
        <Checkbox
          checked={baseMap.enabled}
          aria-describedby={privacyId}
          onCheckedChange={(checked) => baseMap.setEnabled(checked === true)}
        />
        Show the {baseMapLayer.name} base map
      </label>
      {baseMap.enabled ? (
        <label className="checkbox-row">
          <Checkbox
            checked={baseMap.reliefEnabled}
            aria-describedby={privacyId}
            onCheckedChange={(checked) => baseMap.setReliefEnabled(checked === true)}
          />
          Add {reliefLayer.name}
        </label>
      ) : null}
      <p id={privacyId} className="base-map-hint">
        Turning this on makes your browser request map tiles from {baseMapHost}. That server
        receives your IP address, your browser’s user agent and the coordinates of each tile, which
        show the area of the course. Nothing is requested while it is off. The choice is kept in
        this browser only.
      </p>
      {baseMap.withoutCoverage ? (
        <p className="base-map-hint" role="status">
          {baseMap.reliefShown
            ? `No ${baseMapLayer.name} map could be loaded from ${baseMapHost} for this area.`
            : `No map could be loaded from ${baseMapHost} for this area, so only the route is shown.`}
        </p>
      ) : null}
      {baseMap.reliefWithoutCoverage && !baseMap.withoutCoverage ? (
        <p className="base-map-hint" role="status">
          No {reliefLayer.name} could be loaded from {baseMapHost} for this area.
        </p>
      ) : null}
      <BaseMapCredit baseMap={baseMap} />
    </div>
  );
}

export function BaseMapCredit({ baseMap }: { baseMap: BaseMap }) {
  const shownLayerNames = [
    baseMap.shown ? baseMapLayer.name : null,
    baseMap.reliefShown ? reliefLayer.name : null,
  ].filter((name) => name !== null);
  return baseMap.mapShown ? (
    <p className="base-map-hint">
      Map {baseMapLayer.attribution}, {shownLayerNames.join(' with ')},{' '}
      <a href={baseMapLayer.licenceUrl} target="_blank" rel="noreferrer">
        {baseMapLayer.licenceName}
      </a>
      .
    </p>
  ) : null;
}
