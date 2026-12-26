import {
  limiterLabels,
  type LimitationCounts,
  type Limiters,
  type Limiter,
  type RaceFeedbackCommand,
  type RaceLink,
  type RaceReview,
  type ReportedSource,
  type Workout,
} from '@athlete-panel/contracts';

export function factorOptions(sport?: string | null): Limiter[] {
  if (sport === 'swimming' || sport === 'fitness_equipment' || sport === 'strength_training')
    return ['legs', 'breathing', 'heat', 'fueling', 'equipment', 'pacing'];
  if (sport === 'cycling')
    return ['legs', 'breathing', 'heat', 'fueling', 'equipment', 'pacing', 'surface'];
  return ['legs', 'breathing', 'heat', 'fueling', 'surface', 'pacing'];
}
type Answers = RaceFeedbackCommand['values'];
type Answer = Answers[keyof Answers];

// Validated factor lists contain distinct choices. Preserve the athlete's display order.
export function sameReportedAnswer(left: Answer, right: Answer) {
  return Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((factor) => right.includes(factor))
    : (left ?? null) === (right ?? null);
}

export function describeLimiters(value?: Limiters | null) {
  return Array.isArray(value)
    ? value.map((key) => limiterLabels[key]).join(', ')
    : value === 'none'
      ? 'None'
      : value === 'unknown'
        ? 'Unknown'
        : 'Not answered';
}
export function countLimitations(answers: Iterable<Limiters | null | undefined>): LimitationCounts {
  const counts: LimitationCounts = { eligible: 0, missing: 0, none: 0, unknown: 0, factors: {} };
  for (const answer of answers) {
    counts.eligible++;
    if (answer == null) counts.missing++;
    else if (!Array.isArray(answer)) counts[answer]++;
    else for (const factor of answer) counts.factors[factor] = (counts.factors[factor] ?? 0) + 1;
  }
  return counts;
}

function matchesCompletion(
  w: Workout,
  date: string,
  link: RaceLink | undefined,
  watchId?: string | null,
) {
  const id = link ? link.activityId : watchId;
  const c = w.completion;
  return (
    !!id &&
    (!link || link.date === date) &&
    c &&
    c.performedDate === date &&
    c.status !== 'skipped' &&
    (link?.provider === 'manual' ? c.source === 'manual' && w.id === id : c.activityId === id)
  );
}

// A saved race link (even an unlink) takes precedence over the review snapshot.
// Never match a workout by sport or day alone. References contain no private text.
export function linkedWorkoutReport(
  workouts: readonly Workout[],
  date: string,
  link: RaceLink | undefined,
  watchId?: string | null,
): ReportedSource | undefined {
  const matches = workouts.filter((w) => matchesCompletion(w, date, link, watchId));
  const workout = matches.length === 1 ? matches[0] : undefined;
  const limiters = workout?.completion?.feedback?.limiters;
  if (workout && limiters)
    return { source: 'workout', id: workout.id, date, revision: workout.revision, limiters };
}

export function linkedRaceReport(
  workout: Workout,
  reviews: readonly RaceReview[],
  links: readonly RaceLink[],
  events: readonly { id: string; date: string }[],
): ReportedSource | undefined {
  const matches = reviews.filter(
    (r) =>
      r.limiters &&
      r.outcome !== 'didNotStart' &&
      events.some((e) => e.id === r.eventId && e.date === r.raceDate) &&
      matchesCompletion(
        workout,
        r.raceDate,
        links.find((l) => l.eventId === r.eventId),
        r.activity?.id,
      ),
  );
  const review = matches.length === 1 ? matches[0] : undefined;
  if (review)
    return {
      source: 'raceReview',
      id: review.id,
      date: review.raceDate,
      revision: review.revision,
      limiters: review.limiters!,
    };
}
