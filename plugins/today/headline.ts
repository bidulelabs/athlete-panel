import { isRest, type Workout } from '@athlete-panel/contracts';
import { dateLabel } from '@athlete-panel/ui';

export function todayHeadline(today: string, workouts: readonly Workout[]) {
  const sessionCount = workouts.filter((workout) => !isRest(workout)).length;
  const planned =
    sessionCount === 0
      ? 'no workout planned'
      : sessionCount === 1
        ? '1 workout planned'
        : `${sessionCount} workouts planned`;
  return `${dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}: ${planned}.`;
}
