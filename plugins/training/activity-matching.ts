import {
  canLinkSport,
  isRest,
  type CommandInput,
  type OperationInput,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { effectiveDate, todayInTimeZone } from './dates';

/** The relevant date is the recorded day once the athlete has logged a workout. */
export function matchingDate(workout: Workout, plans: WorkspaceState['plans']): string | null {
  const scheduled = effectiveDate(workout, plans);
  return scheduled ? (workout.completion?.performedDate ?? scheduled) : null;
}

/** Shared eligibility; manual linking may still select a different activity date. */
export function isLinkableWorkout(workout: Workout, plans: WorkspaceState['plans']): boolean {
  return (
    !isRest(workout) &&
    workout.completion?.status !== 'skipped' &&
    !workout.completion?.activityId &&
    matchingDate(workout, plans) !== null
  );
}

export function workoutLinkCandidates(
  workouts: Workout[],
  plans: WorkspaceState['plans'],
  activity: OperationInput<'training', 'link-candidates'>,
) {
  return workouts
    .filter((w) => isLinkableWorkout(w, plans) && canLinkSport(w, activity))
    .map((workout) => ({
      id: workout.id,
      revision: workout.revision,
      title: workout.title,
      sport: workout.sport,
      sportSubgroup: workout.sportSubgroup,
      durationSeconds: workout.durationSeconds,
      distanceMeters: workout.distanceMeters,
      date: matchingDate(workout, plans)!,
      completion: workout.completion && {
        durationSeconds: workout.completion.durationSeconds,
        distanceMeters: workout.completion.distanceMeters,
        elevationGainMeters: workout.completion.elevationGainMeters,
      },
    }))
    .sort(
      (a, b) =>
        Number(b.date === activity.localDate) - Number(a.date === activity.localDate) ||
        a.date.localeCompare(b.date) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
}

/** Evaluate the whole bipartite candidate set before taking any links. Order cannot break ties. */
export function automaticActivityMatches(
  state: WorkspaceState,
  eligibleIds: ReadonlySet<string>,
  today = todayInTimeZone(state.profile?.timezone),
): CommandInput[] {
  const linked = new Set(state.workouts.map((workout) => workout.completion?.activityId));
  const activities = state.activities.filter(
    (activity) => !linked.has(activity.id) && activity.localDate <= today,
  );
  const workouts = state.workouts.filter((workout) => isLinkableWorkout(workout, state.plans));
  const candidates = workouts.map((workout) => {
    const date = matchingDate(workout, state.plans);
    return {
      workout,
      activities: activities.filter(
        (activity) => activity.localDate === date && canLinkSport(workout, activity),
      ),
    };
  });
  return candidates.flatMap(({ workout, activities: matches }) => {
    const activity = matches[0];
    if (
      matches.length !== 1 ||
      !activity ||
      !eligibleIds.has(activity.id) ||
      candidates.filter((candidate) => candidate.activities.some((item) => item.id === activity.id))
        .length !== 1
    )
      return [];
    return [
      {
        action: 'workout.link' as const,
        id: workout.id,
        expectedRevision: workout.revision,
        activityId: activity.id,
      },
    ];
  });
}
