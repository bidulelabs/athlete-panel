/**
 * Placing a recorded line on a map, and the tiles under it.
 *
 * A race course and a ride recorded yesterday are the same problem: a list of positions to fit
 * into a small square, with optional map tiles behind it. This lives beside the stored routes
 * rather than in either reader, so the projection, the tile arithmetic and — above all — what
 * the athlete is told before their browser asks a tile server for anything have one home.
 * [Activity track charts](../../docs/features/activity-track-charts.md)
 */

/** Anything with a position: a race course point, or a point of a stored route. */
export type MapPoint = { latitude: number; longitude: number };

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
/**
 * The finest zoom a reader who has zoomed in may ask for. A whole route keeps to
 * `maximumTileZoom`, which is all the detail a route drawn end to end can show; a window
 * zoomed into one village wants more, and fifteen is the finest the relief layer publishes.
 */
export const closestTileZoom = 15;
export const maximumTilesPerSide = 4;
export const tilePixels = 256;

export const routeViewSize = 320;
const routeDrawingSize = 260;
export function mercatorY(latitude: number) {
  return (Math.asinh(Math.tan((latitude * Math.PI) / 180)) * 180) / Math.PI;
}
export function projectRoute<T extends MapPoint>(points: readonly T[]) {
  let longitude = points[0]?.longitude ?? 0;
  const projected = points.map((p, i) => {
    if (i) longitude += ((p.longitude - points[i - 1]!.longitude + 540) % 360) - 180;
    return { x: longitude, y: -mercatorY(p.latitude) };
  });
  const minX = Math.min(...projected.map((p) => p.x)),
    maxX = Math.max(...projected.map((p) => p.x));
  const minY = Math.min(...projected.map((p) => p.y)),
    maxY = Math.max(...projected.map((p) => p.y));
  return {
    projected,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    scale: routeDrawingSize / Math.max(maxX - minX, maxY - minY, 0.000001),
  };
}
export function routeCoordinates<T extends MapPoint>(points: readonly T[]) {
  const { projected, centerX, centerY, scale } = projectRoute(points);
  return projected.map((p) => ({
    x: routeViewSize / 2 + (p.x - centerX) * scale,
    y: routeViewSize / 2 + (p.y - centerY) * scale,
  }));
}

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
/**
 * The square of the drawing a reader is looking at, in the same coordinates the route is drawn
 * in. The whole drawing when it is left out, which is every caller that cannot be panned.
 */
export type MapWindow = { x: number; y: number; size: number };

export const wholeMap: MapWindow = { x: 0, y: 0, size: routeViewSize };

/**
 * The tiles behind the part of the route on show.
 *
 * Zooming in is not scaling the picture up: the tiles are asked for again at the level that
 * matches the window, so a village stays as sharp at the fifth zoom step as the whole ride was
 * at the first. The tiles keep their place in the drawing's own coordinates, so the SVG's view
 * box does the panning.
 */
export function baseMapTiles<T extends MapPoint>(
  points: readonly T[],
  window: MapWindow = wholeMap,
): BaseMapTile[] {
  const { centerX, centerY, scale } = projectRoute(points);
  const halfView = window.size / 2 / scale;
  const shownX = centerX + (window.x + window.size / 2 - routeViewSize / 2) / scale;
  const shownY = centerY + (window.y + window.size / 2 - routeViewSize / 2) / scale;
  const boundsAt = (center: number, zoom: number) => {
    const tileDegrees = 360 / 2 ** zoom;
    return {
      first: Math.floor((center - halfView + 180) / tileDegrees),
      last: Math.floor((center + halfView + 180) / tileDegrees),
    };
  };
  // Count before building: a zoom too fine for the window spans thousands of tiles, and the
  // loop only wants to know that it is too many.
  const countAt = (center: number, zoom: number) => {
    const { first, last } = boundsAt(center, zoom);
    return last - first + 1;
  };
  const indexesAt = (center: number, zoom: number) => {
    const { first, last } = boundsAt(center, zoom);
    return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  };
  let zoom = window.size < routeViewSize ? closestTileZoom : maximumTileZoom;
  while (
    zoom > 0 &&
    (countAt(shownX, zoom) > maximumTilesPerSide || countAt(shownY, zoom) > maximumTilesPerSide)
  )
    zoom -= 1;
  const tileDegrees = 360 / 2 ** zoom;
  const viewPosition = (index: number, center: number) =>
    routeViewSize / 2 + (index * tileDegrees - 180 - center) * scale;
  const inGrid = (index: number) => index >= 0 && index < 2 ** zoom;
  return indexesAt(shownY, zoom)
    .filter(inGrid)
    .flatMap((row) =>
      indexesAt(shownX, zoom)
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
