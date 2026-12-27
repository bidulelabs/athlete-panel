import {
  strengthExerciseId,
  recordedSetsSchema,
  type ExerciseSetsEdit,
  type PerformedSetDetail,
  type RecordedSets,
  type Completion,
  type StrengthLoad,
  type StrengthLoadEdit,
  type Workout,
} from '@athlete-panel/contracts';
import { performedSets } from './strength-comparison';
import { sessionLabel } from './strength-display';
import { kilogramsPerPound, storedFromUnitField, unitFieldText } from './unit-field';

export { kilogramsPerPound };

export function recordedExerciseResultsText(completion: Completion | null | undefined) {
  return [
    Object.keys(completion?.strengthLoads ?? {}).length && 'recorded weights',
    Object.keys(completion?.strengthSets ?? {}).length && 'recorded sets',
  ]
    .filter(Boolean)
    .map((field) => `, ${field}`)
    .join('');
}

export function strengthLogRows({
  exercises,
  completion,
}: Pick<Workout, 'exercises' | 'completion'>) {
  const rows = (exercises ?? []).map((exercise, index) => {
    const id = strengthExerciseId(exercise, index);
    return {
      id,
      name: exercise.name,
      exercise,
      load: completion?.strengthLoads?.[id],
      sets: completion?.strengthSets?.[id],
    };
  });
  const ids = new Set(rows.map((row) => row.id));
  // A later prescription edit can remove an exercise. The performed result keeps
  // its original name and stays visible and correctable in the session log.
  const allRows = [
    ...rows,
    ...Object.entries({ ...completion?.strengthLoads, ...completion?.strengthSets }).flatMap(
      ([id, entry]) =>
        ids.has(id)
          ? []
          : [
              {
                id,
                name: entry.exerciseName,
                exercise: undefined,
                load: completion?.strengthLoads?.[id],
                sets: completion?.strengthSets?.[id],
              },
            ],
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

export function recordedSetsText(sets: RecordedSets | undefined, imperial = false) {
  if (!sets) return 'Unlogged';
  if (sets.details)
    return sessionLabel(
      { measure: sets.measure ?? 'reps', perSide: !!sets.perSide, sets: performedSets(sets) },
      imperial,
    );
  return `${sets.reps.map((count) => count ?? '?').join(', ')} reps${sets.perSide ? ' per side' : ''}`;
}

// Names and rounded display weights can coincide. Include the precise stored
// values for affected sets so the owner can still review the actual edit.
function exactSetDetail(d: PerformedSetDetail) {
  return [
    'ID ' + d.id,
    d.loadKind,
    d.durationSeconds != null && d.durationSeconds + ' s',
    d.weightKg != null && d.weightKg + ' kg total',
    d.assistanceKg != null && d.assistanceKg + ' kg assistance',
    ...(d.equipment ?? []).map((item) =>
      [
        item.equipmentId,
        item.customName,
        (item.quantity ?? 1) +
          ' × ' +
          (item.unitWeightKg == null ? '?' : item.unitWeightKg + ' kg'),
      ]
        .filter(Boolean)
        .join(' '),
    ),
    d.description,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function strengthLoadChanges(
  before: Workout | null,
  after: Workout | null,
  imperial: boolean,
  field: 'strengthLoads' | 'strengthSets' = 'strengthLoads',
) {
  const exercises = new Map<string, string>();
  for (const workout of [before, after]) {
    const rows = workout ? strengthLogRows(workout) : [];
    for (const row of rows) exercises.set(row.id, row.label);
  }
  return [...exercises].flatMap(([id, name]) => {
    if (field === 'strengthSets') {
      const a = before?.completion?.strengthSets?.[id];
      const b = after?.completion?.strengthSets?.[id];
      let previous = recordedSetsText(a, imperial);
      let next = recordedSetsText(b, imperial);
      const detailed = a?.details || b?.details;
      if (previous === next) {
        const was = a?.details ?? [];
        const now = b?.details ?? [];
        const changed = Array.from(
          { length: Math.max(was.length, now.length) },
          (_, i) => i,
        ).filter((i) => JSON.stringify(was[i]) !== JSON.stringify(now[i]));
        if (!changed.length) return [];
        const describe = (items: PerformedSetDetail[]) =>
          changed
            .map(
              (i) =>
                'Set ' + (i + 1) + ' · ' + (items[i] ? exactSetDetail(items[i]) : 'No set details'),
            )
            .join(' / ');
        previous += ' · ' + describe(was);
        next += ' · ' + describe(now);
      }
      return [
        {
          label: `${detailed ? 'Performed sets' : 'Reps per set'} · ${name}`,
          before: previous,
          after: next,
        },
      ];
    }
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

export function strengthSetEdits(fields: FormData, workout: Workout): ExerciseSetsEdit[] {
  return strengthLogRows(workout).flatMap(({ id, name, sets: previous }) => {
    const field = fields.get(`reps-${id}`);
    if (field === null) return [];
    const text = String(field).trim();
    const perSide = fields.get(`per-side-${id}`) === 'on';
    if (!text && perSide)
      throw new Error(
        `Enter reps per set for ${name} when counting per side. Use ? for an unknown count, or uncheck per-side counting to clear the sets.`,
      );
    const reps = text.split(',').map((part) => {
      const value = part.trim();
      return value === '?' ? null : /^\d+$/.test(value) ? Number(value) : NaN;
    });
    const sets = text ? { reps, ...(perSide || previous?.perSide ? { perSide } : {}) } : null;
    if (sets && !recordedSetsSchema.safeParse(sets).success)
      throw new Error(
        `Enter one rep count per set for ${name}, separated by commas. Use ? for an unknown count.`,
      );
    if (recordedSetsText(previous) === recordedSetsText(sets ?? undefined)) return [];
    return [{ exerciseId: id, exerciseName: name, sets }];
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
