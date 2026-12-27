import { duplicateChildId } from '../identities';
import {
  strengthExerciseId,
  workoutSchema,
  type Command,
  type Workout,
  type StrengthExercise,
} from '@athlete-panel/contracts';
import { effectiveDate } from '../../dates';
import { recordedSportConflict } from '../../recorded-sport';
import type { CommandContext } from '../context';
import { fail } from '../errors';
import { bucket, equal } from '../state';
import { deleteRehearsalsWithoutRaceOrSession } from './rehearsal';

// Corrections refer to the starting workout and its existing recording. Process them
// before any new link so either command order checks the same final sport and revision.
export function correctRecordedSports({ state, get }: CommandContext, commands: Command[]) {
  const corrected = new Set<string>();
  for (const command of commands) {
    if (command.action !== 'workout.correctSport') continue;
    const workout = get(state.workouts, command.id, command.expectedRevision);
    if (corrected.has(workout.id))
      fail('HISTORY_CONFLICT', 'Choose one final sport for each workout.');
    const activityId = workout.completion?.activityId;
    const recording = activityId ? state.activities.find((a) => a.id === activityId) : undefined;
    if ((recording?.revision ?? null) !== command.expectedActivityRevision)
      fail('STALE_REVISION', 'The recording changed. Reload before correcting the sport.');
    const { sport, sportSubgroup } = command.values;
    const conflict = recordedSportConflict(workout, command.values, recording);
    if (conflict) fail(conflict.code, conflict.message);
    if (workout.sport === sport && (workout.sportSubgroup ?? null) === sportSubgroup)
      fail('INVALID_SPORT', 'Choose a different sport or subgroup.');
    workout.sport = sport;
    workout.sportSubgroup = sportSubgroup;
    corrected.add(workout.id);
  }
  if (!corrected.size) return;
  for (const command of commands) {
    if (
      (command.action === 'workout.clearCompletion' ||
        command.action === 'workout.unlink' ||
        (command.action === 'workout.complete' && command.values.status === 'skipped')) &&
      corrected.has(command.id)
    )
      fail('HISTORY_CONFLICT', 'Keep the recorded result when correcting a workout sport.');
  }
}

// Older API clients may still send exercises without IDs. Keep an unambiguous
// existing row by name. Never give a new row the former occupant's recorded load.
function keepLoggedExerciseIds(workout: Workout, next: StrengthExercise[]): StrengthExercise[] {
  const previous = (workout.exercises ?? []).map((exercise, index) => ({
    ...exercise,
    id: strengthExerciseId(exercise, index),
  }));
  const namedIds = new Set(next.flatMap((exercise) => (exercise.id ? [exercise.id] : [])));
  return next.map((exercise, index) => {
    if (exercise.id) return exercise;
    const matches = previous.filter((row) => row.name === exercise.name && !namedIds.has(row.id));
    const unique =
      matches.length === 1 &&
      next.filter((row) => !row.id && row.name === exercise.name).length === 1;
    // A reviewed proposal runs twice. A replacement must get the same fresh ID in both runs.
    return {
      ...exercise,
      id: unique
        ? matches[0]!.id
        : duplicateChildId(workout.id, `exercise:${workout.revision}:${index}:${exercise.name}`),
    };
  });
}

