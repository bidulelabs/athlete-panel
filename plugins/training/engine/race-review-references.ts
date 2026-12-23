import type { RaceReview, WorkspaceState } from '@athlete-panel/contracts';
import { instantsOfWallClock } from '../dates';
import { resultProblem } from '../race-result';
import { fail } from './errors';

export type Cutoff = { dayOffset: number; time: string } | null;

const secondsOfCutoff = (cutoff: NonNullable<Cutoff>) =>
  cutoff.dayOffset * 86400 +
  Number(cutoff.time.slice(0, 2)) * 3600 +
  Number(cutoff.time.slice(3)) * 60;

function assertUnique(ids: string[], what: string, reviewId: string): void {
  if (new Set(ids).size !== ids.length)
    fail('INVALID_STATE', `A race review lists each ${what} once.`, { id: reviewId });
}

export const instantsOfReviewTime = (review: RaceReview, time: NonNullable<Cutoff>) =>
  instantsOfWallClock(review.raceDate, secondsOfCutoff(time), review.timezone);

function assertReviewReferences(review: RaceReview): void {
  const instantsOf = (time: NonNullable<Cutoff>) => instantsOfReviewTime(review, time);
  const { planned } = review;
  const plannedStations = planned?.stations ?? [];
  const plannedFueling = planned?.fueling ?? [];
  assertUnique(
    plannedStations.map((station) => station.id),
    'planned aid station',
    review.id,
  );
  assertUnique(
    plannedFueling.map((line) => line.id),
    'planned product',
    review.id,
  );
  assertUnique(
    review.stations.map((station) => station.stationId),
    'aid station',
    review.id,
  );
  assertUnique(
    review.fueling.map((line) => line.fuelingId),
    'product',
    review.id,
  );
  assertUnique(
    review.lessons.map((lesson) => lesson.id),
    'lesson',
    review.id,
  );
  for (const { stationId } of review.stations)
    if (!plannedStations.some((station) => station.id === stationId))
      fail('INVALID_STATE', 'A race review aid station must come from the frozen plan.', {
        id: review.id,
      });
  for (const { fuelingId } of review.fueling)
    if (!plannedFueling.some((line) => line.id === fuelingId))
      fail('INVALID_STATE', 'A race review product must come from the frozen plan.', {
        id: review.id,
      });
  const outcomeIndex = plannedStations.findIndex(
    (station) => station.id === review.outcomeStationId,
  );
  if (review.outcomeStationId !== null && outcomeIndex === -1)
    fail('INVALID_STATE', 'The outcome aid station must come from the frozen plan.', {
      id: review.id,
    });
  const outcomeStation = plannedStations[outcomeIndex];
  if (outcomeStation?.beyondCourse)
    fail(
      'INVALID_STATE',
      `Station ${outcomeStation.name} lies beyond the course, so the race cannot end there.`,
      { id: review.id },
    );
  if (
    review.outcomeStationId !== null &&
    !['stoppedAtStation', 'missedCutoff'].includes(review.outcome ?? '')
  )
    fail(
      'INVALID_STATE',
      'An outcome aid station goes with stopped at a station or missed cutoff.',
      {
        id: review.id,
      },
    );
  if (review.outcome === 'stoppedAtStation' && review.outcomeStationId === null)
    fail('INVALID_STATE', 'Stopped at a station needs the aid station.', { id: review.id });
  if (review.finishedAt !== null && review.outcome !== 'finished')
    fail('INVALID_STATE', 'A finish time goes with finished.', { id: review.id });
  if (review.outcome === 'didNotStart') {
    const enteredSomething =
      review.startedAt !== null ||
      review.stations.some(
        (station) => station.arrivedAt !== null || station.stopSeconds !== null,
      ) ||
      review.fueling.some((line) => line.takenServings !== null);
    if (enteredSomething)
      fail('INVALID_STATE', 'A race that did not start has no times, stops or servings.', {
        id: review.id,
      });
  }
  const problem = resultProblem(review);
  if (problem) fail('INVALID_STATE', problem.message, { id: review.id, field: problem.field });
  let previous =
    review.startedAt === null
      ? null
      : (instantsOf({ dayOffset: 0, time: review.startedAt })?.earliest ?? null);
  let lastStationName: string | null = null;
  plannedStations.forEach((station, index) => {
    const entered = review.stations.find((item) => item.stationId === station.id);
    if (!entered) return;
    const unreachable = station.beyondCourse || (outcomeIndex !== -1 && index > outcomeIndex);
    if (unreachable && (entered.arrivedAt !== null || entered.stopSeconds !== null))
      fail('INVALID_STATE', `Station ${station.name} was not reached, so it has no time or stop.`, {
        id: review.id,
      });
    if (entered.arrivedAt === null) return;
    const arrivedAt = instantsOf(entered.arrivedAt);
    if (arrivedAt === null) return;
    lastStationName = station.name;
    if (previous !== null && arrivedAt.latest < previous)
      fail('INVALID_STATE', `Station ${station.name} is earlier than the time before it.`, {
        id: review.id,
      });
    const reachableArrival =
      previous === null || arrivedAt.earliest >= previous ? arrivedAt.earliest : arrivedAt.latest;
    previous = reachableArrival + (entered.stopSeconds ?? 0) * 1000;
  });
  const finishedAt = review.finishedAt === null ? null : instantsOf(review.finishedAt);
  if (finishedAt !== null && previous !== null && finishedAt.latest < previous)
    fail(
      'INVALID_STATE',
      lastStationName === null
        ? 'The finish is earlier than the start.'
        : `The finish is earlier than the departure from ${lastStationName}.`,
      { id: review.id },
    );
}

export function assertRaceReviewReferences(state: WorkspaceState): void {
  const raceIdsWithReview = new Set<string>();
  for (const review of state.raceReviews) {
    if (!state.events.some((event) => event.id === review.eventId && event.kind === 'race'))
      fail('NOT_FOUND', 'A race review needs a race.', { id: review.id });
    if (raceIdsWithReview.has(review.eventId))
      fail('RACE_REVIEW_EXISTS', 'This race already has a review.', { id: review.id });
    raceIdsWithReview.add(review.eventId);
    assertReviewReferences(review);
  }
}
