import {
  racePowerReviewRequestSchema,
  racePowerReviewSchema,
  type PowerReviewBasis,
  type RacePowerReview,
} from '@athlete-panel/contracts';
import { connection } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { readPowerStream } from '../activity-records/public/server';
import { normalizePowerStream } from '../activity-records/public/shared';
import { raceReviewOf } from '../training/public/server';
import { powerReviewFrom } from './power-review';
import { savedPlan } from './pacing-service';
import { readReviewPacing } from './review-pacing-repository';
import { planChangedSince, snapshotCameLate } from './review-pacing';
import { requireRace } from './service';

/**
 * An answer with nothing compared, and the reason why. `comparedAgainst` only echoes what the
 * request asked for and `withoutSnapshot` is not a finding: the branches that stop before a
 * ride, its power or its distance never read a snapshot at all. A reader must not turn either
 * into a statement about a frozen plan — `model` is null here, which is what says no plan was
 * read, and the panel keeps its basis sentence for answers that carry one.
 */
const empty = (
  race: RacePowerReview['race'],
  reasons: string[],
  against: PowerReviewBasis = 'frozen',
): RacePowerReview => ({
  race,
  activity: null,
  sections: [],
  plannedSeconds: null,
  heldSeconds: null,
  plannedAverageWatts: null,
  heldAverageWatts: null,
  model: null,
  plannedLowestWorkCapacityJoules: null,
  heldLowestWorkCapacityJoules: null,
  plannedLowestAtSectionId: null,
  heldLowestAtSectionId: null,
  sectionsAligned: 0,
  comparedAgainst: against,
  frozenAt: null,
  planChangedSinceFreeze: false,
  snapshotIsLate: false,
  withoutSnapshot: true,
  reasons,
  explanations: [],
});

/**
 * The power axis of a race review: the pacing plan **frozen when the review was started**
 * against the power actually held on the recording the review is attached to. Read-only, and
 * it writes nothing back.
 *
 * The frozen plan is the record. Editing the setup, the objective, the course or the forecast
 * afterwards cannot change what this says was planned; `against: 'current'` asks the same
 * question of the plan saved now, which the screen labels a what-if and never the record.
 * [ADR 072](../../docs/decisions/072-frozen-pacing-review.md)
 */
export async function powerReview(body: unknown) {
  const { raceId, against } = racePowerReviewRequestSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', async (tx) => {
    const race = await requireRace(raceId, tx);
    assert(
      race.raceType === 'cycling',
      'not_a_cycling_race',
      'Power against the plan is compared for a cycling race.',
    );
    const identity = { id: race.id, title: race.title, date: race.date };
    const review = await raceReviewOf(raceId, tx);
    const activity = review?.activity ?? null;
    if (!review || !activity)
      return racePowerReviewSchema.parse(
        empty(
          identity,
          [
            'Start the race review and link the ride you recorded, then the power you held can be read against the plan.',
          ],
          against,
        ),
      );
    const stored = await readPowerStream(tx, activity.id);
    // A recording is kept for a ride with no power meter at all: an importer stores whatever
    // the head unit did measure, and the watts are then a column of noughts with every sample
    // marked unread. Nothing was recorded, so the ride carries no power, and the row's mere
    // existence must not be read as one — that let a powerless ride with a position reach an
    // empty comparison with no reason given, and a powerless ride without one be told it
    // carries power and only wants a distance.
    if (!stored || !stored.recorded.some((read) => read))
      return racePowerReviewSchema.parse({
        ...empty(
          identity,
          ['That ride carries no recorded power, so there is nothing to read against the plan.'],
          against,
        ),
        activity,
      });
    const recording = normalizePowerStream({
      activityId: activity.id,
      startedAt: stored.startedAt,
      sampleSeconds: stored.sampleSeconds,
      // Back to nullable: the store keeps the zero the curve wants beside the flag saying
      // whether anything was read, and the comparison needs the gap, not the zero.
      watts: stored.watts.map((value, index) => (stored.recorded[index] ? value : null)),
      distanceMeters: stored.distanceMeters,
    });
    if (!recording.distanceMeters)
      return racePowerReviewSchema.parse({
        ...empty(
          identity,
          [
            'That recording carries power but no distance, so its samples cannot be placed on the course. The whole-ride figures in Review still apply.',
          ],
          against,
        ),
        activity,
      });
    // The plan frozen when this review was started is the record. The plan saved now is read
    // as well, but only to say whether it has moved and to answer the what-if.
    const snapshot = await readReviewPacing(raceId, review.id, tx);
    const { plan: current, reasons, weather, courseMeters } = await savedPlan(race, tx);
    const useCurrent = against === 'current' || snapshot === null;
    const plan = useCurrent ? current : snapshot.plan;
    if (!plan)
      return racePowerReviewSchema.parse({
        ...empty(identity, reasons, against),
        activity,
        withoutSnapshot: snapshot === null,
      });
    const changed = snapshot ? planChangedSince(snapshot.plan, current) : false;
    return racePowerReviewSchema.parse({
      ...powerReviewFrom({
        race: identity,
        activity,
        plan,
        recording,
        courseMeters: useCurrent ? courseMeters : snapshot.courseMeters,
        planIncludesWeather: useCurrent ? weather !== null : snapshot.forecast !== null,
        basis: {
          against: useCurrent ? 'current' : 'frozen',
          frozenAt: snapshot?.frozenAt ?? null,
          planChangedSinceFreeze: changed,
          snapshotIsLate: snapshot ? snapshotCameLate(race.date, snapshot.frozenAt) : false,
          withoutSnapshot: snapshot === null,
          forecastIsPrediction: useCurrent
            ? (weather?.prediction ?? null)
            : (snapshot.forecast?.prediction ?? null),
        },
      }),
    });
  });
}
