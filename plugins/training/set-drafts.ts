import {
  type ExerciseSetsEdit,
  type Workout,
  type RecordedSets,
  type StrengthLoad,
  type PerformedSetDetail,
} from '@athlete-panel/contracts';
import { requestId } from '@athlete-panel/ui';
import { strengthLoadEdits, strengthSetEdits, strengthLogRows } from './strength-loads';
import type { SetDraft } from './set-editor';

export function draftSet(
  workout: Workout,
  id: string,
  edits: ExerciseSetsEdit[],
  imperial: boolean,
  form?: HTMLFormElement | null,
  index?: number,
): SetDraft {
  const row = strengthLogRows(workout).find((r) => r.id === id)!;
  const edited = edits.find((e) => e.exerciseId === id);
  let sets: RecordedSets | undefined = edited ? (edited.sets ?? undefined) : row.sets;
  let load: StrengthLoad | undefined = row.load;
  if (form && !edited && !sets?.details) {
    const fields = new FormData(form);
    const entered = strengthSetEdits(fields, workout).find((e) => e.exerciseId === id);
    const changed = strengthLoadEdits(fields, workout, imperial).find((e) => e.exerciseId === id);
    if (entered) sets = entered.sets ?? undefined;
    if (changed)
      load = changed.load
        ? { weightKg: changed.load.weightKg, equipment: changed.load.equipment ?? undefined }
        : undefined;
  }
  if (sets && !sets.details) {
    // Preserve each already recorded result when switching from one shared total.
    sets = {
      reps: sets.reps,
      perSide: sets.perSide,
      measure: 'reps',
      details: sets.reps.map((): PerformedSetDetail => ({
        id: requestId(),
        loadKind: load?.weightKg === 0 ? 'bodyweight' : load ? 'external' : 'unknown',
        weightKg: load?.weightKg || undefined,
        description: load?.equipment,
      })),
    };
  }
  const exercise = row.exercise ?? { name: row.name };
  return {
    id,
    exercise,
    load: sets || edited ? undefined : load,
    index: index ?? sets?.reps.length ?? 0,
    sets,
    planned: [exercise.sets && exercise.sets + ' ×', exercise.repetitions]
      .filter(Boolean)
      .join(' '),
  };
}

export function withoutSet(sets: RecordedSets, index: number): RecordedSets | null {
  if (sets.reps.length === 1) return null;
  return {
    measure: sets.measure,
    perSide: sets.perSide,
    reps: sets.reps.filter((_, i) => i !== index),
    details: sets.details?.filter((_, i) => i !== index),
  };
}

/** A repeat is a new performed set. Its predecessor remains independently editable. */
export function repeatSet(sets: RecordedSets): RecordedSets {
  const prior = sets.details?.at(-1);
  if (!prior || sets.reps.length >= 100)
    throw new Error('Review the last set before repeating it.');
  return {
    ...sets,
    reps: [...sets.reps, sets.reps.at(-1) ?? null],
    details: [...sets.details!, { ...prior, id: requestId() }],
  };
}
