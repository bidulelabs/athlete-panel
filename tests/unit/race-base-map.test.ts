import { readFileSync } from 'node:fs';
import { PHASE_PRODUCTION_SERVER } from 'next/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RacePoint } from '@athlete-panel/contracts';
import nextConfig, { contentSecurityPolicy, securityHeaders } from '../../apps/web/next.config';
import {
  baseMapHost,
  baseMapLayer,
  baseMapTiles,
  closestTileZoom,
  maximumTileZoom,
  maximumTilesPerSide,
  reliefLayer,
  tilePixels,
  tileUrl,
} from '../../plugins/activity-records/public/shared';
import {
  mercatorY,
  routeCoordinates,
  routeViewSize,
} from '../../plugins/race-analysis/presentation';

const pointsAt = (positions: [number, number][]): RacePoint[] =>
  positions.map(([latitude, longitude], index) => ({
    latitude,
    longitude,
    elevationMeters: 0,
    distanceMeters: index * 100,
    slopePercent: 0,
    segment: 0,
  }));
const loop = (diameterKilometres: number, count = 200) => {
  const radius = diameterKilometres / 2 / 111.195;
  return pointsAt(
    Array.from({ length: count }, (_, index) => {
      const angle = (2 * Math.PI * index) / count;
      return [
        45 + radius * Math.cos(angle),
        6 + (radius * Math.sin(angle)) / Math.cos((45 * Math.PI) / 180),
      ];
    }),
  );
};
const worldPixel = (latitude: number, longitude: number, zoom: number) => ({
  x: ((longitude + 180) / 360) * tilePixels * 2 ** zoom,
  y:
    ((1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2) * tilePixels * 2 ** zoom,
});
const columnsAndRows = (tiles: ReturnType<typeof baseMapTiles>) => ({
  columns: new Set(tiles.map((tile) => tile.column)).size,
  rows: new Set(tiles.map((tile) => tile.row)).size,
});

describe('Web Mercator projection', () => {
  it('puts the equator at zero and stretches higher latitudes', () => {
    expect(mercatorY(0)).toBe(0);
    expect(mercatorY(45)).toBeCloseTo((Math.asinh(1) * 180) / Math.PI, 9);
    expect(mercatorY(-45)).toBeCloseTo(-mercatorY(45), 9);
    expect(mercatorY(46) - mercatorY(45)).toBeGreaterThan(1);
  });
  it('stretches latitude the way the tiles do', () => {
    const route = routeCoordinates(
      pointsAt([
        [45, 6],
        [46, 7],
      ]),
    );
    const width = Math.abs(route[1]!.x - route[0]!.x),
      height = Math.abs(route[1]!.y - route[0]!.y);
    expect(height).toBeCloseTo(260, 6);
    expect(width / height).toBeCloseTo(1 / (mercatorY(46) - mercatorY(45)), 6);
  });
});

describe('base map tiles', () => {
  it('uses the highest zoom for a short route and covers the whole drawing', () => {
    const points = pointsAt([
      [45.19, 5.72],
      [45.2, 5.74],
    ]);
    const tiles = baseMapTiles(points);
    expect(tiles[0]!.zoom).toBe(13);
    const first = worldPixel(45.19, 5.72, 13);
    expect(tiles).toContainEqual(
      expect.objectContaining({
        column: Math.floor(first.x / tilePixels),
        row: Math.floor(first.y / tilePixels),
      }),
    );
    expect(Math.min(...tiles.map((tile) => tile.x))).toBeLessThanOrEqual(0);
    expect(Math.min(...tiles.map((tile) => tile.y))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((tile) => tile.x + tile.size))).toBeGreaterThanOrEqual(
      routeViewSize,
    );
    expect(Math.max(...tiles.map((tile) => tile.y + tile.size))).toBeGreaterThanOrEqual(
      routeViewSize,
    );
  });
  it('lowers the zoom until at most four tiles span each side', () => {
    const marathon = baseMapTiles(loop(13.4));
    expect(marathon[0]!.zoom).toBe(12);
    const ultra = baseMapTiles(loop(55));
    expect(ultra[0]!.zoom).toBeLessThan(12);
    expect(ultra[0]!.zoom).toBeGreaterThan(5);
    for (const tiles of [marathon, ultra]) {
      const { columns, rows } = columnsAndRows(tiles);
      expect(columns).toBeLessThanOrEqual(maximumTilesPerSide);
      expect(rows).toBeLessThanOrEqual(maximumTilesPerSide);
      expect(tiles).toHaveLength(columns * rows);
    }
  });
  it('lands every route point on its own pixel of the tile mosaic', () => {
    const points = loop(13.4);
    const coordinates = routeCoordinates(points);
    const tiles = baseMapTiles(points);
    for (const index of [0, 37, 100, 163]) {
      const { x, y } = coordinates[index]!;
      const tile = tiles.find(
        (candidate) =>
          x >= candidate.x &&
          x < candidate.x + candidate.size &&
          y >= candidate.y &&
          y < candidate.y + candidate.size,
      )!;
      const expected = worldPixel(points[index]!.latitude, points[index]!.longitude, tile.zoom);
      expect(((x - tile.x) / tile.size) * tilePixels).toBeCloseTo(
        expected.x - tile.column * tilePixels,
        6,
      );
      expect(((y - tile.y) / tile.size) * tilePixels).toBeCloseTo(
        expected.y - tile.row * tilePixels,
        6,
      );
    }
  });
  it('leaves out tiles beyond the grid for a route over the antimeridian', () => {
    const tiles = baseMapTiles(
      pointsAt([
        [0, 179.99],
        [0.01, -179.99],
      ]),
    );
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(tile.column).toBeGreaterThanOrEqual(0);
      expect(tile.column).toBeLessThan(2 ** tile.zoom);
    }
  });
  it('has no tile for a course north of the map grid', () => {
    expect(
      baseMapTiles(
        pointsAt([
          [86, 6],
          [86.01, 6.1],
        ]),
      ),
    ).toEqual([]);
  });
  it('keeps tiles square and edge to edge', () => {
    const tiles = baseMapTiles(loop(13.4));
    const left = tiles.find(
      (tile) => tile.column === tiles[0]!.column && tile.row === tiles[0]!.row,
    )!;
    const right = tiles.find((tile) => tile.column === left.column + 1 && tile.row === left.row)!;
    const below = tiles.find((tile) => tile.column === left.column && tile.row === left.row + 1)!;
    expect(right.x).toBeCloseTo(left.x + left.size, 9);
    expect(below.y).toBeCloseTo(left.y + left.size, 9);
  });
  it('fills a tile address into the configured URL', () => {
    expect(tileUrl(baseMapLayer, { zoom: 12, column: 2113, row: 1470, x: 0, y: 0, size: 1 })).toBe(
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX=12&TILEROW=1470&TILECOL=2113',
    );
    expect(baseMapHost).toBe('data.geopf.fr');
  });
  it('fills a tile address into the relief shading URL on the same host', () => {
    const url = tileUrl(reliefLayer, { zoom: 12, column: 2113, row: 1470, x: 0, y: 0, size: 1 });
    expect(url).toBe(
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW&STYLE=estompage_grayscale&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX=12&TILEROW=1470&TILECOL=2113',
    );
    expect(new URL(url).host).toBe(baseMapHost);
  });
  it('never asks the relief layer for a zoom above the 15 it publishes', () => {
    expect(maximumTileZoom).toBeLessThanOrEqual(15);
    expect(closestTileZoom).toBeLessThanOrEqual(15);
  });
  it('asks for finer tiles once a reader has zoomed into part of the route', () => {
    // Scaling one picture up is a blurred picture. A window into a route is asked for again
    // at the zoom that matches it, and never finer than four tiles across.
    const route = loop(13.4);
    const whole = baseMapTiles(route);
    const close = baseMapTiles(route, { x: 120, y: 120, size: routeViewSize / 8 });
    expect(close[0]!.zoom).toBeGreaterThan(whole[0]!.zoom);
    expect(close[0]!.zoom).toBeLessThanOrEqual(closestTileZoom);
    expect(new Set(close.map((tile) => tile.column)).size).toBeLessThanOrEqual(4);
    expect(new Set(close.map((tile) => tile.row)).size).toBeLessThanOrEqual(4);
  });
});

