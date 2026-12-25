import {
  lapProfilePoints,
  maxRoutePoints,
  maxTrackPoints,
  type ActivityTrack,
  type TrackLap,
  type TrackSeries,
  type TrackSeriesKey,
} from '@athlete-panel/contracts';
import { operationContracts } from '@athlete-panel/contracts';
import { readSnapshot } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { loadProfile } from '../../instance/services';
import { readPowerStream } from './power-repository';
import { readActivityRoute } from './imported-activities';
import { groundDistance } from './track-elevation';
import { readTrackPoints, thinLine, type TrackPoint } from './track-points';
import { powerBounds, zoneNumber } from '../training/public/shared';

/** The stored recording, as `readPowerStream` returns it. */
export type StoredStream = {
  startedAt: string;
  sampleSeconds: number;
  watts: number[];
  distanceMeters: (number | null)[] | null;
  heartRateBpm: (number | null)[] | null;
  cadenceRpm: (number | null)[] | null;
  speedMps: (number | null)[] | null;
  lapIndex: (number | null)[] | null;
  elevationMeters: (number | null)[] | null;
};

const powerBinWatts = 25;
const cadenceBinRpm = 10;

const measured = (series: readonly (number | null)[]) =>
  series.filter((value): value is number => value !== null);

/**
 * Thins a series onto the drawing grid, keeping a dropout a dropout.
 *
 * A bucket averages what was measured in it, exactly as the store's own thinning does, so the
 * line a reader sees is the recording at a coarser scale rather than a sample of it. A bucket
 * that was entirely dropout stays null, because a chart must draw a break there.
 */
function toGrid(
  series: readonly (number | null)[],
  points: number,
  decimals: number,
): (number | null)[] {
  if (series.length <= points) return [...series];
  const stride = series.length / points;
  return Array.from({ length: points }, (_, index) => {
    const bucket = measured(
      series.slice(Math.floor(index * stride), Math.floor((index + 1) * stride)),
    );
    if (!bucket.length) return null;
    const mean = bucket.reduce((sum, value) => sum + value, 0) / bucket.length;
    return decimals ? Number(mean.toFixed(decimals)) : Math.round(mean);
  });
}

/**
 * One series as the chart reads it. Every figure beside the line — average, minimum, maximum,
 * and how long the sensor was quiet — is measured over the whole recording rather than over the
 * drawn points, so zooming the drawing never moves a number.
 */
function seriesFrom(
  key: TrackSeriesKey,
  full: readonly (number | null)[],
  sampleSeconds: number,
  points: number,
  decimals: number,
): TrackSeries {
  const readings = measured(full);
  const round = (value: number) => Number(value.toFixed(decimals));
  return {
    key,
    values: toGrid(full, points, decimals),
    average: readings.length
      ? round(readings.reduce((sum, value) => sum + value, 0) / readings.length)
      : null,
    minimum: readings.length ? round(Math.min(...readings)) : null,
    maximum: readings.length ? round(Math.max(...readings)) : null,
    recordedSeconds: readings.length * sampleSeconds,
    dropoutSeconds: (full.length - readings.length) * sampleSeconds,
  };
}

/** Runs of slots a predicate holds over, as stretches of the recording. */
function spansWhere(
  length: number,
  holds: (index: number) => boolean,
  sampleSeconds: number,
  ends: (index: number) => boolean = () => false,
) {
  const spans: { fromSeconds: number; toSeconds: number }[] = [];
  let from: number | null = null;
  const close = (index: number) => {
    if (from === null) return;
    spans.push({ fromSeconds: from * sampleSeconds, toSeconds: index * sampleSeconds });
    from = null;
  };
  for (let index = 0; index < length; index += 1) {
    if (ends(index)) close(index);
    else if (holds(index)) from ??= index;
    else close(index);
  }
  close(length);
  // A single missed sample is not worth a band; it is already a break in the line.
  return spans.filter((span) => span.toSeconds - span.fromSeconds >= 2 * sampleSeconds);
}

/**
 * The slots the recording never covered.
 *
 * A rider who stops at a junction and stops the head unit with them leaves every series empty
 * at once. That is the recording pausing, not a sensor failing, and the reader must not be
 * told a strap came loose: it is already a break in every line. A recording carrying only one
 * series that can be empty cannot tell the two apart, so it reports no pause at all.
 */
