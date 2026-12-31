export { observationText } from '../condition-measurements';
import {
  healthProviderSchema,
  type HealthProvider,
  type HealthRecord,
} from '@athlete-panel/contracts';
export { heartRateIntervals, meanHeartReadings } from '../sample-intervals';
export { earthRadiusMeters, groundDistance, smoothTrackElevation } from '../track-elevation';
export { recordingTime } from '../recording-time';
export { commonGap } from '../recording-cadence';
export {
  baseMapHost,
  baseMapLayer,
  baseMapTiles,
  closestTileZoom,
  maximumTilesPerSide,
  maximumTileZoom,
  mercatorY,
  projectRoute,
  reliefLayer,
  routeCoordinates,
  routeViewSize,
  tilePixels,
  tileUrl,
  wholeMap,
  type BaseMapTile,
  type MapPoint,
  type MapWindow,
} from '../base-map';
export {
  heldPowerBetween,
  lastKnown,
  normalizePowerStream,
  powerCurveModelVersion,
} from '../power-curve';
export {
  assumedFadePerHour,
  bestEfforts,
  fadeFactor,
  fadeFloorShare,
  fadeFromSeconds,
  fitCriticalPower,
  powerConfidenceFor,
  powerProfileFrom,
  predictPower,
  sustainableWatts,
} from '../power-model';

/** One corrected metric per provider/account/local date, including corrections to unknown. */
export function latestDailyHealth(records: readonly HealthRecord[]): HealthRecord[] {
  const latest = new Map<string, HealthRecord>();
  for (const record of records) {
    const key = JSON.stringify([
      record.provider,
      record.provenance?.sourceAccountId ?? null,
      record.localDate,
      record.metric,
    ]);
    const previous = latest.get(key);
    if (
      !previous ||
      record.revision > previous.revision ||
      (record.revision === previous.revision &&
        `${record.measuredAt ?? ''}:${record.id}` > `${previous.measuredAt ?? ''}:${previous.id}`)
    )
      latest.set(key, record);
  }
  return [...latest.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, record]) => record);
}

type Measured = Pick<HealthRecord, 'provider' | 'localDate' | 'value'>;
const dayMs = 86_400_000;

/** The watches with at least one known value, always in the same order. */
export function healthProviders(records: readonly Measured[]): HealthProvider[] {
  return healthProviderSchema.options.filter((provider) =>
    records.some((record) => record.provider === provider && record.value !== null),
  );
}

/**
 * The one watch a series is read from: two watches measure differently, so their values never
 * share an average. The first watch keeps the series through short gaps, and gives it up once it
 * has measured nothing for the seven days up to the latest measurement.
 */
export function currentHealthProvider(records: readonly Measured[]): HealthProvider | null {
  const measured = records.filter((record) => record.value !== null);
  const latest = Math.max(...measured.map((record) => Date.parse(record.localDate)));
  return (
    healthProviders(
      measured.filter((record) => Date.parse(record.localDate) > latest - 7 * dayMs),
    )[0] ?? null
  );
}

/** The one watch a week is averaged from: the one that measured the most days, first one on a tie. */
export function mostRecordedHealthProvider(records: readonly Measured[]): HealthProvider | null {
  const days = (provider: HealthProvider) =>
    new Set(
      records
        .filter((record) => record.provider === provider && record.value !== null)
        .map((record) => record.localDate),
    ).size;
  return healthProviders(records).sort((a, b) => days(b) - days(a))[0] ?? null;
}
export { intervalCalculator, intervalStats } from '../interval-stats';
export { timing, movingPace, change, gradeBand } from '../comparison-rows';
