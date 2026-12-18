import { isRest, type Workout, type WorkspaceState } from '@athlete-panel/contracts';
import { addDays } from '@athlete-panel/ui';
import { scheduledWorkouts } from './workout-move';

export function todaySessions(data: WorkspaceState, today: string, weekStart: string): Workout[] {
  if (today < weekStart || today > addDays(weekStart, 6)) return [];
  return scheduledWorkouts(data, today).filter((workout) => !isRest(workout));
}
