import {
  sportGroup,
  sportTypeLabel,
  type Activity,
  type HealthRecord,
} from '@athlete-panel/contracts';
import { CorosError } from './transport';

export type ImportedActivity = Omit<Activity, 'id' | 'revision'>;
export type ImportedHealthRecord = Omit<HealthRecord, 'id' | 'revision'>;
type Row = Record<string, unknown>;

/** COROS sportType codes mapped to the pinned sport catalog (`garmin-activity-types.json`). */
const SPORT_KEYS: Record<number, string> = {
  100: 'running',
  101: 'treadmill_running',
  102: 'trail_running',
  103: 'track_running',
  104: 'hiking',
  105: 'mountaineering',
  106: 'rock_climbing',
  200: 'road_biking',
  201: 'indoor_cycling',
  202: 'e_bike_fitness',
  203: 'gravel_cycling',
  204: 'mountain_biking',
  205: 'e_bike_mountain',
  299: 'cycling',
  300: 'lap_swimming',
  301: 'open_water_swimming',
  400: 'indoor_cardio',
  401: 'indoor_cardio',
  402: 'strength_training',
  500: 'resort_skiing',
  501: 'resort_snowboarding',
  502: 'cross_country_skiing_ws',
  503: 'backcountry_skiing',
  700: 'rowing_v2',
  701: 'indoor_rowing',
  702: 'whitewater_rafting_v2',
  704: 'paddling_v2',
  705: 'windsurfing_v2',
  706: 'windsurfing_v2',
  800: 'indoor_climbing',
  801: 'bouldering',
  802: 'rock_climbing',
  900: 'walking',
  901: 'jump_rope',
  902: 'stair_climbing',
  903: 'elliptical',
  904: 'yoga',
  905: 'pilates',
  906: 'boxing',
  1000: 'badminton',
  1001: 'table_tennis',
  1002: 'basketball',
  1003: 'soccer',
  1004: 'pickleball',
  1005: 'tennis_v2',
  1006: 'paddelball',
  1101: 'inline_skating',
  1200: 'hiit',
  10000: 'multi_sport',
  10001: 'multi_sport',
  10002: 'backcountry_skiing',
  10003: 'rock_climbing',
};

export function corosSport(sportType: number) {
  const key = SPORT_KEYS[sportType];
  const group = key ? sportGroup(key)?.typeKey : undefined;
  if (!key || !group)
    return { sport: 'other', sportSubgroup: null, sportResolution: 'unresolved' as const };
  return {
    sport: group,
    sportSubgroup: group === key ? null : key,
    sportResolution: 'resolved' as const,
  };
}

function row(value: unknown): Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}
function amount(value: unknown, maximum = 1e9): number | null {
  const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= maximum
    ? number
    : null;
}
function positive(value: unknown, maximum?: number) {
  const result = amount(value, maximum);
  return result ? result : null;
}

/** YYYYMMDD (number or string) to YYYY-MM-DD, rejecting impossible dates. */
export function corosDay(value: unknown): string | null {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text)) return null;
  const iso = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const parsed = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}
export function compactDay(isoDate: string) {
  return isoDate.replaceAll('-', '');
}

