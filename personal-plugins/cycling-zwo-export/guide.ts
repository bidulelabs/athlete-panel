import type { WorkspaceState } from '@athlete-panel/contracts';
import { effectiveDate } from '../../plugins/training/public/shared';
import { analyzeWorkout, isCyclingWorkout } from './convert';

export type CyclingWorkoutTarget = {
  id: string;
  title: string;
  href: string;
  date: string | null;
  ready: boolean;
};

/** Select one saved cycling workout from the loaded workspace for a direct jump from Plugins. */
export function findCyclingWorkoutTarget(
  data: WorkspaceState,
  today: string,
): CyclingWorkoutTarget | null {
  const ftp = data.profile?.ftpWatts;
  const candidates: CyclingWorkoutTarget[] = [];
  for (const workout of data.workouts) {
    if (!isCyclingWorkout(workout)) continue;
    const date = effectiveDate(workout, data.plans);
    const href = date
      ? `/calendar?date=${date}&workout=${encodeURIComponent(workout.id)}`
      : workout.schedule.kind === 'plan'
        ? `/plans?plan=${encodeURIComponent(workout.schedule.planId)}`
        : '/calendar';
    candidates.push({
      id: workout.id,
      title: workout.title,
      href,
      date,
      ready: analyzeWorkout(workout, ftp).ok,
    });
  }
  if (!candidates.length) return null;
  candidates.sort((left, right) => {
    if (left.ready !== right.ready) return left.ready ? -1 : 1;
    const leftUpcoming = left.date !== null && left.date >= today;
    const rightUpcoming = right.date !== null && right.date >= today;
    if (leftUpcoming !== rightUpcoming) return leftUpcoming ? -1 : 1;
    if (left.date && right.date) {
      if (leftUpcoming) return left.date.localeCompare(right.date);
      return right.date.localeCompare(left.date);
    }
    if (left.date !== right.date) return left.date ? -1 : 1;
    return left.title.localeCompare(right.title);
  });
  return candidates[0]!;
}
