import { Decoder, Stream } from '@garmin/fitsdk';
import {
  maxCadenceRpm,
  maxHeartRateBpm,
  maxLapCount,
  maxPowerWatts,
  maxRecordedSamples,
  maxSpeedMps,
  powerSampleSecondsSteps,
  raceFileLimit,
} from '@athlete-panel/contracts';
import { commonGap } from '../activity-records/public/shared';
import { IgpsportError } from './transport';

/** A ride at 1 Hz stays well inside this; longer recordings are thinned, never refused. */
const MAX_ROUTE_POINTS = 60_000;
const MAX_MESSAGES = 400_000;
/**
 * FIT counts seconds from 1989-12-31T00:00:00Z. The SDK turns a `dateTime` field
 * into a Date but leaves a `localDateTime` field as this raw count, so the local
 * timestamp has to be converted here. Asserted in the unit tests.
 */
const FIT_EPOCH_MS = 631_065_600_000;

/** Manufacturer names the FIT profile spells in lower case. */
const manufacturerLabels: Record<string, string> = { igpsport: 'iGPSPORT' };

export type FitTrackPoint = {
  latitude: number;
  longitude: number;
  elevation: number | null;
  time: string | null;
};
/**
 * The recording itself, on an even grid of `sampleSeconds` from the session start. Every series
 * is one value per slot, or null when the device recorded nothing of that kind at all; a null
 * *inside* a series is a slot the sensor said nothing about, which a reader draws as a break.
 * [ADR 065](../../docs/decisions/065-recorded-activity-streams.md)
 */
export type FitSampleStream = {
  /** One of `powerSampleSecondsSteps`: the only widths the power store's thinning steps through. */
  sampleSeconds: (typeof powerSampleSecondsSteps)[number];
  watts: (number | null)[];
  distanceMeters: (number | null)[] | null;
  heartRateBpm: (number | null)[] | null;
  cadenceRpm: (number | null)[] | null;
  speedMps: (number | null)[] | null;
  lapIndex: (number | null)[] | null;
  elevationMeters: (number | null)[] | null;
};

export type FitFacts = {
  startedAt: string;
  /** Present when the device recorded its own UTC offset, so the calendar day is the rider's. */
  localDate: string | null;
  durationSeconds: number | null;
  elapsedSeconds: number | null;
  timerSeconds: number | null;
  exactSampleGrid: boolean;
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
  /** Identity of the recording, used to detect the same ride arriving by the other route. */
  fileIdentity: string;
  points: FitTrackPoint[];
  /** Null when the recording holds too few readings to say anything about the session. */
  samples: FitSampleStream | null;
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
  const trimmed = value.trim().replace(/\p{Cc}/gu, '');
  return trimmed ? trimmed.slice(0, limit) : null;
}

function instant(value: unknown): Date | null {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
  const year = value.getUTCFullYear();
  return year >= 1990 && year <= 2100 ? value : null;
}

/**
 * The activity message carries both the UTC timestamp and the same moment in the
 * device's local time. Their difference is the device's own UTC offset, which gives
 * the rider's calendar day without guessing from the athlete profile timezone.
 */
export function localDateFromActivity(
  startedAt: Date,
  activity: Record<string, unknown>,
): string | null {
  const utc = instant(activity.timestamp);
  const local = activity.localTimestamp;
  if (!utc || typeof local !== 'number' || !Number.isFinite(local)) return null;
  const offsetMs = local * 1000 + FIT_EPOCH_MS - utc.getTime();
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
        // The decoder collects a listener error instead of propagating it, so the
        // flag above is what stops the import.
        throw new Error('message limit reached');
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

/** Metres above sea level, preferring the enhanced field, within a plausible range. */
function elevationOf(record: Record<string, unknown>): number | null {
  const raw =
    typeof record.enhancedAltitude === 'number'
      ? record.enhancedAltitude
      : typeof record.altitude === 'number'
        ? record.altitude
        : null;
  if (raw === null || !Number.isFinite(raw) || raw <= -12_000 || raw >= 10_000) return null;
  return raw;
}

/** One positioned record, or null when it carries no usable position. */
function trackPoint(raw: unknown): FitTrackPoint | null {
  const record = object(raw);
  const lat = record.positionLat;
  const lon = record.positionLong;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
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
    return null;
  const time = instant(record.timestamp);
  return {
    latitude,
    longitude,
    elevation: elevationOf(record),
    time: time ? time.toISOString() : null,
  };
}

function routePoints(records: unknown[]): FitTrackPoint[] {
  const positioned: FitTrackPoint[] = [];
  for (const raw of records) {
    const point = trackPoint(raw);
    if (point) positioned.push(point);
  }
  if (positioned.length <= MAX_ROUTE_POINTS) return positioned;
  const stride = Math.ceil(positioned.length / MAX_ROUTE_POINTS);
  const thinned = positioned.filter((_, index) => index % stride === 0);
  const last = positioned.at(-1)!;
  if (thinned.at(-1) !== last) thinned.push(last);
  return thinned;
}

/**
 * A reading the device actually took, or null. The SDK leaves an invalid field undefined, and
 * an absent field is a sensor that said nothing — never a zero. Heart rate starts at one beat
 * for that reason: a head unit writes nought when the strap drops out, and nought beats is not
 * a measurement. Cadence and speed do start at nought, which is a rider coasting or stopped.
 */
function reading(value: unknown, maximum: number, minimum = 0): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value >= minimum && value <= maximum ? value : null;
}

