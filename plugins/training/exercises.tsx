'use client';
import type { ReactNode } from 'react';
import type { Attachment } from '@athlete-panel/contracts';
import { AttachedFiles } from './file-viewer';
type FileFieldRenderer = (id: string, index: number) => ReactNode;

import { PrescriptionFields } from './equipment-fields';
import { prescriptionEquipment, trainingLocation } from './equipment';
import {
  equipmentDefinitions,
  totalEquipmentWeight,
  type EquipmentPreferences,
  strengthExerciseId,
  type Completion,
  type Workout,
} from '@athlete-panel/contracts';
import { Button, Checkbox, Field, Input, requestId, Textarea } from '@athlete-panel/ui';
import { ArrowUp, Trash2 } from 'lucide-react';
import {
  kilogramsPerPound,
  recordedSetsText,
  strengthLogRows,
  weightUsedText,
} from './strength-loads';
import { unitFieldText } from './unit-field';

type Exercise = NonNullable<Workout['exercises']>[number];
export function ExerciseEditor({
  fileField,
  exercises,
  onChange,
  settings,
  locationId,
  imperial,
}: {
  exercises: Exercise[];
  fileField?: FileFieldRenderer;
  settings?: EquipmentPreferences;
  locationId?: string;
  onChange: (value: Exercise[]) => void;
  imperial: boolean;
}) {
  const change = (index: number, patch: Partial<Exercise>) =>
    onChange(exercises.map((exercise, i) => (i === index ? { ...exercise, ...patch } : exercise)));
  const numeric = (value: string) => (value === '' ? null : Number(value));
  return (
    <section aria-label="Strength exercises">
      <div className="section-heading">
        <h3>Exercises</h3>
        <Button
          variant="link"
          type="button"
          disabled={exercises.length >= 100}
          onClick={() => onChange([...exercises, { id: requestId(), name: '', repetitions: '' }])}
        >
          Add exercise
        </Button>
      </div>
      {exercises.map((exercise, index) => (
        <fieldset key={strengthExerciseId(exercise, index)} className="exercise-editor">
          <legend>Exercise {index + 1}</legend>
          <Field label="Exercise name">
            <Input
              required
              maxLength={255}
              value={exercise.name}
              onChange={(event) => change(index, { name: event.target.value })}
            />
          </Field>
          <PrescriptionFields
            settings={settings}
            locationId={locationId}
            imperial={imperial}
            rows={exercise.equipment}
            change={(equipment) => {
              const total = totalEquipmentWeight(equipment);
              change(index, {
                equipment: equipment.length ? equipment : undefined,
                ...(total != null || totalEquipmentWeight(exercise.equipment) != null
                  ? { weightKg: total ?? null }
                  : {}),
              });
            }}
          />
          <div className="form-grid three">
            <Field label="Sets">
              <Input
                type="number"
                min="1"
                step="1"
                value={exercise.sets ?? ''}
                onChange={(event) => change(index, { sets: numeric(event.target.value) })}
              />
            </Field>
            <Field label="Repetitions or hold">
              <Input
                maxLength={255}
                placeholder="8–10, AMRAP, 30 sec"
                value={exercise.repetitions ?? ''}
                onChange={(event) => change(index, { repetitions: event.target.value })}
              />
            </Field>
            {totalEquipmentWeight(exercise.equipment) == null && (
              <Field label={`Weight · ${imperial ? 'lb' : 'kg'}`}>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={
                    exercise.weightKg == null
                      ? ''
                      : Number((exercise.weightKg * (imperial ? 2.2046226218 : 1)).toFixed(4))
                  }
                  onChange={(event) =>
                    change(index, {
                      weightKg:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value) / (imperial ? 2.2046226218 : 1),
                    })
                  }
                />
              </Field>
            )}
            <Field label="Load description">
              <Input
                maxLength={1000}
                placeholder="Bodyweight, band, per hand…"
                value={exercise.loadDescription ?? ''}
                onChange={(event) => change(index, { loadDescription: event.target.value })}
              />
            </Field>
            <Field label="Rest · seconds">
              <Input
                type="number"
                min="0"
                step="any"
                value={exercise.restSeconds ?? ''}
                onChange={(event) => change(index, { restSeconds: numeric(event.target.value) })}
              />
            </Field>
          </div>
          <Field label="Instructions">
            <Textarea
              rows={2}
              maxLength={4000}
              value={exercise.instructions ?? ''}
              onChange={(event) => change(index, { instructions: event.target.value })}
            />
          </Field>
          {fileField?.(strengthExerciseId(exercise, index), index)}
          <div className="filter-row">
            <Button
              variant="ghost"
              type="button"
              disabled={index === 0}
              aria-label={`Move exercise ${index + 1} earlier`}
              onClick={() => {
                const next = [...exercises];
                [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                onChange(next);
              }}
            >
              <ArrowUp size={16} /> Move earlier
            </Button>
            <Button
              variant="ghost"
              type="button"
              aria-label={`Remove exercise ${index + 1}`}
              onClick={() => onChange(exercises.filter((_, i) => i !== index))}
            >
              <Trash2 size={16} /> Remove
            </Button>
          </div>
        </fieldset>
      ))}
    </section>
  );
}

