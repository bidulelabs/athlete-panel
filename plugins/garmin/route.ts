import { knownNumber, object } from './normalize';

type RoutePoint = {
  latitude: number;
  longitude: number;
  elevation: number | null;
  time: number | null;
};

const signedNumber = (value: unknown) =>
  typeof value === 'number' || (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value))
    ? Number(value)
    : NaN;

function routePoint(value: unknown): RoutePoint | null {
  const point = object(value);
  const latitude = signedNumber(point.lat);
  const longitude = signedNumber(point.lon);
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return null;
  const altitude = signedNumber(point.altitude);
  return {
    latitude,
    longitude,
    elevation: Number.isFinite(altitude) ? altitude : null,
    time: knownNumber(point.time, 8.64e15),
  };
}

export function garminRouteGpx(payload: unknown) {
  const polyline = object(object(payload).geoPolylineDTO).polyline;
  const points = (Array.isArray(polyline) ? polyline : []).flatMap(
    (value) => routePoint(value) ?? [],
  );
  if (points.length < 2) return null;
  const timed = points.every((point) => point.time !== null);
  const lines = points.map((point) => {
    const elevation = point.elevation === null ? '' : `<ele>${point.elevation.toFixed(3)}</ele>`;
    const time = timed ? `<time>${new Date(point.time!).toISOString()}</time>` : '';
    return `<trkpt lat="${point.latitude.toFixed(8)}" lon="${point.longitude.toFixed(8)}">${elevation}${time}</trkpt>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Athlete Panel" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${lines.join('')}</trkseg></trk></gpx>`;
}