/** The moment each lap ended, in order, so a record can be told which lap it fell in. */
function lapEnds(laps: readonly unknown[]): number[] {
  const ends = laps
    .map((raw) => instant(object(raw).timestamp)?.getTime())
    .filter((value): value is number => value !== undefined)
    .sort((a, b) => a - b);
  return ends.slice(0, maxLapCount);
}

type RecordReading = {
  second: number;
  watts: number | null;
  distanceMeters: number | null;
  heartRateBpm: number | null;
  cadenceRpm: number | null;
  speedMps: number | null;
  lapIndex: number | null;
  elevationMeters: number | null;
};

function recordReading(
  raw: unknown,
  startedAt: Date,
  ends: readonly number[],
): RecordReading | null {
  const record = object(raw);
  const time = instant(record.timestamp);
  if (!time) return null;
  const second = Math.round((time.getTime() - startedAt.getTime()) / 1000);
  // A record stamped before the session started belongs to no slot of this recording.
  if (second < 0) return null;
  const at = time.getTime();
  let lap = 0;
  while (lap < ends.length && at > ends[lap]!) lap++;
  return {
    second,
    watts: reading(record.power, maxPowerWatts),
    distanceMeters: reading(record.distance, 100_000_000),
    // A dropped strap reads as nought on the wire, which is not a heart rate.
    heartRateBpm: reading(record.heartRate, maxHeartRateBpm, 1),
    cadenceRpm: reading(record.cadence, maxCadenceRpm),
    speedMps: reading(
      typeof record.enhancedSpeed === 'number' ? record.enhancedSpeed : record.speed,
      maxSpeedMps,
    ),
    // A record written after the last lap closed still belongs to it: there is no later lap
    // for it to name, and inventing one would put a sample in a lap that never ran.
    lapIndex: ends.length ? Math.min(lap, ends.length - 1) : null,
    // The altimeter reading, bounded the same way the route's own elevation is.
    elevationMeters: elevationOf(record),
  };
}

/** The continuous series of a recording, in the order the grid below fills them. */
const seriesOrder = [
  'watts',
  'distanceMeters',
  'heartRateBpm',
  'cadenceRpm',
  'speedMps',
  'elevationMeters',
] as const;
type SeriesKey = (typeof seriesOrder)[number];

/**
 * The slot width for a recording sampled every `cadence` seconds: the finest supported step
 * that is no finer than the recording itself, so a slot always holds a reading.
 *
 * Taking the widest step *below* the cadence instead is what a reasonable reading of "preserve
 * the recording" suggests, and it is wrong. A head unit on smart recording samples every three
 * or five seconds; on a two- or four-second grid, every other slot would hold nothing, and an
 * empty slot counts as nought watts in the mean-maximal table — a 3 s recording of a steady
 * 210 W would be read back as 140 W. The grid is therefore never finer than the recording.
 */
function slotSeconds(cadence: number, span: number): (typeof powerSampleSecondsSteps)[number] {
  const widest = powerSampleSecondsSteps.at(-1)!;
  const fits = (step: number) => Math.floor(span / step) + 1 <= maxRecordedSamples;
  const matched = powerSampleSecondsSteps.find((step) => step >= cadence && fits(step));
  if (matched) return matched;
  // Coarser than any supported step — a device recording every ten seconds. The widest grid is
  // the nearest to the recording; a finer one would only store the same readings repeatedly.
  if (cadence > widest) return [...powerSampleSecondsSteps].reverse().find(fits) ?? widest;
  // The recording's own step is supported but the ride is too long for it: lose as little as
  // possible by taking the finest grid the row still holds.
  return powerSampleSecondsSteps.find(fits) ?? widest;
}

