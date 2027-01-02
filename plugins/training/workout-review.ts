import { locationLabel } from './equipment';
import {
  type EquipmentPreferences,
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
  location?: string;
  status: ReviewStatus;
  elevationMeters: Workout['plannedElevationGainMeters'];
  exercises: NonNullable<Workout['exercises']>;
};

export function workoutSportLabel(workout: Workout) {
  return workout.sportSubgroup === 'strength_training' ? 'Strength' : sportSelectionLabel(workout);
}

export function reviewWorkout(workout: Workout, settings?: EquipmentPreferences): WorkoutReview {
  return {
    id: workout.id,
    sportKey: workout.sport,
    sport: workoutSportLabel(workout),
    status: isRest(workout) ? 'rest' : (workout.completion?.status ?? 'planned'),
    title: workout.title,
    ...(workout.trainingLocationId && settings
      ? { location: locationLabel(settings, workout.trainingLocationId) }
      : workout.trainingLocationId === 'bodyweight'
        ? { location: 'Bodyweight only' }
        : {}),
    durationSeconds: workout.durationSeconds,
    distanceMeters: workout.distanceMeters,
    elevationMeters: workout.plannedElevationGainMeters,
    notes: workout.notes,
    steps: workout.steps,
    exercises: workout.exercises ?? [],
  };
}