function plannedLoad(exercise: Exercise, imperial: boolean) {
  const total = totalEquipmentWeight(exercise.equipment) ?? exercise.weightKg;
  const weight =
    total == null
      ? null
      : `${Number((total / (imperial ? kilogramsPerPound : 1)).toFixed(2))} ${imperial ? 'lb' : 'kg'} ${total === 0 ? 'added' : 'total'}`;
  return [
    ...(exercise.equipment ?? []).map((row) => prescriptionEquipment(row, imperial)),
    weight,
    exercise.loadDescription,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ExerciseLoadFields({
  fileField,
  workout,
  imperial,
  settings,
}: {
  workout: Workout;
  imperial: boolean;
  fileField?: FileFieldRenderer;
  settings?: EquipmentPreferences;
}) {
  const location = trainingLocation(settings, workout.trainingLocationId);
  const suggestions = equipmentDefinitions(settings).filter(
    (d) =>
      d.id === 'bodyweight' ||
      (location?.mode !== 'bodyweight' && location?.items.some((i) => i.equipmentId === d.id)),
  );
  const rows = strengthLogRows(workout);
  if (!rows.length) return null;
  return (
    <section aria-label="Weights and reps">
      <h3>Weights and reps</h3>
      <datalist id="equipment-used-options">
        {suggestions.map((d) => (
          <option key={d.id} value={d.name} />
        ))}
      </datalist>
      <p className="form-footnote">
        Enter the total added weight. Use 0 for bodyweight or leave it blank if unknown.
      </p>
      {rows.map(({ id, label, load, sets, exercise }, index) => {
        return (
          <fieldset className="exercise-editor" key={id}>
            <legend>{label}</legend>
            {exercise &&
              (exercise.sets != null ||
                exercise.repetitions ||
                plannedLoad(exercise, imperial)) && (
                <p className="form-footnote">
                  Prescribed:{' '}
                  {[
                    exercise.sets != null && `${exercise.sets} sets`,
                    exercise.repetitions,
                    plannedLoad(exercise, imperial),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            <div className="form-grid">
              <Field label={`Weight used · ${imperial ? 'lb' : 'kg'}`}>
                <Input
                  type="number"
                  step="any"
                  min="0"
                  name={`weight-${id}`}
                  placeholder="Unknown"
                  defaultValue={unitFieldText(load?.weightKg, imperial ? kilogramsPerPound : 1)}
                />
              </Field>
              <Field label="Equipment used">
                <Input
                  list="equipment-used-options"
                  name={`equipment-${id}`}
                  maxLength={255}
                  defaultValue={load?.equipment ?? ''}
                  placeholder="e.g. 2 × 8 kg kettlebells"
                />
              </Field>
              <Field
                label="Reps per set"
                hint="Separate sets with commas. Use ? for an unknown count."
              >
                <Input
                  name={`reps-${id}`}
                  placeholder="e.g. 8, 8, 6"
                  defaultValue={sets?.reps.map((count) => count ?? '?').join(', ') ?? ''}
                />
              </Field>
              <label className="checkbox-row">
                <Checkbox name={`per-side-${id}`} defaultChecked={sets?.perSide === true} />
                Reps counted per side
              </label>
            </div>
            {exercise && fileField?.(id, index)}
          </fieldset>
        );
      })}
    </section>
  );
}

function ExerciseTarget({ exercise, imperial }: { exercise: Exercise; imperial: boolean }) {
  const { sets, repetitions, restSeconds, instructions } = exercise;
  const target =
    sets == null
      ? repetitions
      : repetitions
        ? `${sets} × ${repetitions}`
        : `${sets} ${sets === 1 ? 'set' : 'sets'}`;
  const load = plannedLoad(exercise, imperial);
  return (
    <>
      {(target || restSeconds != null) && (
        <div className="exercise-target">
          {target && <strong>{target}</strong>}
          {restSeconds != null && <span>Rest {restSeconds} s</span>}
        </div>
      )}
      {load && <p>Planned load · {load}</p>}
      {instructions && <p className="prescription-note">{instructions}</p>}
    </>
  );
}

export function ExercisePrescription({
  attachments = [],
  exercises,
  imperial,
  completion,
}: {
  exercises: Exercise[];
  imperial: boolean;
  attachments?: Attachment[];
  completion?: Completion | null;
}) {
  const rows = strengthLogRows({ exercises, completion: completion ?? null });
  const missing = new Map(
    attachments.flatMap((l) =>
      l.exerciseId && !rows.some((r) => r.id === l.exerciseId)
        ? [[l.exerciseId, l.exerciseName] as const]
        : [],
    ),
  );
  if (!rows.length && !missing.size) return null;
  const recorded = completion && completion.status !== 'skipped';
  return (
    <section className="inspector-section prescription" aria-label="Strength prescription">
      <h3>Exercises</h3>
      <ol className="prescription-list" role="list">
        {rows.map(({ id, label, exercise, load, sets }) => (
          <li key={id} className="prescription-step">
            <strong>{label}</strong>
            {exercise ? (
              <ExerciseTarget exercise={exercise} imperial={imperial} />
            ) : (
              <p>No longer prescribed</p>
            )}
            {recorded && (
              <dl className="exercise-load-comparison" aria-label="Recorded results">
                <div>
                  <dt>Weight used</dt>
                  <dd>{weightUsedText(load, imperial)}</dd>
                </div>
                {sets && (
                  <div>
                    <dt>Reps performed</dt>
                    <dd>{recordedSetsText(sets)}</dd>
                  </div>
                )}
              </dl>
            )}
            <AttachedFiles links={attachments.filter((l) => l.exerciseId === id)} />
          </li>
        ))}
        {Array.from(missing, ([id, name]) => (
          <li key={id} className="prescription-step">
            <strong>{name}</strong>
            <p>No longer prescribed</p>
            <AttachedFiles links={attachments.filter((l) => l.exerciseId === id)} />
          </li>
        ))}
      </ol>
    </section>
  );
}
