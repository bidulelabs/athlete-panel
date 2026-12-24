import {
  activitySchema,
  type BikeSetup,
  type CyclingPacingPlan,
  type DescentProfile,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import {
  listCyclingRidesWithRouteAndPower,
  readActivityRoute,
} from '../activity-records/public/server';
import { analyzeTrack } from './geometry';
import { parseTrack } from './parse';
import { withCumulativeElevation, sectionsFromEnds } from './section-layout';
import { courseAirDensity, pacingSectionShapes, physicsFor, rideSection } from './pacing';

/** At most this many rides are replayed, newest first, so one read stays bounded. */
export const holdOutRideLimit = 8;
const shortestReplayMeters = 1000;

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** The course of a stored ride, resampled and split the way a race course is. */
function replayTrack(gpx: string) {
  try {
    const parsed = parseTrack(
      { name: 'ride.gpx', bytes: new TextEncoder().encode(gpx) },
      'reference',
    );
    const track = analyzeTrack(parsed);
    if (track.hasGaps || track.elevationCoverage < 1 || track.distanceMeters < shortestReplayMeters)
      return null;
    const points = withCumulativeElevation(track.points);
    const sections = sectionsFromEnds(
      points,
      track.sections.map((section, index) => ({
        id: `replay-${index}`,
        toMeters: section.toMeters,
      })),
    );
    return { ...track, points, sections };
  } catch {
    return null;
  }
}

/**
 * The time this course takes at a steady power, through the very same section solve the
 * plan rides. It used to solve the speed itself, with two differences from the plan that
 * its error then carried: no descending speed cap, and a hard zero on every descent even
 * though a recorded average already contains the coasting. Sharing `sectionEffort` leaves
 * the error measuring the physics rather than the gap between two copies of it.
 */
function replaySeconds(
  track: NonNullable<ReturnType<typeof replayTrack>>,
  setup: BikeSetup,
  terrain: number,
  watts: number,
  descent: DescentProfile,
) {
  const physics = physicsFor(setup, courseAirDensity(track.points));
  // The ride held one power throughout, so every gradient gets that power — no climb bonus
  // and no flat discount, which are the plan's intentions rather than this ride's history.
  return pacingSectionShapes(track, terrain, {}).reduce(
    (sum, shape) => sum + rideSection(shape, physics, () => watts, descent).seconds,
    0,
  );
}

/**
 * Replays past rides that carry both a route and recorded power: each course is ridden at
 * the power the athlete actually held on it and the predicted time is compared with the
 * ride's own. It checks the physics of the plan — mass, CdA, rolling resistance and the
 * speed solve — against real outcomes. No ride is fitted to its own result: the power comes
 * from the recording itself, and the error it produces is what widens the planning range.
 *
 * One caveat the figure carries: the replay descends at the measured descending speed, and
 * that speed was read from rides this window overlaps. The replay and the plan are
 * therefore the same model, which is what the error is meant to measure, but the error is
 * optimistic about descending — it is partly checked against its own evidence. Measuring
 * each ride's descending speed with that ride left out would remove it.
 */
export async function pacingHoldOut(
  setup: BikeSetup,
  terrain: number,
  descent: DescentProfile,
  tx: Transaction,
): Promise<CyclingPacingPlan['holdOut']> {
  const candidates = await listCyclingRidesWithRouteAndPower(tx, holdOutRideLimit);
  const errors: number[] = [];
  for (const candidate of candidates) {
    const parsed = activitySchema.safeParse(candidate.activity);
    if (!parsed.success) continue;
    const { averagePowerWatts, durationSeconds } = parsed.data;
    // Average power, never normalized power: the replay solves a speed from mechanical
    // watts, and normalized power is a measure of physiological effort that sits above the
    // watts actually delivered on a variable ride. Using it would make every ride look
    // faster than the physics predicts and widen the planning range for nothing.
    // The average already carries the ride's own coasting samples as the zeros they are,
    // so the replay does not subtract the descents a second time.
    const watts = averagePowerWatts ?? null;
    if (!watts || watts <= 0 || !durationSeconds || durationSeconds <= 0) continue;
    const stored = await readActivityRoute(tx, candidate.id);
    const track = stored?.gpx ? replayTrack(stored.gpx) : null;
    if (!track) continue;
    const predicted = replaySeconds(track, setup, terrain, watts, descent);
    errors.push(Math.abs(predicted - durationSeconds) / durationSeconds);
  }
  return {
    ridesReplayed: errors.length,
    medianErrorShare: errors.length ? Number(median(errors).toFixed(4)) : null,
  };
}