function pausedSlots(stream: StoredStream) {
  // Distance is not in this list. It is stored as an odometer of plain numbers, so a gap in it
  // reads as nought rather than as nothing, and asking it about a pause would answer never.
  const carried = [
    stream.heartRateBpm,
    stream.cadenceRpm,
    stream.speedMps,
    stream.elevationMeters,
  ].filter((series): series is (number | null)[] => series !== null);
  const paused = new Set<number>();
  if (carried.length < 2) return paused;
  for (let index = 0; index < stream.watts.length; index += 1) {
    // Watts being recorded is the rider still turning the pedals. Whatever went quiet, the
    // recording did not stop, and saying it did would hide a real sensor failure.
    if ((stream.watts[index] ?? 0) > 0) continue;
    if (carried.every((series) => (series[index] ?? null) === null)) paused.add(index);
  }
  return paused;
}

/**
 * The odometer, never going backwards.
 *
 * Distance is kept as plain numbers, so a slot the recording never covered is written as a
 * nought rather than as nothing. Read literally that is the start line again, in the middle of
 * a ride: the distance axis folds back on itself, a lap spanning the stop measures a negative
 * distance, and the far end of a zoom window reads as its near end. The furthest the rider had
 * actually travelled stands until they travel further.
 */
function odometer(series: readonly (number | null)[]) {
  let furthest = 0;
  return series.map((value) => (furthest = Math.max(furthest, value ?? 0)));
}

/** The stretches a sensor said nothing over while the recording went on, for the hatched bands. */
function dropoutsOf(
  key: TrackSeriesKey,
  full: readonly (number | null)[],
  sampleSeconds: number,
  paused: ReadonlySet<number>,
) {
  return spansWhere(
    full.length,
    (index) => full[index] === null,
    sampleSeconds,
    (index) => paused.has(index),
  ).map((span) => ({ key, ...span }));
}

/** A rider is moving once the ground is going past; below that they are standing at a light. */
const movingSpeedMps = 0.5;

/**
 * Seconds the recording measured movement.
 *
 * The elapsed seconds of a ride include every stop, which is why a distance divided by them
 * reads slower than the ride felt. This is the other half of that story, and null when the
 * recording carried no speed to read it from.
 */
function movingSecondsOf(stream: StoredStream) {
  if (!stream.speedMps) return null;
  const moving = stream.speedMps.filter(
    (value) => value !== null && value >= movingSpeedMps,
  ).length;
  return moving * stream.sampleSeconds;
}

/** A metre of altimeter wobble is not a metre climbed, and a long shallow climb still is. */
const elevationNoiseMeters = 1;

/**
 * The metres climbed over a stretch of recording.
 *
 * Summing every positive step would count the altimeter's own jitter as climbing; ignoring
 * every step under a metre would count a long shallow ramp as flat, since a rider going up at
 * four metres a second on seven percent gains a third of a metre a second. So the reading is
 * carried against the lowest point since the last gain, and a rise is counted once it clears
 * the noise — which is what every head unit does, under one name or another.
 */
function elevationGain(series: readonly (number | null)[]) {
  const readings = measured(series);
  if (readings.length < 2) return null;
  let gain = 0;
  let floor = readings[0]!;
  for (const reading of readings) {
    if (reading > floor + elevationNoiseMeters) {
      gain += reading - floor;
      floor = reading;
    } else if (reading < floor) floor = reading;
  }
  return Math.round(gain);
}

/** Where a stretch ended against where it started, which is what names a climb or a descent. */
function elevationChange(series: readonly (number | null)[]) {
  const readings = measured(series);
  if (readings.length < 2) return null;
  return Math.round(readings.at(-1)! - readings[0]!);
}

const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const rounded = (value: number | null, decimals = 1) =>
  value === null ? null : Number(value.toFixed(decimals));

/**
 * The shape of a lap's ground, evenly sampled.
 *
 * A thumbnail of the climb says what an average gradient cannot: one steady drag, or two walls
 * with a valley between them. Sampled rather than averaged, because a lap's shape is what is
 * wanted, and null where the lap has too little elevation to draw a shape from.
 */
