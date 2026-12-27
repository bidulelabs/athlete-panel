import {
  canLinkSport,
  sharedWorkoutSchema,
  type Activity,
  type Workout,
  type WorkoutSportCorrection,
} from '@athlete-panel/contracts';

/** Check the final classification against the existing recording or a proposed match.
 * A redacted partial reason is valid for preview. Never rebuild a completion from this check. */
export function recordedSportConflict(
  workout: Workout,
  values: WorkoutSportCorrection['values'],
  recording?: Pick<Activity, 'id' | 'sport' | 'sportSubgroup' | 'sportResolution'>,
) {
  const result = workout.completion;
  if (!result || result.status === 'skipped')
    return {
      code: 'INVALID_COMPLETION',
      message: 'Only completed or partial workouts can have their sport corrected.',
    };
  if (result.activityId && recording?.id !== result.activityId)
    return {
      code: 'INVALID_LINK',
      message: 'Refresh the linked activity before correcting the sport.',
    };
  if (recording && !canLinkSport(values, recording))
    return {
      code: 'INVALID_LINK',
      message:
        'This sport does not match the recording. Choose its sport group or matching subgroup.',
    };
  const checked = sharedWorkoutSchema.safeParse({ ...workout, ...values });
  if (!checked.success)
    return {
      code: 'INVALID_SPORT',
      message: checked.error.issues[0]?.message ?? 'This sport is incompatible with the workout.',
    };
  return null;
}