describe('shipped ingress', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defers Caddy response headers so upstream app headers are overwritten without duplicates', () => {
    const caddyfile = readFileSync('Caddyfile', 'utf8');
    const headerBlock = caddyfile.match(/header\s*\{([\s\S]*?)\}/)?.[1];
    expect(headerBlock).toBeDefined();
    expect(headerBlock).toMatch(/^\s*defer\s*$/m);
    expect(headerBlock).toContain('X-Content-Type-Options nosniff');
    expect(headerBlock).toContain('Referrer-Policy same-origin');
    expect(headerBlock).toContain('X-Frame-Options DENY');
    expect(headerBlock).toContain('Strict-Transport-Security "max-age=31536000"');
  });

  it('lets images load from the tile host and nowhere else', () => {
    const policy = readFileSync('Caddyfile', 'utf8').match(
      /Content-Security-Policy "([^"]+)"/,
    )![1]!;
    expect(policy.split('; ')).toContain(`img-src 'self' blob: https://${baseMapHost}`);
    expect(policy).toContain("default-src 'self'");
  });

  it('emits baseline security headers and the Caddyfile CSP from Next.js in production', async () => {
    const caddyPolicy = readFileSync('Caddyfile', 'utf8').match(
      /Content-Security-Policy "([^"]+)"/,
    )![1]!;
    vi.stubEnv('NODE_ENV', 'production');
    const config = await nextConfig(PHASE_PRODUCTION_SERVER);
    const rules = await config.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe('/(.*)');
    const byKey = new Map(rules[0]!.headers.map((header) => [header.key, header.value]));
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('Referrer-Policy')).toBe('same-origin');
    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.has('Strict-Transport-Security')).toBe(false);
    expect(byKey.get('Content-Security-Policy')).toBe(caddyPolicy);
    expect(byKey.get('Content-Security-Policy')!.split('; ')).toContain(
      `img-src 'self' blob: https://${baseMapHost}`,
    );
    expect(byKey.get('Content-Security-Policy')).not.toContain("'unsafe-eval'");
    expect(securityHeaders('production')).toEqual(rules[0]!.headers);
  });

  it('keeps unsafe-eval disabled for unrecognized and missing environment settings', () => {
    vi.stubEnv('NODE_ENV', undefined);
    expect(contentSecurityPolicy()).not.toContain("'unsafe-eval'");
    expect(contentSecurityPolicy('preview')).not.toContain("'unsafe-eval'");
  });

  it('keeps CSP active in development while allowing unsafe-eval for Fast Refresh', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const config = await nextConfig(PHASE_PRODUCTION_SERVER);
    const rules = await config.headers!();
    const byKey = new Map(rules[0]!.headers.map((header) => [header.key, header.value]));
    const devPolicy = byKey.get('Content-Security-Policy')!;
    expect(devPolicy).toBe(contentSecurityPolicy('development'));
    expect(devPolicy.split('; ')).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(devPolicy.split('; ')).toContain(`img-src 'self' blob: https://${baseMapHost}`);
    expect(devPolicy.split('; ')).toContain("default-src 'self'");
    expect(devPolicy.split('; ')).toContain("frame-ancestors 'none'");
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('Referrer-Policy')).toBe('same-origin');
    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.has('Strict-Transport-Security')).toBe(false);
  });
});
