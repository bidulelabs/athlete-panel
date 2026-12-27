import {
  activityProviderLabel,
  type Command,
  completionValuesSchema,
  canLinkSport,
  isRest,
  strengthExerciseId,
  type ExerciseSetsEdit,
  type Workout,
} from '@athlete-panel/contracts';
import { effectiveDate, todayInTimeZone } from '../../dates';
import type { CommandContext } from '../context';
import { fail } from '../errors';

function recordedExerciseName(workout: Workout, id: string, name: string) {
  const exercise = workout.exercises?.find((row, index) => strengthExerciseId(row, index) === id);
  const recordedName =
    workout.completion?.strengthSets?.[id]?.exerciseName ??
    workout.completion?.strengthLoads?.[id]?.exerciseName;
  if ((exercise?.name ?? recordedName) !== name)
    fail(
      'INVALID_EXERCISE',
      'The exercise does not match the reviewed prescription. Read the workout again.',
    );
  return recordedName ?? name;
}

function recordSets(workout: Workout, entries: ExerciseSetsEdit[]) {
  const completion = workout.completion!;
  if (completion.status === 'skipped')
    fail('INVALID_COMPLETION', 'A skipped workout cannot have performed sets.');
  const sets = { ...completion.strengthSets };
  for (const entry of entries) {
    const exerciseName = recordedExerciseName(workout, entry.exerciseId, entry.exerciseName);
    if (entry.sets) {
      const previous = sets[entry.exerciseId];
      const exercise =
        previous ??
        workout.exercises?.find((row, i) => strengthExerciseId(row, i) === entry.exerciseId);
      const perSide = entry.sets.perSide ?? previous?.perSide;
      if (previous?.details && !entry.sets.details)
        fail('INVALID_EXERCISE', 'Keep the logged details when editing individual sets.');
      if (entry.sets.details && completion.strengthLoads) {
        delete completion.strengthLoads[entry.exerciseId];
        if (!Object.keys(completion.strengthLoads).length) delete completion.strengthLoads;
      }
      sets[entry.exerciseId] = {
        reps: entry.sets.reps,
        ...(entry.sets.measure ? { measure: entry.sets.measure } : {}),
        ...(entry.sets.details ? { details: entry.sets.details } : {}),
        ...(exercise?.movementId ? { movementId: exercise.movementId } : {}),
        ...(exercise?.variant ? { variant: exercise.variant } : {}),
        ...(perSide ? { perSide } : {}),
        exerciseName,
      };
    } else delete sets[entry.exerciseId];
  }
  if (Object.keys(sets).length) completion.strengthSets = sets;
  else delete completion.strengthSets;
}

