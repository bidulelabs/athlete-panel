import { Decoder, Stream } from '@garmin/fitsdk';
import { raceFileLimit } from '@athlete-panel/contracts';
import { IgpsportError } from './transport';

/** A ride at 1 Hz stays well inside this; longer recordings are thinned, never refused. */
const MAX_ROUTE_POINTS = 60_000;
const MAX_MESSAGES = 400_000;

export type FitTrackPoint = {
  latitude: number;
  longitude: number;
  elevation: number | null;
  time: string | null;
};
export type FitFacts = {
  startedAt: string;
  /** Present when the device recorded its own UTC offset, so the calendar day is the rider's. */
  localDate: string | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  elevationMeters: number | null;
  elevationLossMeters: number | null;
  averageHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  averagePowerWatts: number | null;
  normalizedPowerWatts: number | null;
  trainingStressScore: number | null;
  intensityFactor: number | null;
  sport: string | null;
  subSport: string | null;
  deviceName: string | null;
  /** Identity written by the recording device, used to detect a re-exported duplicate. */
  fileIdentity: string | null;
  points: FitTrackPoint[];
};

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function number(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value >= 0 && value <= maximum ? value : null;
}

function text(value: unknown, limit = 100): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  return trimmed ? trimmed.slice(0, limit) : null;
}

function instant(value: unknown): Date | null {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
  const year = value.getUTCFullYear();
  return year >= 1990 && year <= 2100 ? value : null;
}

/**
 * FIT stores a local date-time alongside the UTC timestamp. Their difference is
 * the device's offset, which gives the rider's own calendar day without
 * guessing from the athlete profile timezone.
 */
function localDateFromOffset(startedAt: Date, activity: Record<string, unknown>): string | null {
  const utc = instant(activity.timestamp);
  const local = instant(activity.localTimestamp);
  if (!utc || !local) return null;
  const offsetMs = local.getTime() - utc.getTime();
  // Real offsets stay inside ±14 h and land on a quarter hour.
  if (Math.abs(offsetMs) > 14 * 3600_000 || offsetMs % 900_000 !== 0) return null;
  return new Date(startedAt.getTime() + offsetMs).toISOString().slice(0, 10);
}

function decode(bytes: Uint8Array) {
  const decoder = new Decoder(Stream.fromBuffer(Buffer.from(bytes)));
  if (!decoder.isFIT() || !decoder.checkIntegrity())
    throw new IgpsportError(
      'invalid_payload',
      'This iGPSPORT ride file is incomplete or damaged. Export it again.',
    );
  let count = 0;
  let overflow = false;
  const result = decoder.read({
    applyScaleAndOffset: true,
    convertDateTimesToDates: true,
    convertTypesToStrings: true,
    includeUnknownData: false,
    mergeHeartRates: false,
    mesgListener: () => {
      if (++count > MAX_MESSAGES) {
        overflow = true;
        throw new Error('too many messages');
      }
    },
  });
  if (overflow)
    throw new IgpsportError('invalid_payload', 'This iGPSPORT ride file has too many records.');
  if (result.errors.length)
    throw new IgpsportError(
      'invalid_payload',
      'This iGPSPORT ride file could not be decoded completely.',
    );
  return result;
}

function routePoints(records: unknown[]): FitTrackPoint[] {
  const positioned: FitTrackPoint[] = [];
  for (const raw of records) {
    const record = object(raw);
    const lat = record.positionLat;
    const lon = record.positionLong;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    // Semicircles: 2^31 semicircles make 180 degrees.
    const latitude = (lat * 180) / 2 ** 31;
    const longitude = (lon * 180) / 2 ** 31;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0)
    )
      continue;
    const elevation =
      typeof record.enhancedAltitude === 'number'
        ? record.enhancedAltitude
        : typeof record.altitude === 'number'
          ? record.altitude
          : null;
    const time = instant(record.timestamp);
    positioned.push({
      latitude,
      longitude,
      elevation:
        elevation !== null && Number.isFinite(elevation) && elevation > -12_000 && elevation < 10_000
          ? elevation
          : null,
      time: time ? time.toISOString() : null,
    });
  }
  if (positioned.length <= MAX_ROUTE_POINTS) return positioned;
  const stride = Math.ceil(positioned.length / MAX_ROUTE_POINTS);
  const thinned = positioned.filter((_, index) => index % stride === 0);
  const last = positioned.at(-1)!;
  if (thinned.at(-1) !== last) thinned.push(last);
  return thinned;
}

export function trackGpx(points: readonly FitTrackPoint[]): string | null {
  if (points.length < 2) return null;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Athlete Panel" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>',
  ];
  for (const point of points) {
    const elevation = point.elevation === null ? '' : `<ele>${point.elevation.toFixed(3)}</ele>`;
    const time = point.time === null ? '' : `<time>${point.time}</time>`;
    xml.push(
      `<trkpt lat="${point.latitude.toFixed(8)}" lon="${point.longitude.toFixed(8)}">${elevation}${time}</trkpt>`,
    );
  }
  xml.push('</trkseg></trk></gpx>');
  const gpx = xml.join('');
  // The route is a bonus. An oversized track is dropped, never a reason to lose the ride.
  return Buffer.byteLength(gpx) <= raceFileLimit ? gpx : null;
}

export function readFitFacts(bytes: Uint8Array): FitFacts {
  const result = decode(bytes);
  const messages = object(result.messages);
  const sessions = Array.isArray(messages.sessionMesgs) ? messages.sessionMesgs : [];
  if (sessions.length > 1)
    throw new IgpsportError(
      'invalid_payload',
      'This iGPSPORT file holds more than one session. Import each effort separately.',
    );
  const session = object(sessions[0]);
  const fileId = object(Array.isArray(messages.fileIdMesgs) ? messages.fileIdMesgs[0] : undefined);
  const activity = object(
    Array.isArray(messages.activityMesgs) ? messages.activityMesgs[0] : undefined,
  );
  const startedAt =
    instant(session.startTime) ?? instant(activity.timestamp) ?? instant(fileId.timeCreated);
  if (!startedAt)
    throw new IgpsportError(
      'invalid_payload',
      'This iGPSPORT ride file has no usable start time.',
    );
  const records = Array.isArray(messages.recordMesgs) ? messages.recordMesgs : [];
  const manufacturer = text(fileId.manufacturer, 60);
  const product = text(fileId.productName ?? fileId.garminProduct ?? fileId.product, 60);
  const serial = number(fileId.serialNumber);
  const created = instant(fileId.timeCreated);
  return {
    startedAt: startedAt.toISOString(),
    localDate: localDateFromOffset(startedAt, activity),
    durationSeconds:
      number(session.totalElapsedTime, 30 * 86_400) ?? number(session.totalTimerTime, 30 * 86_400),
    distanceMeters: number(session.totalDistance, 100_000_000),
    elevationMeters: number(session.totalAscent, 100_000),
    elevationLossMeters: number(session.totalDescent, 100_000),
    averageHeartRateBpm: number(session.avgHeartRate, 300),
    maxHeartRateBpm: number(session.maxHeartRate, 300),
    averagePowerWatts: number(session.avgPower, 4000),
    normalizedPowerWatts: number(session.normalizedPower, 4000),
    trainingStressScore: number(session.trainingStressScore, 2000),
    intensityFactor: number(session.intensityFactor, 5),
    sport: text(session.sport, 60),
    subSport: text(session.subSport, 60),
    deviceName: [manufacturer, product].filter(Boolean).join(' ').trim() || null,
    fileIdentity: serial !== null && created ? `${serial}:${created.toISOString()}` : null,
    points: routePoints(records),
  };
}
