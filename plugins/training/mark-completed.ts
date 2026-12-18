import { isRest, type CommandInput, type Plan, type Workout } from '@athlete-panel/contracts';
import { effectiveDate } from './dates';

export function markCompletedCommand(
  workout: Workout,
  plans: readonly Plan[],
  today: string,
): CommandInput | null {
  const plannedDate = effectiveDate(workout, plans);
  if (isRest(workout) || workout.completion || !plannedDate || plannedDate > today) return null;
  return {
    action: 'workout.complete',
    id: workout.id,
    expectedRevision: workout.revision,
    values: {
      status: 'completed',
      performedDate: plannedDate,
      durationSeconds: workout.durationSeconds,
      distanceMeters: workout.distanceMeters,
      ...(workout.plannedElevationGainMeters != null
        ? { elevationGainMeters: workout.plannedElevationGainMeters }
        : {}),
    },
  };
}
