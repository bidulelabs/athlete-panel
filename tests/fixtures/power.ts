import {
  meanMaxDurationsSeconds,
  type PowerConfidence,
  type PowerProfile,
  type PowerStreamSubmission,
  type TrainingEvent,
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
  unrecordedFromSecond = null,
  unrecordedSeconds = 0,
  coastedFromSecond = null,
  coastedSeconds = 0,
  unplacedFromSecond = null,
  unplacedSeconds = 0,
}: {
  activityId: string;
  seconds: number;
  baseWatts: number;
  surgeWatts?: number;
  surgeSeconds?: number;
  surgeAtSecond?: number;
  withDistance?: boolean;
  startedAt?: string;
  /** Seconds the power meter read nothing for: null watts, not zero. */
  unrecordedFromSecond?: number | null;
  unrecordedSeconds?: number;
  /** Seconds genuinely ridden at zero watts, which is a reading and not a gap. */
  coastedFromSecond?: number | null;
  coastedSeconds?: number;
  /**
   * Seconds the recording carries no position for: null distance, not nought metres. The
   * watts keep coming, so these samples are read but nowhere on the course.
   */
  unplacedFromSecond?: number | null;
  unplacedSeconds?: number;
}): PowerStreamSubmission {
  const within = (second: number, from: number | null, length: number) =>
    from !== null && second >= from && second < from + length;
  const watts = Array.from({ length: seconds }, (_, second) => {
    if (within(second, unrecordedFromSecond, unrecordedSeconds)) return null;
    if (within(second, coastedFromSecond, coastedSeconds)) return 0;
    return second >= surgeAtSecond && second < surgeAtSecond + surgeSeconds
      ? surgeWatts
      : baseWatts;
  });
  return {
    activityId,
    startedAt,
    sampleSeconds: 1,
    watts,
    // Ten metres a second, measured at the start of each sample, keeps the distances
    // in a test easy to reason about.
    distanceMeters: withDistance
      ? watts.map((_, second) =>
          within(second, unplacedFromSecond, unplacedSeconds) ? null : second * 10,
        )
      : null,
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
        // Each point sits a little further along than the last, so every section has a
        // direction of travel of its own.
        latitude: 45.9 + (index + 1) / 1000,
        longitude: 6.87 + (index + 1) / 1000,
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
  explanations = [],
  curve = null,
  source = 'measured',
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
  explanations?: string[];
  /** Mean-maximal points, newest-best, when a test needs a curve spanning a duration. */
  curve?: { durationSeconds: number; watts: number }[] | null;
  /** `profile-ftp` for the model a refused fit leaves behind, standing on a typed FTP. */
  source?: 'measured' | 'profile-ftp';
} = {}): PowerProfile {
  return {
    from: '2026-07-11',
    to: '2027-07-10',
    rideCount: meteredRideCount,
    meteredRideCount,
    durabilityRideCount: 4,
    confidence,
    longestMeasuredSeconds,
    curve: (
      curve ?? [{ durationSeconds: 300, watts: criticalPowerWatts + workCapacityJoules / 300 }]
    ).map((point) => ({
      ...point,
      activityId: activityIdFor(0),
      localDate: '2027-03-14',
    })),
    model: model
      ? {
          criticalPowerWatts,
          workCapacityJoules,
          fittedDurationsSeconds: source === 'profile-ftp' ? [] : [120, 300, 720, 1200],
          source,
          fadePerHour,
          fadeSource,
        }
      : null,
    reasons,
    explanations,
  };
}

/**
 * The same profile with one mean-maximal point per duration of the table, which the figure
 * needs before it can draw anything: the pacing fixture carries a single point.
 */
export function powerProfileWithCurve(
  overrides: Parameters<typeof powerProfileFixture>[0] = {},
): PowerProfile {
  const base = powerProfileFixture(overrides);
  const model = base.model!;
  return {
    ...base,
    longestMeasuredSeconds: 18000,
    curve: meanMaxDurationsSeconds
      .filter((seconds) => seconds >= 60 && seconds <= 18000)
      .map((seconds) => ({
        durationSeconds: seconds,
        watts: Number(
          Math.min(1200, model.criticalPowerWatts + model.workCapacityJoules / seconds).toFixed(1),
        ),
        activityId: null,
        localDate: null,
      })),
  };
}

/**
 * A course built from elevation waypoints given as [kilometre, metres], resampled every 25 m
 * the way a real profile is, with the section ends given separately in kilometres.
 *
 * `pacingTrack` puts one point at each section end, so a section's own profile is whatever
 * its net gradient says. This one carries the ground itself, which is what lets a test cut
 * the same course into different sections and compare.
 */
export function pacingProfileTrack(
  waypoints: readonly (readonly [number, number])[],
  sectionEndKilometres: readonly number[],
): CourseTrack {
  const resampleMeters = 25;
  const totalMeters = waypoints.at(-1)![0] * 1000;
  const elevationAt = (distanceMeters: number) => {
    const kilometres = distanceMeters / 1000;
    for (let index = 1; index < waypoints.length; index++) {
      const [beforeKm, beforeElevation] = waypoints[index - 1]!;
      const [afterKm, afterElevation] = waypoints[index]!;
      if (kilometres <= afterKm || index === waypoints.length - 1) {
        const span = afterKm - beforeKm;
        const share = span > 0 ? (kilometres - beforeKm) / span : 0;
        return beforeElevation + share * (afterElevation - beforeElevation);
      }
    }
    return waypoints[0]![1];
  };
  let ascent = 0;
  let descent = 0;
  const points: CourseTrack['points'][number][] = [];
  for (let distance = 0; distance <= totalMeters; distance += resampleMeters) {
    const elevationMeters = elevationAt(distance);
    const previous = points.at(-1);
    if (previous) {
      const delta = elevationMeters - previous.elevationMeters!;
      ascent += Math.max(0, delta);
      descent += Math.max(0, -delta);
    }
    points.push({
      distanceMeters: distance,
      latitude: 45.9 + distance / 1_000_000,
      longitude: 6.87 + distance / 1_000_000,
      elevationMeters,
      slopePercent: null,
      segment: 0,
      ascentSoFarMeters: ascent,
      descentSoFarMeters: descent,
    });
  }
  const climbBetween = (fromMeters: number, toMeters: number) => {
    const inside = points.filter(
      (point) => point.distanceMeters >= fromMeters && point.distanceMeters <= toMeters,
    );
    let up = 0;
    let down = 0;
    for (let index = 1; index < inside.length; index++) {
      const delta = inside[index]!.elevationMeters! - inside[index - 1]!.elevationMeters!;
      up += Math.max(0, delta);
      down += Math.max(0, -delta);
    }
    return { ascentMeters: up, descentMeters: down };
  };
  let from = 0;
  const sections = sectionEndKilometres.map((endKilometre, index) => {
    const toMeters = endKilometre * 1000;
    const section = {
      id: sectionIdFor(index),
      index,
      fromMeters: from,
      toMeters,
      ...climbBetween(from, toMeters),
    };
    from = toMeters;
    return section;
  });
  return {
    distanceMeters: totalMeters,
    ascentMeters: ascent,
    descentMeters: descent,
    rawAscentMeters: ascent,
    elevationCoverage: 1,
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
