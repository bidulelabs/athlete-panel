import type { RacePoint } from '@athlete-panel/contracts';
import { projectRoute, routeViewSize } from './presentation';

export const baseMapLayer = {
  name: 'Plan IGN v2',
  tileUrl:
    'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
  attribution: '© IGN',
  licenceName: 'Licence Ouverte',
  licenceUrl: 'https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_PLAN-IGN',
};
export const baseMapHost = new URL(baseMapLayer.tileUrl).host;
export const reliefLayer = {
  name: 'relief shading',
  tileUrl:
    'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW&STYLE=estompage_grayscale&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
  opacity: 0.6,
};

export const maximumTileZoom = 13;
export const maximumTilesPerSide = 4;
export const tilePixels = 256;

export type BaseMapTile = {
  zoom: number;
  column: number;
  row: number;
  x: number;
  y: number;
  size: number;
};

export function tileUrl(layer: { tileUrl: string }, tile: BaseMapTile) {
  return layer.tileUrl
    .replace('{z}', String(tile.zoom))
    .replace('{x}', String(tile.column))
    .replace('{y}', String(tile.row));
}

export function baseMapTiles(points: RacePoint[]): BaseMapTile[] {
  const { centerX, centerY, scale } = projectRoute(points);
  const halfView = routeViewSize / 2 / scale;
  const indexesAt = (center: number, zoom: number) => {
    const tileDegrees = 360 / 2 ** zoom;
    const first = Math.floor((center - halfView + 180) / tileDegrees);
    const last = Math.floor((center + halfView + 180) / tileDegrees);
    return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  };
  let zoom = maximumTileZoom;
  while (
    zoom > 0 &&
    (indexesAt(centerX, zoom).length > maximumTilesPerSide ||
      indexesAt(centerY, zoom).length > maximumTilesPerSide)
  )
    zoom -= 1;
  const tileDegrees = 360 / 2 ** zoom;
  const viewPosition = (index: number, center: number) =>
    routeViewSize / 2 + (index * tileDegrees - 180 - center) * scale;
  const inGrid = (index: number) => index >= 0 && index < 2 ** zoom;
  return indexesAt(centerY, zoom)
    .filter(inGrid)
    .flatMap((row) =>
      indexesAt(centerX, zoom)
        .filter(inGrid)
        .map((column) => ({
          zoom,
          column,
          row,
          x: viewPosition(column, centerX),
          y: viewPosition(row, centerY),
          size: tileDegrees * scale,
        })),
    );
}
