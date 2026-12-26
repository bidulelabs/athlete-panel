import {
  type EffortConditions,
  type ConditionTarget,
  type HistoryScope,
  type Limiters,
  type RaceReview,
  workoutSchema,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { addDays } from './dates';
import { reviewedRaceSeconds } from './race-result';
import { activityRaceReferences, raceHistoryFacts } from './race-events';
import { instantAtLocalTime, isRepeatedLocalTime, isSkippedLocalTime } from './race-local-time';

export function requireConditionParent(value: unknown): asserts value {
  assert(
    value,
    'forbidden',
    'Choose an available effort within the approved dates and selection.',
    403,
  );
}

function heatAnswer(v: Limiters) {
  return v === 'unknown' ? null : Array.isArray(v) && v.includes('heat');
}

// The validation window is independent of permission to display result metrics.
// A known finish day still bounds access when a missing or ambiguous clock
// prevents calculation of elapsed time.
function raceWindow(review: RaceReview | undefined, date: string | undefined) {
  if (!review || review.raceDate !== date || review.outcome === 'didNotStart') return null;
  const instant = (clock: string, dayOffset = 0) => {
    const [hour, minute] = clock.split(':').map(Number);
    const seconds = dayOffset * 86400 + hour! * 3600 + minute! * 60;
    if (
      isSkippedLocalTime(date, seconds, review.timezone) ||
      isRepeatedLocalTime(date, seconds, review.timezone)
    )
      return null;
    return instantAtLocalTime(date, seconds, review.timezone);
  };
  const finish = review.outcome === 'finished' ? review.finishedAt : null;
  return {
    start: review.startedAt ? instant(review.startedAt) : null,
    end: finish ? instant(finish.time, finish.dayOffset) : null,
    endDate: finish ? addDays(date, finish.dayOffset) : null,
    elapsedSeconds: reviewedRaceSeconds(review),
  };
}

// Only resolve explicit associations. A later unlink supersedes the frozen review.
export async function conditionParent(
  tx: Transaction,
  target: ConditionTarget,
  h: HistoryScope | null,
  today: string,
  racesEnabled: boolean,
) {
  const { kind, id } = target,
    races = h?.raceHistory;
  const from = h?.from ?? '0001-01-01',
    to = h?.to ?? today;
  const canTrain = !h || h.categories.includes('training');
  const canRace = racesEnabled && (!h || !!races?.read);
  requireConditionParent(
    kind === 'race'
      ? canRace
      : kind === 'workout'
        ? canTrain
        : !h || h.categories.includes('activities'),
  );
  const selected = (key: string) =>
    !h || !!(races?.read && (races.raceIds === 'all' || races.raceIds.includes(key)));
  if (kind === 'race') requireConditionParent(selected(id));
  const workout = async (key: string, byRecording = false) => {
    const [row] = await tx<
      { data: unknown }[]
    >`select data from training.records where kind='workout' and not deleted and
   ${byRecording ? tx`data#>>'{completion,activityId}'=${key}` : tx`id=${key}`}
   and data#>>'{completion,performedDate}' between ${from} and ${to} and data#>>'{completion,status}'<>'skipped'`;
    return row && workoutSchema.parse(row.data);
  };
  let w = kind === 'workout' ? await workout(id) : undefined;
  if (kind === 'workout') requireConditionParent(w?.completion);
  let activityId = kind === 'activity' ? id : w?.completion?.activityId;
  const refs = kind === 'race' ? [] : await activityRaceReferences(tx, [activityId ?? id]);
  if (h) requireConditionParent(refs.every((r) => canRace && selected(r.id)));
  const raceId = kind === 'race' ? id : refs.length === 1 && canRace ? refs[0]!.id : undefined;
  if (h) requireConditionParent(refs.length <= 1);
  const facts = raceId
    ? await raceHistoryFacts(tx, races?.from ?? from, races?.to ?? to, [raceId], false)
    : undefined;
  const race = facts?.events[0],
    link = facts?.links[0],
    review = facts?.reviews[0];
  if (raceId)
    requireConditionParent(race && race.date >= from && race.date <= to && race.date <= today);
  if (kind === 'race') {
    requireConditionParent(race && review?.outcome !== 'didNotStart');
    activityId = (link ? link.activityId : review?.activity?.id) ?? undefined;
    if (h && activityId) {
      const linked = await activityRaceReferences(tx, [activityId]);
      requireConditionParent(linked.length === 1 && linked[0]?.id === id);
    }
    if (link?.provider === 'manual' && activityId) {
      requireConditionParent(canTrain);
      w = await workout(activityId);
      requireConditionParent(w?.completion?.source === 'manual');
      activityId = undefined;
    }
  }
  if (activityId) {
    const selection = h?.activityComparisons?.recordings;
    requireConditionParent(
      !h ||
        (h.categories.includes('activities') &&
          (!selection || selection === 'all' || selection.some((r) => r.id === activityId))),
    );
    if (!w && canTrain && (!h || h.includeFollowUp)) w = await workout(activityId, true);
  }
  const date = race?.date ?? w?.completion?.performedDate;
  if (!activityId) requireConditionParent(date && date <= today);
  const heat: NonNullable<EffortConditions['heat']> = [];
  if (w && w.completion?.feedback?.limiters && (!h || h.includeFollowUp))
    heat.push({
      source: 'workout',
      id: w.id,
      revision: w.revision,
      date: w.completion.performedDate,
      limited: heatAnswer(w.completion.feedback.limiters),
    });
  if (
    review?.limiters &&
    review.outcome !== 'didNotStart' &&
    review.raceDate === race?.date &&
    (!h || races?.raceFeedback?.read)
  )
    heat.push({
      source: 'race',
      id: review.id,
      revision: review.revision,
      date: review.raceDate,
      limited: heatAnswer(review.limiters),
    });
  const window = raceWindow(review, race?.date);
  return {
    activityId,
    workoutId: w?.id,
    raceId: race?.id,
    raceDate: race?.date,
    date,
    window,
    elapsedSeconds: w?.completion?.durationSeconds ?? null,
    title: h ? '' : (race?.title ?? w?.title ?? ''),
    heat,
    sampleId: link?.sampleId ?? link?.route?.assetId,
    revisions: [race?.revision, link?.revision, review?.revision, w?.revision],
  };
}
