import { isRest, type Workout, type WorkspaceState } from '@athlete-panel/contracts';
import { addDays } from '@athlete-panel/ui';
import { scheduledWorkouts } from './workout-move';

const sportsByPriority = ['running', 'cycling'];

const longestFirst = (a: Workout, b: Workout) =>
  (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0) ||
  (b.distanceMeters ?? 0) - (a.distanceMeters ?? 0);

export function todaySession(
  data: WorkspaceState,
  today: string,
  weekStart: string,
): Workout | undefined {
  if (today < weekStart || today > addDays(weekStart, 6)) return undefined;
  const workouts = scheduledWorkouts(data, today).filter((workout) => !isRest(workout));
  const candidates =
    sportsByPriority
      .map((sport) => workouts.filter((workout) => workout.sport === sport))
      .find((sportWorkouts) => sportWorkouts.length > 0) ?? workouts;
  return candidates.sort(longestFirst)[0];
}