function lapProfile(elevations: readonly (number | null)[]) {
  const readings = measured(elevations);
  if (readings.length < 2) return null;
  return Array.from({ length: lapProfilePoints }, (_, point) => {
    const at = (point / (lapProfilePoints - 1)) * (readings.length - 1);
    return Number(readings[Math.round(at)]!.toFixed(1));
  });
}

/** One row per lap the device marked, measured over the samples that fall in it. */
function lapsOf(
  stream: StoredStream,
  travelled: readonly number[] | null,
  measuredPower: boolean,
): TrackLap[] {
  const { lapIndex, sampleSeconds } = stream;
  if (!lapIndex) return [];
  const numbers = [...new Set(measured(lapIndex))].sort((a, b) => a - b);
  return numbers.map((lap, position) => {
    const slots = lapIndex.flatMap((value, index) => (value === lap ? [index] : []));
    const at = (series: readonly (number | null)[] | null) =>
      series ? measured(slots.map((index) => series[index] ?? null)) : [];
    const distances = at(travelled);
    const speeds = at(stream.speedMps);
    const heartRates = at(stream.heartRateBpm);
    const elevations = slots.map((index) => stream.elevationMeters?.[index] ?? null);
    const watts = slots.map((index) => stream.watts[index] ?? null);
    return {
      number: position + 1,
      seconds: slots.length * sampleSeconds,
      distanceMeters: distances.length >= 2 ? Math.round(distances.at(-1)! - distances[0]!) : null,
      averageSpeedMps: rounded(mean(speeds), 2),
      maxSpeedMps: speeds.length ? rounded(Math.max(...speeds), 2) : null,
      averageHeartRateBpm: heartRates.length ? Math.round(mean(heartRates)!) : null,
      maxHeartRateBpm: heartRates.length ? Math.max(...heartRates) : null,
      // A recording with no power meter stores a nought a second. Averaging those gives 0 W,
      // which claims a measurement nobody took; the series and the zones already say so.
      averagePowerWatts:
        measuredPower && watts.length ? Math.round(mean(measured(watts)) ?? 0) : null,
      elevationGainMeters: elevationGain(elevations),
      elevationChangeMeters: elevationChange(elevations),
      elevationProfile: lapProfile(elevations),
    };
  });
}

function histogram(readings: readonly number[], binSize: number, sampleSeconds: number) {
  if (!readings.length) return [];
  const highest = Math.max(...readings);
  const bins = Math.min(60, Math.floor(highest / binSize) + 1);
  const seconds = Array.from({ length: bins }, () => 0);
  for (const value of readings) {
    const bin = Math.min(bins - 1, Math.floor(value / binSize));
    seconds[bin] = (seconds[bin] ?? 0) + sampleSeconds;
  }
  return seconds.map((value, index) => ({
    from: index * binSize,
    to: (index + 1) * binSize,
    seconds: value,
  }));
}

/**
 * Time in each power zone, against the bounds the athlete's profile sets. The watts of a stored
 * recording count a dropout as nought the way a power meter does, so "without a reading" here
 * means the samples the recording itself never covered rather than seconds spent coasting.
 */
function powerZonesOf(
  stream: StoredStream,
  profile: { ftpWatts: number | null; powerZonePercentFtp?: readonly number[] },
  measuredPower: boolean,
) {
  if (!measuredPower)
    return { zones: null, reason: 'This ride was imported without a power stream.' };
  const bounds = powerBounds(profile.ftpWatts, profile.powerZonePercentFtp);
  if (!profile.ftpWatts || !bounds.length)
    return {
      zones: null,
      reason: 'Set an FTP in your athlete profile to read this ride in power zones.',
    };
  const secondsPerZone = Array.from({ length: bounds.length + 1 }, () => 0);
  for (const watts of stream.watts) {
    const zone = zoneNumber(watts, bounds);
    if (zone) secondsPerZone[zone - 1] = (secondsPerZone[zone - 1] ?? 0) + stream.sampleSeconds;
  }
  return {
    zones: {
      ftpWatts: profile.ftpWatts,
      upperBoundsWatts: bounds,
      secondsPerZone,
      histogram: histogram(stream.watts, powerBinWatts, stream.sampleSeconds),
      binWatts: powerBinWatts,
      coveredSeconds: stream.watts.length * stream.sampleSeconds,
      withoutReadingSeconds: 0,
    },
    reason: null,
  };
}

