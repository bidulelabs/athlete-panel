import {
  strengthExerciseId,
  type StrengthLoad,
  type StrengthLoadEdit,
  type Workout,
} from '@athlete-panel/contracts';
import { storedFromUnitField, unitFieldText } from './unit-field';

export const kilogramsPerPound = 0.45359237;

export function strengthLogRows({
  exercises,
  completion,
}: Pick<Workout, 'exercises' | 'completion'>) {
  const rows = (exercises ?? []).map((exercise, index) => {
    const id = strengthExerciseId(exercise, index);
    return { id, name: exercise.name, exercise, load: completion?.strengthLoads?.[id] };
  });
  const ids = new Set(rows.map((row) => row.id));
  // A later prescription edit can remove an exercise. The performed result keeps
  // its original name and stays visible and correctable in the session log.
  const allRows = [
    ...rows,
    ...Object.entries(completion?.strengthLoads ?? {}).flatMap(([id, load]) =>
      ids.has(id) ? [] : [{ id, name: load.exerciseName, exercise: undefined, load }],
    ),
  ];
  const counts = new Map<string, number>();
  for (const { name } of allRows) counts.set(name, (counts.get(name) ?? 0) + 1);
  return allRows.map((row, index) => ({
    ...row,
    label: counts.get(row.name)! > 1 ? `${row.name} (exercise ${index + 1})` : row.name,
  }));
}

export function weightUsedText(load: StrengthLoad | undefined, imperial: boolean): string {
  if (!load) return 'Unlogged';
  const factor = imperial ? kilogramsPerPound : 1;
  const weight = Number(unitFieldText(load.weightKg, factor)) || load.weightKg / factor;
  const label = `${weight} ${imperial ? 'lb' : 'kg'}${weight === 0 ? ' added' : ''}`;
  return [label, load.equipment].filter(Boolean).join(' · ');
}

export function strengthLoadChanges(
  before: Workout | null,
  after: Workout | null,
  imperial: boolean,
) {
  const exercises = new Map<string, string>();
  for (const workout of [before, after]) {
    const rows = workout ? strengthLogRows(workout) : [];
    for (const row of rows) exercises.set(row.id, row.label);
  }
  return [...exercises].flatMap(([id, name]) => {
    const a = before?.completion?.strengthLoads?.[id],
      b = after?.completion?.strengthLoads?.[id];
    if (a?.weightKg === b?.weightKg && a?.equipment === b?.equipment) return [];
    let previous = weightUsedText(a, imperial),
      next = weightUsedText(b, imperial);
    if (a && b && previous === next) {
      previous += ` (${a.weightKg} kg)`;
      next += ` (${b.weightKg} kg)`;
    }
    return [{ label: `Weight used · ${name}`, before: previous, after: next }];
  });
}

export function strengthLoadEdits(
  fields: FormData,
  workout: Workout,
  imperial: boolean,
): StrengthLoadEdit[] {
  return strengthLogRows(workout).flatMap(({ id: exerciseId, name, load: previous }) => {
    const field = fields.get(`weight-${exerciseId}`);
    if (field === null) return [];
    const weightKg = storedFromUnitField(
      field,
      previous?.weightKg,
      imperial ? kilogramsPerPound : 1,
    );
    const equipment = String(fields.get(`equipment-${exerciseId}`) ?? '').trim();
    if (weightKg === null && equipment)
      throw new Error(
        `Enter the total weight used for ${name}, or clear the equipment. Use 0 for bodyweight.`,
      );
    if (weightKg === (previous?.weightKg ?? null) && equipment === (previous?.equipment ?? ''))
      return [];
    const load = weightKg === null ? null : { weightKg, ...(equipment ? { equipment } : {}) };
    return [{ exerciseId, exerciseName: name, load }];
  });
}