/** COROS sends time zones as quarter hours east of UTC (8 = UTC+02:00). */
function offsetTimestamp(epochSeconds: number, quarterHours: number | null) {
  if (quarterHours === null || Math.abs(quarterHours) > 56)
    return new Date(epochSeconds * 1000).toISOString();
  const minutes = quarterHours * 15;
  const local = new Date((epochSeconds + minutes * 60) * 1000).toISOString().slice(0, 19);
  const sign = minutes < 0 ? '-' : '+';
  const absolute = Math.abs(minutes);
  return `${local}${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

export function activityExternalId(startEpochSeconds: number) {
  return `coros:${startEpochSeconds}`;
}

/** A FIT file and the API may round the start of one activity differently. */
const START_TOLERANCE_SECONDS = 2;

/** Ids the other source may have given the same activity, nearest start first. */
export function neighbouringExternalIds(externalId: string) {
  const start = Number(externalId.slice('coros:'.length));
  return Array.from({ length: START_TOLERANCE_SECONDS }, (_, index) => index + 1).flatMap(
    (shift) => [activityExternalId(start - shift), activityExternalId(start + shift)],
  );
}

/** One entry of `activity/query` dataList, or null when it cannot be trusted. */
export function normalizeActivity(input: unknown, accountId: string): ImportedActivity | null {
  const item = row(input);
  const start = amount(item.startTime, 4102444800);
  const sportType = amount(item.sportType, 100000);
  const localDate = corosDay(item.date);
  if (!start || sportType === null || !localDate) return null;
  const timezone = typeof item.startTimezone === 'number' ? item.startTimezone : null;
  const sport = corosSport(sportType);
  const name = typeof item.name === 'string' ? item.name.trim().slice(0, 512) : '';
  return {
    provider: 'coros',
    externalId: activityExternalId(start),
    title: name || sportTypeLabel(sport.sportSubgroup ?? sport.sport),
    ...sport,
    startedAt: offsetTimestamp(start, timezone),
    localDate,
    dateSource: timezone === null ? 'inferred' : 'provider',
    durationSeconds: positive(item.workoutTime, 1e7) ?? positive(item.totalTime, 1e7),
    distanceMeters: amount(item.distance, 1e8),
    elevationMeters: amount(item.ascent, 1e5),
    elevationLossMeters: amount(item.descent, 1e5),
    averageHeartRateBpm: positive(item.avgHr, 260),
    provenance: { sourceAccountId: accountId, source: 'activities' },
  };
}

/** One entry of `analyse/query` dayList: resting heart rate, overnight HRV, fitness and load. */
export function normalizeAnalyseDay(input: unknown, accountId: string): ImportedHealthRecord[] {
  const day = row(input);
  const localDate = corosDay(day.happenDay);
  if (!localDate) return [];
  const ratio = positive(day.trainingLoadRatio, 10);
  const metrics = [
    ['restingHeartRateBpm', positive(day.rhr, 250)],
    ['hrvMilliseconds', positive(day.avgSleepHrv, 500)],
    ['vo2max', positive(day.vo2max, 100)],
    ['thresholdHeartRateBpm', positive(day.lthr, 250)],
    ['thresholdPaceSecondsPerKilometer', positive(day.ltsp, 1200)],
    ['trainingLoadAcute', positive(day.ati, 2000)],
    ['trainingLoadChronic', positive(day.cti, 2000)],
    ['trainingLoadRatioPercent', ratio === null ? null : Math.round(ratio * 100)],
  ] as const;
  return metrics.flatMap(([metric, value]) =>
    value === null
      ? []
      : [
          {
            provider: 'coros' as const,
            externalId: `coros:${metric}:${localDate}`,
            metric,
            localDate,
            measuredAt: null,
            value,
            provenance: { sourceAccountId: accountId, source: 'analyse' },
          },
        ],
  );
}

// The API is undocumented: a reply this code cannot read must fail the import, never pass as
// an empty one.
const unreadable = (what: string) =>
  new CorosError('invalid_payload', `COROS returned ${what} this app cannot read.`);

/** One page of `/activity/query`; an empty period comes back as `{ count: 0 }`. */
export function readActivityPage(input: unknown, accountId: string) {
  const page = row(input);
  if (page.count === 0 && page.dataList === undefined) return { activities: [], pages: 0 };
  if (!Array.isArray(page.dataList)) throw unreadable('an activity list');
  const activities = page.dataList.flatMap((item) => normalizeActivity(item, accountId) ?? []);
  if (page.dataList.length && !activities.length) throw unreadable('activities');
  const pages = typeof page.totalPage === 'number' ? page.totalPage : 1;
  return { activities, pages };
}

/** Days of `/analyse/query`; t7dayList holds VO2max and threshold values dayList may leave empty. */
export function readAnalyseDays(input: unknown) {
  const data = row(input);
  if (!Array.isArray(data.dayList)) throw unreadable('a health summary');
  const days = [...data.dayList, ...(Array.isArray(data.t7dayList) ? data.t7dayList : [])];
  if (days.length && !days.some((day) => corosDay(row(day).happenDay)))
    throw unreadable('health days');
  return days;
}