/**
 * Fills a slot the device wrote no record for with the reading still in force, and leaves every
 * other empty slot a dropout.
 *
 * Three cases have to be told apart, and only the first may be filled:
 *
 * - **No record in the slot.** A device recording every ten seconds has no eight-second step to
 *   sit on, so some slots get no record at all while the sensors were working throughout. The
 *   reading in force is what was true then, and leaving a gap would destroy a measurement. It is
 *   carried for at most `dropoutSlots` — three times the recording's own cadence, never less
 *   than two slots — after which the recording has genuinely stopped speaking.
 * - **A record whose sensor said nothing.** The strap dropped out while the device kept writing
 *   records. That is a real dropout and is never filled: carrying a heart rate across it would
 *   invent beats nobody measured, which is the one thing these series must not do.
 * - **After such a dropout.** The held reading is stale, so it is forgotten rather than
 *   resurrected into the slots that follow.
 */
function carryForward(
  series: readonly (number | null)[],
  hasRecord: readonly boolean[],
  dropoutSlots: number,
): (number | null)[] {
  let held: number | null = null;
  let since = 0;
  return series.map((value, slot) => {
    if (value !== null) {
      held = value;
      since = 0;
      return value;
    }
    // The device spoke and this sensor did not: a dropout, and the held reading is now stale.
    if (hasRecord[slot]) {
      held = null;
      return null;
    }
    return ++since <= dropoutSlots ? held : null;
  });
}

/**
 * The recording as even slots from the session start, each series one value per slot.
 *
 * A slot holding several readings takes their mean, so no reading is silently dropped; a
 * cumulative distance takes the last reading in the slot instead, being a position rather than
 * a rate. A series that holds no reading at all is returned as null — the device carried no such
 * sensor — which is a different thing from a series of nulls, where the sensor was there and
 * dropped out. Only the watts are optional in the other direction: a ride recorded without a
 * power meter still has a shape worth drawing, so the stream is kept as long as any series
 * says something.
 */
type Buckets = {
  sum: Record<SeriesKey, Float64Array>;
  count: Record<SeriesKey, Int32Array>;
  /** The furthest distance reached in the slot, distance being a position rather than a rate. */
  distance: Float64Array;
  /** The lap the slot's first record fell in. */
  lap: (number | null)[];
  /** Whether the device wrote any record at all in the slot. */
  hasRecord: boolean[];
};

/** Totals each slot's readings, so a slot holding several of them can take their mean. */
function accumulate(
  readings: readonly RecordReading[],
  slots: number,
  sampleSeconds: number,
): Buckets {
  const series = <T>(make: () => T) =>
    Object.fromEntries(seriesOrder.map((key) => [key, make()])) as Record<SeriesKey, T>;
  const buckets: Buckets = {
    sum: series(() => new Float64Array(slots)),
    count: series(() => new Int32Array(slots)),
    distance: new Float64Array(slots),
    lap: Array.from({ length: slots }, () => null),
    hasRecord: Array.from({ length: slots }, () => false),
  };
  for (const entry of readings) {
    const slot = Math.min(slots - 1, Math.floor(entry.second / sampleSeconds));
    buckets.hasRecord[slot] = true;
    for (const key of seriesOrder) {
      const value = entry[key];
      if (value === null) continue;
      const sum = buckets.sum[key];
      const count = buckets.count[key];
      sum[slot] = (sum[slot] ?? 0) + value;
      count[slot] = (count[slot] ?? 0) + 1;
    }
    if (entry.distanceMeters !== null) buckets.distance[slot] = entry.distanceMeters;
    if (entry.lapIndex !== null && buckets.lap[slot] === null) buckets.lap[slot] = entry.lapIndex;
  }
  return buckets;
}

/** One series read back off the buckets, or null when the recording carried no such sensor. */
function seriesFrom(
  buckets: Buckets,
  key: SeriesKey,
  decimals: number,
  dropoutSlots: number,
): (number | null)[] | null {
  const count = buckets.count[key];
  const sum = buckets.sum[key];
  if (!count.some((value) => value > 0)) return null;
  const raw = Array.from({ length: count.length }, (_, slot) => {
    const taken = count[slot] ?? 0;
    if (!taken) return null;
    if (key === 'distanceMeters') return buckets.distance[slot] ?? null;
    const mean = (sum[slot] ?? 0) / taken;
    return decimals ? Number(mean.toFixed(decimals)) : Math.round(mean);
  });
  return carryForward(raw, buckets.hasRecord, dropoutSlots);
}

/**
 * The recording as even slots from the session start, each series one value per slot.
 *
 * A slot holding several readings takes their mean, so no reading is silently dropped; a
 * cumulative distance takes the furthest reading in the slot instead, being a position rather
 * than a rate. A series that holds no reading at all is returned as null — the device carried no
 * such sensor — which is a different thing from a series of nulls, where the sensor was there and
 * dropped out. Only the watts are optional in the other direction: a ride recorded without a
 * power meter still has a shape worth drawing, so the stream is kept as long as any series
 * says something.
 */
