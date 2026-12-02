import {
  isRest,
  sportSelectionLabel,
  type Completion,
  type Workout,
} from '@athlete-panel/contracts';

export type ReviewStatus = 'planned' | 'rest' | Completion['status'];
export type WorkoutReview = Pick<
  Workout,
  'id' | 'title' | 'durationSeconds' | 'distanceMeters' | 'notes' | 'steps'
> & {
  sportKey: Workout['sport'];
  sport: string;
  status: ReviewStatus;
  elevationMeters: Workout['plannedElevationGainMeters'];
  exercises: NonNullable<Workout['exercises']>;
};

export function reviewWorkout(workout: Workout): WorkoutReview {
  return {
    id: workout.id,
    sportKey: workout.sport,
    sport: sportSelectionLabel(workout),
    status: isRest(workout) ? 'rest' : (workout.completion?.status ?? 'planned'),
    title: workout.title,
    durationSeconds: workout.durationSeconds,
    distanceMeters: workout.distanceMeters,
    elevationMeters: workout.plannedElevationGainMeters,
    notes: workout.notes,
    steps: workout.steps,
    exercises: workout.exercises ?? [],
  };
}
