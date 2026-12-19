import { isRest, type Workout } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui';

export function todaysWorkoutsFact(workouts: readonly Workout[]) {
  const planned = workouts.filter((workout) => !isRest(workout));
  const [first] = planned;
  if (!first) return null;
  const seconds = planned.flatMap((workout) => workout.durationSeconds ?? []);
  const subject = planned.length === 1 ? first.title : `${planned.length} workouts`;
  return seconds.length === planned.length
    ? `Today: ${subject}, ${duration(seconds.reduce((sum, value) => sum + value, 0))}`
    : `Today: ${subject}`;
}
