import { XMLParser } from 'fast-xml-parser';

/**
 * The positions of a stored route, read back off its GPX.
 *
 * Deliberately narrower than the race-analysis course parser, which also validates an uploaded
 * file, refuses multisport sessions and reads FIT. This one reads a GPX this application wrote
 * itself, for drawing a line and placing a dot on it, so an unreadable file is nothing to report
 * to anybody: the chart simply appears without its map.
 */
export type TrackPoint = {
  latitude: number;
  longitude: number;
  elevationMeters: number | null;
};

const coordinate = (value: unknown, limit: number): number | null => {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) <= limit ? parsed : null;
};

const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function readTrackPoints(gpx: string): TrackPoint[] {
  let root: Record<string, unknown>;
  try {
    root = asObject(
      new XMLParser({
        ignoreAttributes: false,
        removeNSPrefix: true,
        parseTagValue: false,
        processEntities: false,
        isArray: (name) => ['trk', 'trkseg', 'trkpt'].includes(name),
      }).parse(gpx),
    );
  } catch {
    return [];
  }
  const points: TrackPoint[] = [];
  for (const track of asArray(asObject(root.gpx).trk))
    for (const segment of asArray(asObject(track).trkseg))
      for (const raw of asArray(asObject(segment).trkpt)) {
        const point = asObject(raw);
        const latitude = coordinate(point['@_lat'], 90);
        const longitude = coordinate(point['@_lon'], 180);
        if (latitude === null || longitude === null) continue;
        points.push({ latitude, longitude, elevationMeters: coordinate(point.ele, 10_000) });
      }
  return points;
}

/**
 * At most `budget` points of a line, keeping the first and the last so the shape still closes.
 * Drawing forty thousand points into one small figure costs far more than it shows.
 */
export function thinLine<T>(points: readonly T[], budget: number): T[] {
  if (points.length <= budget) return [...points];
  const stride = (points.length - 1) / (budget - 1);
  return Array.from(
    { length: budget },
    (_, index) => points[Math.min(points.length - 1, Math.round(index * stride))]!,
  );
}
