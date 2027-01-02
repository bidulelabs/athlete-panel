'use client';
import { Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ExerciseHistory } from './exercise-history';
import { MovementList, movementResults } from './movement-list';
import { repeatSet, withoutSet } from './set-drafts';
import { performedSets, strengthTarget } from './strength-comparison';
import { sessionLabel } from './strength-display';
import type { Attachment, ExerciseSetsEdit, RecordedSets } from '@athlete-panel/contracts';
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
import {
  Button,
  useConfirm,
  Checkbox,
  Field,
  Input,
  requestId,
  Textarea,
  NativeSelect,
} from '@athlete-panel/ui';
import { ArrowUp, Trash2, Plus } from 'lucide-react';
import {
  kilogramsPerPound,
  recordedSetsText,
  strengthLogRows,
  weightUsedText,
} from './strength-loads';
import { unitFieldText } from './unit-field';

type Exercise = NonNullable<Workout['exercises']>[number];
export function ExerciseEditor({
  benchmarkField,
  fileField,
  exercises,
  onChange,
  settings,
  locationId,
  imperial,
}: {
  exercises: Exercise[];
  benchmarkField?: (i: number) => ReactNode;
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
          <details>
            <summary>Exercise matching and counting</summary>
            <div className="form-grid">
              <Field
                label="Movement key"
                hint="Use the same key across names. Otherwise history matches the exercise name."
              >
                <Input
                  maxLength={100}
                  value={exercise.movementId ?? ''}
                  onChange={(e) => change(index, { movementId: e.target.value || undefined })}
                />
              </Field>
              <Field label="Variant">
                <Input
                  maxLength={100}
                  placeholder="e.g. Front foot elevated"
                  value={exercise.variant ?? ''}
                  onChange={(e) => change(index, { variant: e.target.value || undefined })}
                />
              </Field>
              <Field label="Count">
                <NativeSelect
                  value={exercise.measure ?? ''}
                  onChange={(e) =>
                    change(index, { measure: (e.target.value || undefined) as Exercise['measure'] })
                  }
                >
                  <option value="">From target</option>
                  <option value="reps">Reps</option>
                  <option value="hold">Timed hold</option>
                </NativeSelect>
              </Field>
              <Field label="Sides">
                <NativeSelect
                  value={exercise.perSide === undefined ? '' : String(exercise.perSide)}
                  onChange={(e) =>
                    change(index, {
                      perSide: e.target.value ? e.target.value === 'true' : undefined,
                    })
                  }
                >
                  <option value="">From target</option>
                  <option value="true">Per side</option>
                  <option value="false">Combined</option>
                </NativeSelect>
              </Field>
              <Field label="Load type">
                <NativeSelect
                  value={exercise.loadKind ?? ''}
                  onChange={(e) =>
                    change(index, {
                      loadKind: (e.target.value || undefined) as Exercise['loadKind'],
                    })
                  }
                >
                  <option value="">From target</option>
                  <option value="external">External weight</option>
                  <option value="assisted">Assisted</option>
                  <option value="bodyweight">Bodyweight</option>
                </NativeSelect>
              </Field>
            </div>
          </details>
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
          {benchmarkField?.(index)}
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
    exercise.loadKind === 'assisted' ? 'Assisted' : weight,
    exercise.loadKind === 'bodyweight' ? 'Bodyweight' : exercise.loadDescription,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ExerciseLoadFields({
  sessionNote,
  planned,
  edits,
  active,
  select,
  note,
  openSet,
  stage,
  date,
  fileField,
  workout,
  imperial,
  settings,
}: {
  workout: Workout;
  sessionNote?: ReactNode;
  planned?: string;
  edits: ExerciseSetsEdit[];
  active: number;
  select: (index: number) => void;
  note: (name: string) => void;
  openSet: (id: string, index?: number) => void;
  stage: (id: string, name: string, sets: RecordedSets | null) => void;
  date: string | null;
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
  const confirm = useConfirm();
  if (!rows.length) return null;
  return (
    <section aria-label="Weights and reps">
      <datalist id="equipment-used-options">
        {suggestions.map((d) => (
          <option key={d.id} value={d.name} />
        ))}
      </datalist>
      <MovementList
        rows={movementResults(rows, edits)}
        active={active}
        select={select}
        imperial={imperial}
        editing
        note={sessionNote}
        planned={planned}
        recorded={!!workout.completion}
      >
        {(index, selected) => {
          const { id, label, load, sets, exercise, name } = rows[index]!;
          const edit = edits.find((e) => e.exerciseId === id);
          const current = edit ? edit.sets : sets;
          const target = exercise && strengthTarget(exercise);
          const detailed =
            !!edit ||
            !!sets?.details ||
            (!sets && !load && (target?.measure === 'hold' || target?.loadKind === 'assisted'));
          return (
            <fieldset className="exercise-editor" key={id}>
              <legend>
                <small>
                  Exercise {index + 1} of {rows.length}
                </small>
                {label}
              </legend>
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
              {exercise?.instructions && (
                <details className="session-disclosure">
                  <summary>Instructions</summary>
                  <p>{exercise.instructions}</p>
                </details>
              )}
              {selected && exercise && (
                <ExerciseHistory
                  workoutId={workout.id}
                  date={date}
                  exercise={exercise}
                  imperial={imperial}
                />
              )}
              {detailed ? (
                <div aria-label="Performed sets">
                  {current &&
                    performedSets(current).map((s, i) => (
                      <div key={s.setId} className="strength-heading">
                        <span>
                          Set {i + 1} ·{' '}
                          {sessionLabel(
                            {
                              measure: current.measure ?? 'reps',
                              perSide: !!current.perSide,
                              sets: [s],
                            },
                            imperial,
                            true,
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="link"
                          aria-label={'Edit set ' + (i + 1)}
                          onClick={() => openSet(id, i)}
                        >
                          <Pencil size={14} />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={'Remove set ' + (i + 1)}
                          onClick={async () => {
                            if (
                              await confirm(
                                'Remove set ' + (i + 1) + ' from ' + label + ' in this draft?',
                                'Remove set',
                              )
                            )
                              stage(id, name, withoutSet(current, i));
                          }}
                        >
                          <Trash2 size={16} />
                        </Button>
                      </div>
                    ))}
                  {!current && <p>No sets recorded.</p>}
                </div>
              ) : (
                <details open={!!sets || !!load || rows.length <= 3} className="session-disclosure">
                  <summary>Enter multiple sets together</summary>
                  <div className="form-grid quick-totals">
                    <p className="form-footnote">
                      Shared load · 0 for bodyweight, blank if unknown.
                    </p>
                    <Field label={`Weight used · ${imperial ? 'lb' : 'kg'}`}>
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        name={`weight-${id}`}
                        placeholder="Unknown"
                        defaultValue={unitFieldText(
                          load?.weightKg,
                          imperial ? kilogramsPerPound : 1,
                        )}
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
                </details>
              )}
              {current &&
                exercise?.sets &&
                current.reps.length >= exercise.sets &&
                index + 1 < rows.length && (
                  <Button
                    type="button"
                    variant="link"
                    disabled={(current?.reps.length ?? 0) >= 100}
                    onClick={() => openSet(id)}
                  >
                    <Plus size={14} />
                    Extra set
                  </Button>
                )}
              {current?.details && current.reps.length < 100 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => stage(id, name, repeatSet(current))}
                >
                  Repeat last set
                </Button>
              )}
              {exercise && (
                <Button type="button" variant="link" onClick={() => note(name)}>
                  Substitution or skip…
                </Button>
              )}
              {exercise && fileField?.(id, index)}
            </fieldset>
          );
        }}
      </MovementList>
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
      {instructions && (
        <details className="session-disclosure">
          <summary>Instructions</summary>
          <p className="prescription-note">{instructions}</p>
        </details>
      )}
    </>
  );
}

export function ExercisePrescription({
  overview,
  onSelectExercise,
  history,
  logSet,
  attachments = [],
  exercises,
  imperial,
  completion,
}: {
  exercises: Exercise[];
  imperial: boolean;
  overview?: ReactNode;
  history?: { workoutId: string; date: string | null };
  onSelectExercise?: (id: string) => void;
  logSet?: (id: string, index?: number | 'repeat') => void;
  attachments?: Attachment[];
  completion?: Completion | null;
}) {
  const [active, select] = useState(0);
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
      <MovementList
        overview={overview}
        rows={movementResults(rows, [])}
        active={Math.min(active, rows.length - 1)}
        select={(i) => {
          select(i);
          const row = rows[i];
          if (row) onSelectExercise?.(row.id);
        }}
        recorded={!!recorded}
        imperial={imperial}
      >
        {(i, selected) => {
          const { id, label, exercise, load, sets } = rows[i]!;
          return (
            <div className="prescription-step">
              <small className="exercise-index">
                Exercise {i + 1} of {rows.length}
              </small>
              <div className="strength-heading">
                {(logSet || history) && (
                  <strong>
                    {label}
                    {exercise?.variant ? ' · ' + exercise.variant : ''}
                  </strong>
                )}
                {logSet && exercise && (sets?.reps.length ?? 0) < 100 && (
                  <Button
                    variant="link"
                    type="button"
                    aria-label={'Log set · ' + label}
                    onClick={() => logSet(id)}
                  >
                    <Plus size={14} />
                    Log set
                  </Button>
                )}
              </div>
              {exercise ? (
                <ExerciseTarget exercise={exercise} imperial={imperial} />
              ) : (
                <p>No longer prescribed</p>
              )}
              {sets?.details && logSet && (
                <>
                  {performedSets(sets).map((set, i) => (
                    <Button
                      key={set.setId}
                      type="button"
                      className="recorded-set"
                      variant="ghost"
                      onClick={() => logSet(id, i)}
                    >
                      <span className="sr-only">Edit set {i + 1} · </span>
                      <span aria-hidden>Set {i + 1} · </span>{' '}
                      {sessionLabel(
                        { measure: sets.measure ?? 'reps', perSide: !!sets.perSide, sets: [set] },
                        imperial,
                        true,
                      )}
                      <Pencil size={14} />
                    </Button>
                  ))}
                  {sets.reps.length < 100 && (
                    <Button type="button" variant="outline" onClick={() => logSet(id, 'repeat')}>
                      Repeat last set
                    </Button>
                  )}
                </>
              )}
              {selected && exercise && history && (
                <ExerciseHistory {...history} exercise={exercise} imperial={imperial} />
              )}
              {recorded && (!sets?.details || !logSet) && (
                <dl className="exercise-load-comparison" aria-label="Recorded results">
                  {!sets?.details && (
                    <div>
                      <dt>Weight used</dt>
                      <dd>{weightUsedText(load, imperial)}</dd>
                    </div>
                  )}
                  {sets && (!sets.details || !logSet) && (
                    <div>
                      <dt>{sets.details ? 'Performed sets' : 'Reps performed'}</dt>
                      <dd>{recordedSetsText(sets, imperial)}</dd>
                    </div>
                  )}
                </dl>
              )}
              <AttachedFiles links={attachments.filter((l) => l.exerciseId === id)} />
            </div>
          );
        }}
      </MovementList>
      {!!missing.size && (
        <ol className="prescription-list" role="list">
          {Array.from(missing, ([id, name]) => (
            <li key={id} className="prescription-step">
              <strong>{name}</strong>
              <p>No longer prescribed</p>
              <AttachedFiles links={attachments.filter((l) => l.exerciseId === id)} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
