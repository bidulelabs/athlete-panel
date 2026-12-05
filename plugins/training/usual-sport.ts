import { isRest, type Plan, type Workout } from '@athlete-panel/contracts';
import { addDays, effectiveDate } from './dates';

const recentWeeks = 8;

export function usualSport(workouts: readonly Workout[], plans: readonly Plan[], today: string) {
  const since = addDays(today, -7 * recentWeeks);
  const counts = new Map<string, number>();
  for (const workout of workouts) {
    const date = effectiveDate(workout, plans);
    if (isRest(workout) || !workout.sport || !date || date < since || date > today) continue;
    counts.set(workout.sport, (counts.get(workout.sport) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'cycling';
}