function cadenceOf(stream: StoredStream) {
  if (!stream.cadenceRpm) return null;
  const readings = measured(stream.cadenceRpm);
  if (!readings.length) return null;
  const turning = readings.filter((value) => value > 0);
  return {
    histogram: histogram(readings, cadenceBinRpm, stream.sampleSeconds),
    binRpm: cadenceBinRpm,
    averageRpm: turning.length ? Math.round(mean(turning)!) : null,
    coastingSeconds: (readings.length - turning.length) * stream.sampleSeconds,
    coveredSeconds: readings.length * stream.sampleSeconds,
  };
}

/** The route with the distance each point sits at, so a cursor can be placed along it. */
function routeOf(gpx: string | null) {
  if (!gpx) return null;
  const points = readTrackPoints(gpx);
  if (points.length < 2) return null;
  let travelled = 0;
  const measuredPoints = points.map((point: TrackPoint, index: number) => {
    const previous = points[index - 1];
    if (previous) travelled += groundDistance(previous, point);
    return {
      latitude: point.latitude,
      longitude: point.longitude,
      distanceMeters: Math.round(travelled),
    };
  });
  return thinLine(measuredPoints, maxRoutePoints);
}

/**
 * One recording as the activity detail reads it: every series on one grid, the figures beside
 * them measured over the whole recording, and the route placed by distance so the chart cursor
 * can move a dot along it.
 */
export function activityTrackFrom(
  activityId: string,
  stream: StoredStream,
  gpx: string | null,
  profile: { ftpWatts: number | null; powerZonePercentFtp?: readonly number[] },
): ActivityTrack {
  const stored = stream.watts.length;
  const points = Math.min(stored, maxTrackPoints);
  const scale = stored / points;
  const sampleSeconds = stream.sampleSeconds;
  const measuredPower = stream.watts.some((value) => value > 0);
  const travelled = stream.distanceMeters ? odometer(stream.distanceMeters) : null;
  const series: TrackSeries[] = [];
  const dropouts: ActivityTrack['dropouts'] = [];
  const paused = pausedSlots(stream);
  const add = (key: TrackSeriesKey, full: readonly (number | null)[] | null, decimals: number) => {
    if (!full) return;
    series.push(seriesFrom(key, full, sampleSeconds, points, decimals));
    dropouts.push(...dropoutsOf(key, full, sampleSeconds, paused));
  };
  add('speed', stream.speedMps, 2);
  add('heartRate', stream.heartRateBpm, 0);
  add('cadence', stream.cadenceRpm, 0);
  add('power', measuredPower ? stream.watts : null, 0);
  add('elevation', stream.elevationMeters, 1);
  const zones = powerZonesOf(stream, profile, measuredPower);
  return {
    activityId,
    startedAt: stream.startedAt,
    sampleSeconds: sampleSeconds * scale,
    elapsedSeconds: stored * sampleSeconds,
    distanceMeters: travelled ? toGrid(travelled, points, 0) : null,
    series,
    dropouts: dropouts.slice(0, 200),
    pauses: spansWhere(stored, (index) => paused.has(index), sampleSeconds).slice(0, 200),
    movingSeconds: movingSecondsOf(stream),
    laps: lapsOf(stream, travelled, measuredPower),
    route: routeOf(gpx),
    powerZones: zones.zones,
    cadence: cadenceOf(stream),
    powerZonesUnavailable: zones.reason,
  };
}

/**
 * The recording behind one activity, for the owner's own activity detail. Null where the
 * activity has no stored recording at all, which is every activity imported before this
 * existed and every one from a provider that does not yet fill the store: the caller shows the
 * rest of the detail and no chart, rather than an empty one.
 */
export function activityTrack(body: unknown, context: OperationContext) {
  assert(
    context.actor === 'owner' && !context.demoSessionHash,
    'forbidden',
    'Recorded measurements are private.',
    403,
  );
  const { id } = operationContracts['activity-records']['activity-track'].input.parse(body);
  return readSnapshot(async (tx) => {
    const stream = await readPowerStream(tx, id);
    if (!stream) return null;
    const [route, profile] = await Promise.all([readActivityRoute(tx, id), loadProfile(tx)]);
    return activityTrackFrom(id, stream, route?.gpx ?? null, {
      ftpWatts: profile?.ftpWatts ?? null,
      powerZonePercentFtp: profile?.powerZonePercentFtp,
    });
  });
}
