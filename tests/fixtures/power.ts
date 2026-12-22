import type {
  PowerConfidence,
  PowerProfile,
  PowerStreamInput,
  TrainingEvent,
} from '@athlete-panel/contracts';
import type { CourseTrack } from '../../plugins/race-analysis/estimate';

export const cyclingRaceId = '11400000-0000-4000-8000-000000000001';
export function cyclingRace(): TrainingEvent {
  return {
    id: cyclingRaceId,
    revision: 1,
    kind: 'race',
    title: 'Gran Fondo Synthétique',
    date: '2027-07-11',
    raceType: 'cycling',
    notes: 'Synthetic cycling race for pacing verification.',
  };
}

export const activityIdFor = (index: number) =>
  `11400000-0000-4000-8000-${String(index + 500).padStart(12, '0')}`;

/**
 * A ride whose power is flat at `baseWatts` with one hard block of `surgeWatts`, so every
 * mean-maximal bucket has a value a test can predict by hand rather than by replaying the
 * implementation.
 */
export function steadyRideStream({
  activityId,
  seconds,
  baseWatts,
  surgeWatts = baseWatts,
  surgeSeconds = 0,
  surgeAtSecond = 0,
  withDistance = true,
  startedAt = '2027-03-14T07:00:00.000Z',
}: {
  activityId: string;
  seconds: number;
  baseWatts: number;
  surgeWatts?: number;
  surgeSeconds?: number;
  surgeAtSecond?: number;
  withDistance?: boolean;
  startedAt?: string;
}): PowerStreamInput {
  const watts = Array.from({ length: seconds }, (_, second) =>
    second >= surgeAtSecond && second < surgeAtSecond + surgeSeconds ? surgeWatts : baseWatts,
  );
  return {
    activityId,
    startedAt,
    sampleSeconds: 1,
    watts,
    // Ten metres a second, measured at the start of each sample, keeps the distances
    // in a test easy to reason about.
    distanceMeters: withDistance ? watts.map((_, second) => second * 10) : null,
  };
}

/**
 * The activity row a stored ride needs before its power can be read back. Garmin stands in
 * for any importer here: the power store is provider-agnostic on purpose.
 */
export function cyclingActivity({
  id,
  localDate,
  durationSeconds,
  averagePowerWatts = null,
  normalizedPowerWatts = null,
}: {
  id: string;
  localDate: string;
  durationSeconds: number;
  averagePowerWatts?: number | null;
  normalizedPowerWatts?: number | null;
}) {
  return {
    id,
    revision: 1,
    provider: 'garmin',
    externalId: `synthetic-${id}`,
    title: 'Synthetic ride',
    sport: 'cycling',
    startedAt: `${localDate}T07:00:00.000Z`,
    localDate,
    dateSource: 'provider',
    durationSeconds,
    distanceMeters: durationSeconds * 10,
    elevationMeters: 500,
    averageHeartRateBpm: 142,
    averagePowerWatts,
    normalizedPowerWatts,
  };
}

/** A section of a synthetic course, as the pacing tests describe one. */
export type SectionSpec = { lengthMeters: number; ascentMeters?: number; descentMeters?: number };

export const sectionIdFor = (index: number) =>
  `11400000-0000-4000-8000-${String(index + 900).padStart(12, '0')}`;

/**
 * A course built from section lengths and their climbing, with one display point at each
 * section end. Only what the pacing solver reads is filled in with care; the rest is the
 * least surprising value the contract accepts.
 */
export function pacingTrack(specs: readonly SectionSpec[], elevationCoverage = 1): CourseTrack {
  let distance = 0;
  let ascent = 0;
  let descent = 0;
  const sections = specs.map((spec, index) => {
    const section = {
      id: sectionIdFor(index),
      index,
      fromMeters: distance,
      toMeters: distance + spec.lengthMeters,
      ascentMeters: spec.ascentMeters ?? 0,
      descentMeters: spec.descentMeters ?? 0,
    };
    distance += spec.lengthMeters;
    return section;
  });
  const points = [
    {
      distanceMeters: 0,
      latitude: 45.9,
      longitude: 6.87,
      elevationMeters: 600,
      slopePercent: 0,
      segment: 0,
      ascentSoFarMeters: 0,
      descentSoFarMeters: 0,
    },
    ...specs.map((spec, index) => {
      ascent += spec.ascentMeters ?? 0;
      descent += spec.descentMeters ?? 0;
      return {
        distanceMeters: sections[index]!.toMeters,
        latitude: 45.9 + index / 1000,
        longitude: 6.87 + index / 1000,
        elevationMeters: 600 + ascent - descent,
        slopePercent: null,
        segment: 0,
        ascentSoFarMeters: ascent,
        descentSoFarMeters: descent,
      };
    }),
  ];
  return {
    distanceMeters: distance,
    ascentMeters: ascent,
    descentMeters: descent,
    rawAscentMeters: ascent,
    elevationCoverage,
    elapsedSeconds: null,
    movingSeconds: null,
    pointCount: points.length,
    hasGaps: false,
    warnings: [],
    points,
    sectionLayout: 'terrain',
    sections,
  };
}

/**
 * A power profile with a model already fitted, so a pacing test states the physiology it
 * plans against instead of deriving it from a stream.
 */
export function powerProfileFixture({
  criticalPowerWatts = 260,
  workCapacityJoules = 20000,
  fadePerHour = 0.02,
  fadeSource = 'assumed',
  confidence = 'good',
  meteredRideCount = 40,
  longestMeasuredSeconds = 18000,
  model = true,
  reasons = [],
}: {
  criticalPowerWatts?: number;
  workCapacityJoules?: number;
  fadePerHour?: number;
  fadeSource?: 'measured' | 'assumed';
  confidence?: PowerConfidence;
  meteredRideCount?: number;
  longestMeasuredSeconds?: number;
  model?: boolean;
  reasons?: string[];
} = {}): PowerProfile {
  return {
    from: '2026-07-11',
    to: '2027-07-10',
    rideCount: meteredRideCount,
    meteredRideCount,
    durabilityRideCount: 4,
    confidence,
    longestMeasuredSeconds,
    curve: [
      {
        durationSeconds: 300,
        watts: criticalPowerWatts + workCapacityJoules / 300,
        activityId: activityIdFor(0),
        localDate: '2027-03-14',
      },
    ],
    model: model
      ? {
          criticalPowerWatts,
          workCapacityJoules,
          fittedDurationsSeconds: [120, 300, 720, 1200],
          fadePerHour,
          fadeSource,
        }
      : null,
    reasons,
    explanations: [],
  };
}