export function handleCompletion(
  context: CommandContext,
  command: Extract<
    Command,
    {
      action:
        | 'workout.complete'
        | 'workout.logStrengthLoads'
        | 'workout.clearCompletion'
        | 'workout.link'
        | 'workout.unlink';
    }
  >,
): void {
  const { state, get } = context;
  switch (command.action) {
    case 'workout.logStrengthLoads': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      const completion = workout.completion;
      if (!completion || completion.status === 'skipped')
        return fail(
          'INVALID_COMPLETION',
          'Record a completed or partial workout before logging weights.',
        );
      const loads = { ...completion.strengthLoads };
      for (const { exerciseId, exerciseName, load } of command.loads) {
        const name = recordedExerciseName(workout, exerciseId, exerciseName);
        if (completion.strengthSets?.[exerciseId]?.details)
          fail('INVALID_EXERCISE', 'Edit the individual set weights for this exercise.');
        if (load === null) delete loads[exerciseId];
        else {
          const equipment =
            context.options.preserveUnreportedEquipment &&
            load.equipment === undefined &&
            load.weightKg > 0
              ? loads[exerciseId]?.equipment
              : load.equipment;
          loads[exerciseId] = {
            weightKg: load.weightKg,
            ...(equipment ? { equipment } : {}),
            exerciseName: name,
          };
        }
      }
      if (Object.keys(loads).length) completion.strengthLoads = loads;
      else delete completion.strengthLoads;
      break;
    }
    case 'workout.complete': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      if (isRest(workout)) fail('INVALID_COMPLETION', 'Rest days cannot have recorded completion.');
      const feedbackInput =
        command.values.feedback === undefined
          ? workout.completion?.feedback
          : context.options.actor === 'agent' && command.values.feedback
            ? { ...workout.completion?.feedback, ...command.values.feedback }
            : command.values.feedback;
      const feedback = feedbackInput ? { ...feedbackInput } : undefined;
      if (feedback && !feedback.limiters) delete feedback.limiters;
      if (feedback && !feedback.limiterNote) delete feedback.limiterNote;
      if (
        feedback?.injuryId &&
        feedback.injuryId !== workout.completion?.feedback?.injuryId &&
        !state.injuries.some((i) => i.id === feedback.injuryId)
      )
        fail('NOT_FOUND', 'Select an existing injury.');
      if (command.values.feedback && command.values.status === 'skipped')
        fail('INVALID_COMPLETION', 'A skipped workout cannot have feedback.');
      const values = completionValuesSchema.parse({
        durationSeconds: workout.completion?.durationSeconds ?? null,
        distanceMeters: workout.completion?.distanceMeters ?? null,
        ...(workout.completion?.elevationGainMeters != null
          ? { elevationGainMeters: workout.completion.elevationGainMeters }
          : {}),
        rpe: workout.completion?.rpe ?? null,
        reason: workout.completion?.reason ?? '',
        ...(workout.completion?.notes !== undefined ? { notes: workout.completion.notes } : {}),
        ...command.values,
        feedback:
          command.values.status !== 'skipped' && feedback && Object.values(feedback).some(Boolean)
            ? feedback
            : undefined,
      });
      if (workout.completion?.activityId) {
        const activity = state.activities.find(
          (candidate) => candidate.id === workout.completion?.activityId,
        );
        if (!activity) fail('NOT_FOUND', 'The linked activity does not exist.');
        if (values.status === 'skipped')
          fail(
            'HISTORY_CONFLICT',
            'Unlink the actual activity before marking the workout skipped.',
          );
        if (
          values.performedDate !== activity.localDate ||
          (command.values.durationSeconds != null &&
            command.values.durationSeconds !== activity.durationSeconds) ||
          (command.values.distanceMeters != null &&
            command.values.distanceMeters !== activity.distanceMeters) ||
          command.values.elevationGainMeters != null
        ) {
          fail(
            'HISTORY_CONFLICT',
            `${activityProviderLabel(activity.provider)} supplies the actual date, duration, distance and elevation gain. Unlink before entering different manual actuals.`,
          );
        }
        workout.completion = {
          ...workout.completion,
          status: values.status,
          feedback: values.feedback,
          reason: values.reason,
          ...(values.notes !== undefined ? { notes: values.notes } : {}),
          rpe: values.rpe,
          performedDate: activity.localDate,
          durationSeconds: activity.durationSeconds,
          distanceMeters: activity.distanceMeters,
        };
      } else {
        if (!effectiveDate(workout, state.plans))
          fail('INVALID_SCHEDULE', 'Schedule this plan before recording completion.');
        const skipped = values.status === 'skipped';
        if (!skipped && values.performedDate > todayInTimeZone(state.profile?.timezone))
          fail(
            'FUTURE_COMPLETION',
            'Record a completed or partial workout on today or an earlier date.',
          );
        if (skipped || values.elevationGainMeters == null) delete values.elevationGainMeters;
        workout.completion = {
          ...values,
          ...(!skipped && workout.completion?.strengthLoads
            ? { strengthLoads: workout.completion.strengthLoads }
            : {}),
          ...(!skipped && workout.completion?.strengthSets
            ? { strengthSets: workout.completion.strengthSets }
            : {}),
          source: 'manual',
          activityId: null,
          durationSeconds: skipped ? null : values.durationSeconds,
          distanceMeters: skipped ? null : values.distanceMeters,
          rpe: skipped ? null : values.rpe,
        };
      }
      if (command.exerciseSets) recordSets(workout, command.exerciseSets);
      break;
    }
    case 'workout.clearCompletion': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      if (isRest(workout)) fail('INVALID_COMPLETION', 'Rest days cannot have recorded completion.');
      if (workout.completion?.activityId)
        fail('HISTORY_CONFLICT', 'Use unlink to remove an imported completion.');
      workout.completion = null;
      break;
    }
    case 'workout.link': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      if (isRest(workout)) fail('INVALID_COMPLETION', 'Rest days cannot have recorded completion.');
      const activity = state.activities.find((candidate) => candidate.id === command.activityId);
      if (!activity) fail('NOT_FOUND', 'Imported activity does not exist.');
      if (!effectiveDate(workout, state.plans))
        fail('INVALID_SCHEDULE', 'Schedule this plan before linking an activity.');
      if (!canLinkSport(workout, activity))
        fail(
          'INVALID_LINK',
          'Link an activity with the same sport group and the prescribed subgroup.',
        );
      if (
        state.workouts.some(
          (candidate) =>
            candidate.id !== workout.id && candidate.completion?.activityId === activity.id,
        )
      )
        fail('ALREADY_LINKED', 'This activity is already linked to another workout.');
      if (workout.completion?.activityId && workout.completion.activityId !== activity.id)
        fail('ALREADY_LINKED', 'Unlink the current activity before linking another.');
      if (workout.completion?.status === 'skipped')
        fail('HISTORY_CONFLICT', 'Clear skipped completion before linking an actual activity.');
      workout.completion = {
        status: workout.completion?.status ?? 'completed',
        ...(workout.completion?.strengthLoads
          ? { strengthLoads: workout.completion.strengthLoads }
          : {}),
        ...(workout.completion?.strengthSets
          ? { strengthSets: workout.completion.strengthSets }
          : {}),
        source: activity.provider,
        performedDate: activity.localDate,
        durationSeconds: activity.durationSeconds,
        distanceMeters: activity.distanceMeters,
        activityId: activity.id,
        ...(workout.completion?.feedback ? { feedback: workout.completion.feedback } : {}),
        linkMethod: workout.completion?.activityId
          ? (workout.completion.linkMethod ?? 'manual')
          : (context.options.linkMethod ?? 'manual'),
        rpe: workout.completion?.rpe ?? null,
        reason: workout.completion?.reason ?? '',
        ...(workout.completion?.notes !== undefined ? { notes: workout.completion.notes } : {}),
      };
      break;
    }
    case 'workout.unlink': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      if (isRest(workout)) fail('INVALID_COMPLETION', 'Rest days cannot have recorded completion.');
      if (!workout.completion?.activityId)
        fail('INVALID_LINK', 'This workout has no linked activity.');
      // Old manual actuals are intentionally not an active fallback. Imported
      // activity remains in history and continues to count exactly once.
      workout.completion = null;
      break;
    }
  }
}
