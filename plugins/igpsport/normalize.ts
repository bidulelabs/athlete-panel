import { recordingTime } from '../activity-records/public/shared';
import { classifyGarminSport, type Activity } from '@athlete-panel/contracts';
import { formatDateInTimeZone } from '../training/public/shared';
import type { FitFacts } from './fit';
import { IgpsportError } from './transport';

export type ImportedActivity = Omit<Activity, 'id' | 'revision'>;

/**
 * FIT sub-sport to the pinned sport catalog. Only unambiguous pairs are mapped;
 * anything else stays unresolved so the owner corrects it instead of the import
 * guessing a sport the device never recorded.
 */
const cyclingSubSports: Record<string, string> = {
  road: 'road_biking',
  mountain: 'mountain_biking',
  downhill: 'downhill_biking',
  cyclocross: 'cyclocross',
  recumbent: 'recumbent_cycling',
  trackCycling: 'track_cycling',
  indoorCycling: 'indoor_cycling',
  spin: 'indoor_cycling',
  bmx: 'bmx',
  gravelCycling: 'gravel_cycling',
  eBikeMountain: 'e_bike_mountain',
  eBikeFitness: 'e_bike_fitness',
  handCycling: 'hand_cycling',
  virtualActivity: 'virtual_ride',
};
const runningSubSports: Record<string, string> = {
  treadmill: 'treadmill_running',
  street: 'street_running',
  trail: 'trail_running',
  track: 'track_running',
  indoorRunning: 'indoor_running',
  virtualActivity: 'virtual_run',
};
const walkingSubSports: Record<string, string> = {
  casualWalking: 'casual_walking',
  speedWalking: 'speed_walking',
};
const swimmingSubSports: Record<string, string> = {
  lapSwimming: 'lap_swimming',
  openWater: 'open_water_swimming',
};
const sportGroupKeys: Record<string, string> = {
  cycling: 'cycling',
  eBiking: 'e_bike_fitness',
  running: 'running',
  walking: 'walking',
  hiking: 'hiking',
  swimming: 'swimming',
  fitnessEquipment: 'fitness_equipment',
  mountaineering: 'mountaineering',
  hiit: 'hiit',
  rockClimbing: 'rock_climbing',
  inlineSkating: 'inline_skating',
};
const subSportsBySport: Record<string, Record<string, string>> = {
  cycling: cyclingSubSports,
  eBiking: cyclingSubSports,
  running: runningSubSports,
  walking: walkingSubSports,
  swimming: swimmingSubSports,
};

/** The catalog key a FIT sport/sub-sport pair names, or the raw value when unknown. */
export function fitSportKey(sport: string | null, subSport: string | null): string {
  if (!sport || sport === 'generic')
    return subSport && subSport !== 'generic' ? subSport : 'unknown';
  const specific = subSport && subSport !== 'generic' ? subSportsBySport[sport]?.[subSport] : null;
  return specific ?? sportGroupKeys[sport] ?? sport;
}

export function dateInTimezone(iso: string, timeZone: string): string {
  try {
    return formatDateInTimeZone(new Date(iso), timeZone);
  } catch {
    throw new IgpsportError('invalid_configuration', 'The athlete timezone is invalid.');
  }
}

export type RideSummary = { rideId: string; title: string | null };

export function normalizeRide(
  facts: FitFacts,
  ride: RideSummary,
  timeZone: string,
  /**
   * Whether the ride's GPX was kept. The recording can carry positions whose GPX is
   * still dropped for being oversized, and the flag is what offers the owner a route
   * download, so it states what was stored rather than what the device recorded.
   */
  routeStored: boolean,
): ImportedActivity {
  const classification = classifyGarminSport({
    typeKey: fitSportKey(facts.sport, facts.subSport),
    typeId: null,
    parentTypeId: null,
  });
  const title = ride.title?.trim().slice(0, 300);
  return {
    provider: 'igpsport',
    externalId: ride.rideId,
    title: title || 'iGPSPORT ride',
    ...classification,
    igpsport: {
      deviceName: facts.deviceName,
      fitSport: facts.sport,
      fitSubSport: facts.subSport,
      routeAvailable: routeStored,
      exactSampleGrid: facts.exactSampleGrid,
    },
    startedAt: facts.startedAt,
    localDate: facts.localDate ?? dateInTimezone(facts.startedAt, timeZone),
    dateSource: facts.localDate ? 'provider' : 'inferred',
    durationSeconds: facts.durationSeconds,
    ...recordingTime(facts.elapsedSeconds, facts.timerSeconds, facts.averagePowerWatts),
    distanceMeters: facts.distanceMeters,
    elevationMeters: facts.elevationMeters,
    elevationLossMeters: facts.elevationLossMeters,
    averageHeartRateBpm: facts.averageHeartRateBpm,
    maxHeartRateBpm: facts.maxHeartRateBpm,
    averagePowerWatts: facts.averagePowerWatts,
    normalizedPowerWatts: facts.normalizedPowerWatts,
    trainingStressScore: facts.trainingStressScore,
    intensityFactor: facts.intensityFactor,
    heartRateZoneSeconds: null,
  };
}