export function sampleStream(
  records: readonly unknown[],
  startedAt: Date,
  laps: readonly unknown[],
): FitSampleStream | null {
  const ends = lapEnds(laps);
  const readings: RecordReading[] = [];
  for (const raw of records) {
    const entry = recordReading(raw, startedAt, ends);
    if (entry) readings.push(entry);
  }
  if (readings.length < 2) return null;
  readings.sort((a, b) => a.second - b.second);
  const span = readings[readings.length - 1]!.second;
  const cadence = commonGap(readings.map((entry) => entry.second));
  const sampleSeconds = slotSeconds(cadence, span);
  const slots = Math.min(maxRecordedSamples, Math.floor(span / sampleSeconds) + 1);
  if (slots < 2) return null;
  const buckets = accumulate(readings, slots, sampleSeconds);
  const dropoutSlots = Math.max(2, Math.ceil((3 * cadence) / sampleSeconds));
  const watts = seriesFrom(buckets, 'watts', 0, dropoutSlots);
  const stream: FitSampleStream = {
    sampleSeconds,
    watts: watts ?? Array.from({ length: slots }, () => null),
    distanceMeters: seriesFrom(buckets, 'distanceMeters', 1, dropoutSlots),
    heartRateBpm: seriesFrom(buckets, 'heartRateBpm', 0, dropoutSlots),
    cadenceRpm: seriesFrom(buckets, 'cadenceRpm', 0, dropoutSlots),
    speedMps: seriesFrom(buckets, 'speedMps', 2, dropoutSlots),
    elevationMeters: seriesFrom(buckets, 'elevationMeters', 1, dropoutSlots),
    // A lap covers every slot until the next one begins, so it is carried the whole way.
    lapIndex: buckets.lap.some((value) => value !== null)
      ? carryForward(buckets.lap, [], slots)
      : null,
  };
  const anything =
    watts ??
    stream.distanceMeters ??
    stream.heartRateBpm ??
    stream.cadenceRpm ??
    stream.speedMps ??
    stream.elevationMeters;
  return anything ? stream : null;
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

function deviceLabel(fileId: Record<string, unknown>): string | null {
  const manufacturer = text(fileId.manufacturer, 60);
  const product = text(fileId.productName ?? fileId.garminProduct ?? fileId.product, 60);
  const label = manufacturer ? (manufacturerLabels[manufacturer] ?? manufacturer) : null;
  return [label, product].filter(Boolean).join(' ').trim() || null;
}

/**
 * Identity of the recording rather than of the bytes. The device writes its serial
 * number and the moment it created the file, which both copies of one ride carry:
 * the original downloaded from the account and the original copied over USB. A file
 * without a serial number falls back to the recording's start instant, which one
 * device cannot repeat.
 */
function fileIdentity(fileId: Record<string, unknown>, startedAt: Date): string {
  const serial = number(fileId.serialNumber);
  const created = instant(fileId.timeCreated);
  return serial !== null && created
    ? `device:${serial}:${created.toISOString()}`
    : `start:${startedAt.toISOString()}`;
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
  if (!sessions.length)
    throw new IgpsportError(
      'invalid_payload',
      'This file records no session, so it is not a ride. Choose a file from the computer’s iGPSPORT/Activities folder.',
    );
  const session = object(sessions[0]);
  const fileId = object(Array.isArray(messages.fileIdMesgs) ? messages.fileIdMesgs[0] : undefined);
  const activity = object(
    Array.isArray(messages.activityMesgs) ? messages.activityMesgs[0] : undefined,
  );
  const startedAt = instant(session.startTime) ?? instant(session.timestamp);
  if (!startedAt)
    throw new IgpsportError('invalid_payload', 'This iGPSPORT ride file has no usable start time.');
  const records = Array.isArray(messages.recordMesgs) ? messages.recordMesgs : [];
  const elapsedSeconds = number(session.totalElapsedTime, 30 * 86_400);
  const timerSeconds = number(session.totalTimerTime, 30 * 86_400);
  const laps = Array.isArray(messages.lapMesgs) ? messages.lapMesgs : [];
  const samples = sampleStream(records, startedAt, laps);
  // A chart can hide a gap by carrying a reading forward or averaging duplicates.
  // Keep the original timestamps as the authority for one-second effort boundaries.
  const exactSampleGrid =
    !!instant(session.startTime) &&
    samples?.sampleSeconds === 1 &&
    records.length === samples.watts.length &&
    records.every(
      (record, i) =>
        instant(object(record).timestamp)?.getTime() === startedAt.getTime() + i * 1000,
    );
  return {
    startedAt: startedAt.toISOString(),
    localDate: localDateFromActivity(startedAt, activity),
    durationSeconds: elapsedSeconds ?? timerSeconds,
    elapsedSeconds,
    timerSeconds,
    exactSampleGrid,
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
    deviceName: deviceLabel(fileId),
    fileIdentity: fileIdentity(fileId, startedAt),
    points: routePoints(records),
    samples,
  };
}
