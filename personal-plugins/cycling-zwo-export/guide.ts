import type { WorkspaceState } from '@athlete-panel/contracts';
import { effectiveDate } from '../../plugins/training/public/shared';
import { isCyclingWorkout } from './convert';

export type CyclingWorkoutTarget = {
  id: string;
  title: string;
  href: string;
  date: string | null;
};

/** Select a saved cycling workout from the loaded workspace for a direct jump from Plugins. */
export function findCyclingWorkoutTarget(
  data: WorkspaceState,
  today: string,
): CyclingWorkoutTarget | null {
  const candidates = data.workouts.filter(isCyclingWorkout).map((workout) => {
    const date = effectiveDate(workout, data.plans);
    const href = date
      ? `/calendar?date=${date}&workout=${encodeURIComponent(workout.id)}`
      : workout.schedule.kind === 'plan'
        ? `/plans?plan=${encodeURIComponent(workout.schedule.planId)}`
        : '/calendar';
    return { id: workout.id, title: workout.title, href, date };
  });
  const upcoming = candidates
    .filter((item) => item.date !== null && item.date >= today)
    .sort((a, b) => a.date!.localeCompare(b.date!) || a.title.localeCompare(b.title));
  if (upcoming.length) return upcoming[0]!;
  const past = candidates
    .filter((item) => item.date !== null)
    .sort((a, b) => b.date!.localeCompare(a.date!) || a.title.localeCompare(b.title));
  return past[0] ?? candidates[0] ?? null;
}
