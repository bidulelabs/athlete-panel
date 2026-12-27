import { recordingTime } from '../activity-records/public/shared';
import { Decoder, Stream } from '@garmin/fitsdk';
import { dateSchema, sportGroup, sportTypeLabel } from '@athlete-panel/contracts';
import { assert } from '../../packages/host/src/errors';
import { formatDateInTimeZone } from '../training/public/shared';
import { activityExternalId, type ImportedActivity } from './normalize';

export const FIT_LIMIT_BYTES = 25 * 1024 * 1024;

type Session = {
  startTime?: unknown;
  sport?: unknown;
  subSport?: unknown;
  totalTimerTime?: unknown;
  totalElapsedTime?: unknown;
  avgPower?: unknown;
  totalDistance?: unknown;
  totalAscent?: unknown;
  totalDescent?: unknown;
  avgHeartRate?: unknown;
  maxHeartRate?: unknown;
};

/** FIT `sport` / `sub_sport` strings mapped to the pinned sport catalog. */
const FIT_SPORTS: Record<string, string> = {
  'running/treadmill': 'treadmill_running',
  'running/trail': 'trail_running',
  'running/track': 'track_running',
  'running/indoorRunning': 'indoor_running',
  running: 'running',
  'cycling/indoorCycling': 'indoor_cycling',
  'cycling/virtualActivity': 'virtual_ride',
  'cycling/mountain': 'mountain_biking',
  'cycling/gravelCycling': 'gravel_cycling',
  'cycling/road': 'road_biking',
  cycling: 'cycling',
  'swimming/lapSwimming': 'lap_swimming',
  'swimming/openWater': 'open_water_swimming',
  swimming: 'swimming',
  'training/strengthTraining': 'strength_training',
  'training/yoga': 'yoga',
  'training/pilates': 'pilates',
  training: 'indoor_cardio',
  fitnessEquipment: 'fitness_equipment',
  'fitnessEquipment/indoorRowing': 'indoor_rowing',
  'fitnessEquipment/elliptical': 'elliptical',
  walking: 'walking',
  hiking: 'hiking',
  mountaineering: 'mountaineering',
  rowing: 'rowing_v2',
  crossCountrySkiing: 'cross_country_skiing_ws',
  alpineSkiing: 'resort_skiing',
  snowboarding: 'resort_snowboarding',
  rockClimbing: 'rock_climbing',
  multisport: 'multi_sport',
};

function fitSport(sport: unknown, subSport: unknown) {
  const base = typeof sport === 'string' ? sport : '';
  const key = FIT_SPORTS[`${base}/${String(subSport)}`] ?? FIT_SPORTS[base];
  const group = key ? sportGroup(key)?.typeKey : undefined;
  if (!key || !group)
    return { sport: 'other', sportSubgroup: null, sportResolution: 'unresolved' as const };
  return {
    sport: group,
    sportSubgroup: group === key ? null : key,
    sportResolution: 'resolved' as const,
  };
}

function amount(value: unknown, maximum: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum
    ? value
    : null;
}
function epochSeconds(value: unknown): number | null {
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  // FIT local_date_time values are seconds since 1989-12-31T00:00:00.
  if (typeof value === 'number' && Number.isFinite(value)) return value + 631065600;
  return null;
}

/** UTC offset of the watch, to the quarter hour. Null when missing or beyond any time zone. */
function utcOffsetSeconds(utc: number | null, local: number | null) {
  if (utc === null || local === null) return null;
  const offset = Math.round((local - utc) / 900) * 900;
  return Math.abs(offset) <= 14 * 3600 ? offset : null;
}

function offsetTimestamp(start: number, offsetSeconds: number | null) {
  if (offsetSeconds === null) return new Date(start * 1000).toISOString();
  const local = new Date((start + offsetSeconds) * 1000).toISOString().slice(0, 19);
  const minutes = Math.abs(offsetSeconds / 60);
  const sign = offsetSeconds < 0 ? '-' : '+';
  return `${local}${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Summary of a single-session FIT file. Records and GPS points are not stored. */
export function parseFitActivity(
  bytes: Uint8Array,
  athleteTimeZone: string,
  accountId: string,
): ImportedActivity {
  const decoder = new Decoder(Stream.fromBuffer(Buffer.from(bytes)));
  assert(
    decoder.isFIT() && decoder.checkIntegrity(),
    'invalid_fit',
    'This FIT file is incomplete or damaged. Export it again from the COROS app.',
  );
  const { messages, errors } = decoder.read({
    applyScaleAndOffset: true,
    convertDateTimesToDates: true,
    convertTypesToStrings: true,
    includeUnknownData: false,
    mergeHeartRates: false,
  });
  assert(!errors.length, 'invalid_fit', 'This FIT file could not be decoded completely.');
  const sessions = (messages.sessionMesgs ?? []) as Session[];
  assert(sessions.length >= 1, 'invalid_fit', 'This FIT file contains no recorded activity.');
  const session = sessions[0]!;
  const start = epochSeconds(session.startTime);
  assert(start, 'invalid_fit', 'This FIT file has no start time.');
  const activity = (messages.activityMesgs ?? [])[0] as
    { timestamp?: unknown; localTimestamp?: unknown } | undefined;
  const offset = utcOffsetSeconds(
    epochSeconds(activity?.timestamp),
    epochSeconds(activity?.localTimestamp),
  );
  const startedAt = offsetTimestamp(start, offset);
  const localDate = dateSchema.parse(
    offset === null
      ? formatDateInTimeZone(new Date(start * 1000), athleteTimeZone)
      : startedAt.slice(0, 10),
  );
  const sport =
    sessions.length > 1
      ? { sport: 'multi_sport', sportSubgroup: null, sportResolution: 'resolved' as const }
      : fitSport(session.sport, session.subSport);
  const total = (field: keyof Session, maximum: number) => {
    const values = sessions.map((item) => amount(item[field], maximum));
    return values.every((value) => value === null)
      ? null
      : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  };
  // Session totals cannot establish the time between multi-sport legs.
  const timer = total('totalTimerTime', 1e7);
  const elapsed = total('totalElapsedTime', 1e7);
  const averagePowerWatts = sessions.length === 1 ? amount(session.avgPower, 4000) : null;
  return {
    provider: 'coros',
    externalId: activityExternalId(start),
    title: sportTypeLabel(sport.sportSubgroup ?? sport.sport),
    ...sport,
    startedAt,
    localDate,
    dateSource: offset === null ? 'inferred' : 'provider',
    durationSeconds: timer ?? elapsed,
    ...(sessions.length === 1 && recordingTime(elapsed, timer, averagePowerWatts)),
    ...(averagePowerWatts !== null && { averagePowerWatts }),
    distanceMeters: total('totalDistance', 1e8),
    elevationMeters: total('totalAscent', 1e5),
    elevationLossMeters: total('totalDescent', 1e5),
    averageHeartRateBpm: sessions.length === 1 ? amount(session.avgHeartRate, 260) : null,
    maxHeartRateBpm:
      Math.max(0, ...sessions.map((item) => amount(item.maxHeartRate, 260) ?? 0)) || null,
    provenance: { sourceAccountId: accountId, source: 'fit' },
  };
}
