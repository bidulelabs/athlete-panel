import {
  emptyRaceReviewFields,
  raceReviewSchema,
  type Command,
  type RacePlan,
  type RaceReview,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { evidenceForChange, sourceProblem } from '../../result-evidence';
import { todayInTimeZone } from '../../dates';
import type { CommandContext } from '../context';
import { fail } from '../errors';
import { equal } from '../state';
import { instantsOfReviewTime, type Cutoff } from '../race-review-references';

const FROZEN_AT_FUTURE_TOLERANCE_MS = 60_000;
const reviewAgain = 'review the plan again';

export function deleteReviewsWithoutRace(state: WorkspaceState): void {
  state.raceReviews = state.raceReviews.filter((review) =>
    state.events.some((event) => event.id === review.eventId),
  );
}

function assertPlannedMatchesSavedPlan(
  planned: RaceReview['planned'],
  racePlan: RacePlan | undefined,
): void {
  if (planned === null) {
    if (racePlan) fail('RACE_PLAN_MISMATCH', 'Start the review from the saved plan.');
    return;
  }
  if (!racePlan) fail('RACE_PLAN_MISMATCH', 'This race has no saved plan.');
  if (Date.parse(planned.frozenAt) > Date.now() + FROZEN_AT_FUTURE_TOLERANCE_MS)
    fail('RACE_PLAN_MISMATCH', 'The plan cannot be frozen in the future.');
  if (planned.planRevision !== racePlan.revision)
    fail('RACE_PLAN_MISMATCH', `The plan changed since this review started: ${reviewAgain}`);
  const differences: Array<[string, unknown, unknown]> = [
    ['Course', planned.courseId, racePlan.writtenFor.courseId],
    ['Start time', planned.startTime, racePlan.startTime],
    ['Finish cutoff', planned.finishCutoff, racePlan.finishCutoff],
    ['Effort', planned.effortPercent, racePlan.effortPercent],
    ['Weather', planned.weatherPercent, racePlan.weatherPercent],
  ];
  for (const [field, frozen, saved] of differences)
    if (!equal(frozen, saved))
      fail('RACE_PLAN_MISMATCH', `${field} differs from the saved plan: ${reviewAgain}`);
  const sameStations =
    planned.stations.length === racePlan.stations.length &&
    planned.stations.every((station, index) => station.id === racePlan.stations[index]!.id);
  if (!sameStations)
    fail('RACE_PLAN_MISMATCH', `The aid stations differ from the saved plan: ${reviewAgain}`);
  planned.stations.forEach((station, index) => {
    const saved = racePlan.stations[index]!;
    const stationDifferences: Array<[string, unknown, unknown]> = [
      ['name', station.name, saved.name],
      ['distance', station.distanceMeters, saved.distanceMeters],
      ['cutoff', station.cutoff, saved.cutoff],
      ['stop', station.stopSeconds, saved.stopSeconds],
    ];
    for (const [field, frozen, current] of stationDifferences)
      if (!equal(frozen, current))
        fail(
          'RACE_PLAN_MISMATCH',
          `Station ${saved.name} ${field} differs from the saved plan: ${reviewAgain}`,
        );
  });
}

function assertNoNewSkippedTime(
  review: RaceReview,
  values: Partial<Pick<RaceReview, 'startedAt' | 'finishedAt' | 'stations'>>,
): void {
  const refuseSkipped = (time: Cutoff, what: string) => {
    if (time !== null && instantsOfReviewTime(review, time) === null)
      fail(
        'INVALID_STATE',
        `${what} falls in the hour the clocks skip in ${review.timezone}, so that time never happened.`,
        { id: review.id },
      );
  };
  if (values.startedAt != null && values.startedAt !== review.startedAt)
    refuseSkipped({ dayOffset: 0, time: values.startedAt }, 'The start');
  if (values.finishedAt !== undefined && !equal(values.finishedAt, review.finishedAt))
    refuseSkipped(values.finishedAt, 'The finish');
  for (const line of values.stations ?? []) {
    const saved = review.stations.find((item) => item.stationId === line.stationId);
    if (equal(line.arrivedAt, saved?.arrivedAt ?? null)) continue;
    const name =
      review.planned?.stations.find((station) => station.id === line.stationId)?.name ??
      line.stationId;
    refuseSkipped(line.arrivedAt, `Station ${name}`);
  }
}

export function handleRaceReview(
  context: CommandContext,
  command: Extract<
    Command,
    { action: 'raceReview.create' | 'raceReview.update' | 'raceReview.delete' }
  >,
): void {
  const { state, createId, get } = context;
  function addEvidence(review: RaceReview, prior?: RaceReview) {
    if (command.action === 'raceReview.delete') return;
    if (command.resultSource) {
      const race = state.events.find((e) => e.id === review.eventId);
      if (!race || race.date !== review.raceDate) fail('INVALID_STATE', 'Check the race date.');
      const problem = sourceProblem(
        race,
        race.resultDesignation,
        command.resultSource,
        todayInTimeZone(state.profile?.timezone),
      );
      if (problem) fail('INVALID_STATE', problem);
      if (command.values.resultsUrl && command.values.resultsUrl !== command.resultSource.url)
        fail('INVALID_STATE', 'The results link differs from the selected source.');
    }
    const evidence = evidenceForChange(
      prior,
      command.values,
      command.resultSource,
      context.options.resultRecordedOn ?? todayInTimeZone(state.profile?.timezone),
    );
    if (evidence) review.resultEvidence = evidence;
  }
  switch (command.action) {
    case 'raceReview.create': {
      const { values } = command;
      const race = state.events.find((event) => event.id === values.eventId);
      if (!race || race.kind !== 'race')
        fail('NOT_FOUND', 'A race review needs a race.', { id: values.eventId });
      if (race.date > todayInTimeZone(state.profile?.timezone))
        fail('FUTURE_RACE', 'Review a race on its day or after.');
      if (values.raceDate !== race.date)
        fail('RACE_PLAN_MISMATCH', 'The race date differs from the race.');
      assertPlannedMatchesSavedPlan(
        values.planned,
        state.racePlans.find((racePlan) => racePlan.eventId === race.id),
      );
      const created = raceReviewSchema.parse({
        ...emptyRaceReviewFields,
        ...values,
        timezone: state.profile?.timezone ?? 'UTC',
        id: createId(values.id),
        revision: 1,
      });
      assertNoNewSkippedTime({ ...created, ...emptyRaceReviewFields }, created);
      addEvidence(created);
      state.raceReviews.push(created);
      break;
    }
    case 'raceReview.update': {
      const review = get(state.raceReviews, command.id, command.expectedRevision);
      assertNoNewSkippedTime(review, command.values);
      addEvidence(review, review);
      Object.assign(review, command.values);
      break;
    }
    case 'raceReview.delete': {
      get(state.raceReviews, command.id, command.expectedRevision);
      state.raceReviews = state.raceReviews.filter((item) => item.id !== command.id);
      break;
    }
  }
}