export function handleWorkout(
  context: CommandContext,
  command: Extract<
    Command,
    {
      action:
        | 'workout.create'
        | 'workout.update'
        | 'workout.delete'
        | 'workout.duplicate'
        | 'workout.reorder';
    }
  >,
): void {
  const { state, createId, get, checkSchedule, pendingForAgent, ordering } = context;
  if (command.action === 'workout.create' || command.action === 'workout.update') {
    const location = command.values.trainingLocationId;
    const current =
      command.action === 'workout.update'
        ? state.workouts.find((w) => w.id === command.id)
        : undefined;
    if (
      location &&
      location !== 'bodyweight' &&
      location !== current?.trainingLocationId &&
      !state.profile?.equipmentPreferences?.locations.some((l) => l.id === location && !l.archived)
    )
      fail('INVALID_LOCATION', 'Choose an active training location or leave it unspecified.');
  }
  switch (command.action) {
    case 'workout.create': {
      checkSchedule(command.values.schedule);
      const workout = workoutSchema.parse({
        ...command.values,
        id: createId(command.values.id),
        revision: 1,
        completion: null,
      });
      state.workouts.push(workout);
      ordering.place(workout, command.values.order);
      break;
    }
    case 'workout.update': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      pendingForAgent(workout);
      if (command.values.schedule) {
        checkSchedule(command.values.schedule);
        if (workout.completion && !equal(workout.schedule, command.values.schedule))
          fail(
            'HISTORY_CONFLICT',
            'Clear completion or unlink the activity before moving this workout.',
          );
      }
      if (
        workout.completion &&
        (('sport' in command.values && command.values.sport !== workout.sport) ||
          ('sportSubgroup' in command.values &&
            (command.values.sportSubgroup ?? null) !== (workout.sportSubgroup ?? null)) ||
          ('kind' in command.values && command.values.kind !== (workout.kind ?? 'workout')))
      )
        fail(
          'HISTORY_CONFLICT',
          workout.completion.status === 'skipped'
            ? 'Clear the skipped completion before changing its sport.'
            : 'Use Correct sport in workout details to change the sport of a recorded workout.',
        );
      const oldBucket = bucket(workout, state);
      const exercises = command.values.exercises;
      const loggedExercises =
        (workout.completion || workout.exercises?.some((row) => row.id)) &&
        exercises &&
        !equal(workout.exercises, exercises)
          ? keepLoggedExerciseIds(workout, exercises)
          : undefined;
      Object.assign(workout, command.values, loggedExercises ? { exercises: loggedExercises } : {});
      // A rest day cannot inherit a location that may be hidden from the proposing agent.
      if (command.values.kind === 'rest' && command.values.trainingLocationId === undefined)
        delete workout.trainingLocationId;
      if (oldBucket !== bucket(workout, state) || command.values.order !== undefined)
        ordering.place(workout, command.values.order ?? 10000);
      break;
    }
    case 'workout.delete': {
      const workout = get(state.workouts, command.id, command.expectedRevision);
      pendingForAgent(workout);
      if (workout.completion)
        fail(
          'HISTORY_CONFLICT',
          'Clear completion or unlink the activity before deleting this workout.',
        );
      state.workouts = state.workouts.filter((item) => item.id !== workout.id);
      deleteRehearsalsWithoutRaceOrSession(state);
      ordering.remove(workout);
      break;
    }
    case 'workout.duplicate': {
      const original = get(state.workouts, command.id, command.expectedRevision);
      checkSchedule(command.values.schedule);
      const copy: Workout = {
        ...structuredClone(original),
        id: createId(command.values.id),
        revision: 1,
        title: command.values.title ?? `${original.title} (copy)`,
        schedule: command.values.schedule,
        completion: null,
      };
      context.options.workoutCopies?.set(copy.id, original.id);
      state.workouts.push(copy);
      ordering.place(copy, 10000);
      break;
    }
    case 'workout.reorder': {
      const desired = command.workouts.map((entry) =>
        get(state.workouts, entry.id, entry.expectedRevision),
      );
      if (new Set(desired.map((item) => item.id)).size !== desired.length)
        fail('INVALID_ORDER', 'A reorder cannot contain duplicate workouts.');
      const existing = state.workouts.filter(
        (item) => effectiveDate(item, state.plans) === command.date,
      );
      if (
        existing.length !== desired.length ||
        desired.some((item) => effectiveDate(item, state.plans) !== command.date)
      )
        fail(
          'INVALID_ORDER',
          'A reorder must contain every workout on the selected day, exactly once.',
        );
      desired.forEach((item, index) => {
        pendingForAgent(item);
        item.order = index + 1;
      });
      break;
    }
  }
}
