'use client';

import { useBenchmarkDraft } from './benchmark-editor';
import { WorkoutBenchmarks } from './benchmark-history';
import { LimitationFields } from './limitation-fields';
import { linkedRaceReport } from './reported-feedback';
import {
  canLinkSport,
  isRest,
  strengthExerciseId,
  type ActivityProvider,
  type CommandInput,
  type Plan,
  type Schedule,
  type Workout,
  type WorkoutFeedback,
  type ExerciseSetsEdit,
  type RecordedSets,
  type WorkoutStep,
  type WorkoutIssue,
  type ImportProvider,
} from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  distance,
  duration,
  elevation,
  EmptyState,
  ErrorMessage,
  ExtensionSlot,
  Field,
  Input,
  localDate,
  MarkdownContent,
  Modal,
  NativeSelect,
  requestId,
  sportLabel,
  SubmitButton,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  useAction,
  useConfirm,
  useWorkspace,
  WorkspaceDraftForm,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  ChevronDown,
  ArrowDown,
  ArrowUp,
  Copy,
  Edit3,
  Link2,
  Plus,
  Repeat2,
  Trash2,
  X,
} from 'lucide-react';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, effectiveDate, todayInTimeZone } from './dates';
import { sortPlans } from './plan-order';
import { workoutDeleteQuestion } from './delete-questions';
import { matchingDate } from './activity-matching';
import {
  completionDuration,
  FeedbackSummary,
  WorkoutStatus,
  WorkoutSource,
} from './completion-state';
import { WorkoutReviewPanel } from './workout-review-panel';
import { reviewWorkout } from './workout-review';
import {
  LinkedActivityBlock,
  LinkedResults,
  UnlinkActivityDialog,
  WorkoutActivityDialogContext,
} from './linked-activity';
import { TrainingLocationField } from './equipment-fields';
import { SetEditor, type SetDraft } from './set-editor';
import { draftSet } from './set-drafts';
import { ExerciseEditor, ExerciseLoadFields } from './exercises';
import { recordedExerciseResultsText, strengthLoadEdits, strengthSetEdits } from './strength-loads';
import { storedFromUnitField, unitFieldText } from './unit-field';
import { SportFields } from './sport-fields';
import { WorkoutSportEditor } from './workout-sport-editor';
import { usualSport } from './usual-sport';
import { useFileDraft, useWorkoutFiles, FileField } from './files-ui';
import { useEditReview } from './edit-review';
import { InspectorCompletion, useInspectorCompletion } from './inspector-completion';
import { workoutValidators } from '../../instance/registry.workout-validators';
import type { Units } from './pace';
import { IntervalRow, CheckedField, IssueText } from './interval-fields';

export async function mutate(
  request: PluginPageProps['request'],
  commands: CommandInput[],
  idempotencyKey = requestId(),
) {
  return request('training', 'mutate', { commands, idempotencyKey });
}

function withoutDefaultsStoredAsAbsent(values: Record<string, unknown>, stored: Workout) {
  const storedAsAbsent = (key: string, value: unknown) =>
    (stored as Record<string, unknown>)[key] === undefined &&
    (value === null ||
      value === '' ||
      value === 'workout' ||
      (Array.isArray(value) && value.length === 0));
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => !storedAsAbsent(key, value)),
  );
}

const importPages: Record<ImportProvider, { path: string; label: string }> = {
  garmin: { path: '/garmin', label: 'Open Garmin import' },
  'apple-health': { path: '/apple-health', label: 'Open Apple Health' },
  coros: { path: '/coros', label: 'Open COROS import' },
  igpsport: { path: '/igpsport', label: 'Open iGPSPORT import' },
};

const blankStep = (): Exclude<WorkoutStep, { kind: 'repeat' }> => ({
  kind: 'work',
  durationSeconds: 300,
  distanceMeters: null,
  target: null,
  notes: '',
});
function IntervalEditor({
  steps,
  setSteps,
  issues,
  cycling,
  units,
}: {
  issues: WorkoutIssue[];
  cycling: boolean;
  units: Units;
  steps: WorkoutStep[];
  setSteps: (steps: WorkoutStep[]) => void;
}) {
  const replace = (index: number, value: WorkoutStep) =>
    setSteps(steps.map((s, i) => (i === index ? value : s)));
  return (
    <div className="interval-editor">
      {steps.map((step, index) =>
        step.kind === 'repeat' ? (
          <div className="repeat-group" key={index}>
            <div className="repeat-head">
              <span>
                <Repeat2 size={13} style={{ display: 'inline' }} /> Repeat{' '}
                <Input
                  aria-label="Repeat count"
                  type="number"
                  min="2"
                  max="100"
                  value={step.times}
                  onChange={(event) =>
                    replace(index, { ...step, times: Number(event.target.value) })
                  }
                />
                times
              </span>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                className="icon-button"
                aria-label="Remove repeat group"
                onClick={() => setSteps(steps.filter((_, i) => i !== index))}
              >
                <X size={15} />
              </Button>
            </div>
            <IssueText issues={issues} path={`steps.${index}.times`} />
            <IssueText issues={issues} path={`steps.${index}.steps`} />
            <IssueText issues={issues} path={`steps.${index}`} />
            {step.steps.map((child, childIndex) => (
              <IntervalRow
                key={childIndex}
                issues={issues}
                cycling={cycling}
                units={units}
                path={`steps.${index}.steps.${childIndex}`}
                step={child}
                onChange={(next) =>
                  replace(index, {
                    ...step,
                    steps: step.steps.map((s, i) => (i === childIndex ? next : s)),
                  })
                }
                onRemove={() =>
                  replace(index, { ...step, steps: step.steps.filter((_, i) => i !== childIndex) })
                }
              />
            ))}
            <Button
              variant="link"
              type="button"
              className="text-button"
              onClick={() => replace(index, { ...step, steps: [...step.steps, blankStep()] })}
            >
              <Plus size={13} />
              Add repeated step
            </Button>
          </div>
        ) : (
          <IntervalRow
            key={index}
            issues={issues}
            cycling={cycling}
            units={units}
            path={`steps.${index}`}
            step={step}
            onChange={(next) => replace(index, next)}
            onRemove={() => setSteps(steps.filter((_, i) => i !== index))}
          />
        ),
      )}
      <div className="form-inline">
        <Button
          variant="outline"
          size="sm"
          type="button"
          className="button small"
          onClick={() => setSteps([...steps, blankStep()])}
        >
          <Plus size={14} />
          Add interval
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          className="button small"
          onClick={() =>
            setSteps([
              ...steps,
              {
                kind: 'repeat',
                times: 4,
                steps: [
                  blankStep(),
                  {
                    kind: 'recovery',
                    durationSeconds: 120,
                    distanceMeters: null,
                    target: null,
                    notes: '',
                  },
                ],
              },
            ])
          }
        >
          <Repeat2 size={14} />
          Add repeats
        </Button>
      </div>
    </div>
  );
}

export function ScheduleFields({
  schedule,
  onChange,
  plans,
}: {
  schedule: Schedule;
  onChange: (schedule: Schedule) => void;
  plans: Plan[];
}) {
  const { data } = useWorkspace();
  const orderedPlans = sortPlans(plans, todayInTimeZone(data.profile?.timezone));
  const start =
    schedule.kind === 'plan' ? plans.find((p) => p.id === schedule.planId)?.startDate : null;
  return (
    <>
      <ToggleGroup
        type="single"
        className="segmented"
        value={schedule.kind}
        aria-label="Schedule type"
        onValueChange={(value) => {
          if (value === 'independent' && schedule.kind !== value)
            onChange({ kind: 'independent', date: localDate() });
          if (value === 'plan' && schedule.kind !== value)
            onChange({ kind: 'plan', planId: orderedPlans[0]?.id ?? '', day: 1 });
        }}
      >
        <ToggleGroupItem value="independent">Calendar date</ToggleGroupItem>
        <ToggleGroupItem value="plan" disabled={!plans.length}>
          Day in a plan
        </ToggleGroupItem>
      </ToggleGroup>
      {schedule.kind === 'independent' ? (
        <Field label="Scheduled date">
          <Input
            required
            type="date"
            value={schedule.date}
            onChange={(event) => onChange({ ...schedule, date: event.target.value })}
          />
        </Field>
      ) : (
        <div className="form-grid">
          <Field label="Training plan">
            <NativeSelect
              value={schedule.planId}
              onChange={(event) => onChange({ ...schedule, planId: event.target.value })}
            >
              {orderedPlans.map((plan) => (
                <option value={plan.id} key={plan.id}>
                  {plan.title}
                  {!plan.startDate ? ' · undated' : ''}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label="Day in plan"
            hint={
              start && Number.isInteger(schedule.day) && schedule.day >= 1 && schedule.day <= 3660
                ? dateLabel(addDays(start, schedule.day - 1), {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })
                : "Day 1 is the plan's start date."
            }
          >
            <Input
              required
              min="1"
              max="3660"
              type="number"
              value={schedule.day}
              onChange={(event) => onChange({ ...schedule, day: Number(event.target.value) })}
            />
          </Field>
        </div>
      )}
    </>
  );
}

export function WorkoutEditor({
  workout: initialWorkout,
  retest,
  defaultDate,
  defaultPlan,
  defaultDay = 1,
  onSaved,
  onClose,
}: {
  workout?: Workout;
  retest?: import('@athlete-panel/contracts').TrainingOutcome;
  defaultDate?: string;
  defaultPlan?: Plan;
  defaultDay?: number;
  onSaved?: (w: Workout) => void;
  onClose: () => void;
}) {
  const { data, envelope, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const [schedule, setSchedule] = useState<Schedule>(
    workout?.schedule ??
      (defaultPlan
        ? { kind: 'plan', planId: defaultPlan.id, day: defaultDay }
        : { kind: 'independent', date: defaultDate ?? localDate() }),
  );
  const [steps, setSteps] = useState<WorkoutStep[]>(workout?.steps ?? []);
  const [kind, setKind] = useState<'workout' | 'rest'>(workout?.kind ?? 'workout');
  const [sport, setSport] = useState(
    workout?.sport ??
      usualSport(data.workouts, data.plans, localDate(new Date(), data.profile?.timezone)),
  );
  const [subgroup, setSubgroup] = useState(workout?.sportSubgroup ?? '');
  const [editedExercises, setExercises] = useState<Workout['exercises']>();
  const exercises =
    editedExercises ??
    (workout?.exercises ?? []).map((exercise, index) => ({
      ...exercise,
      id: strengthExerciseId(exercise, index),
    }));
  const [title, setTitle] = useState(workout?.title ?? retest?.title ?? '');
  const [notes, setNotes] = useState(workout?.notes ?? retest?.row.objective.method ?? '');
  const feedback = useMemo(() => {
    const draft = {
      title,
      notes,
      kind,
      sport,
      sportSubgroup: subgroup || null,
      steps,
      exercises: editedExercises ?? workout?.exercises,
    };
    const activePlugins = new Set(
      envelope.plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id),
    );
    return Object.entries(workoutValidators).flatMap(([pluginId, validator]) =>
      activePlugins.has(pluginId) && validator?.applies(draft)
        ? [
            {
              readyLabel: validator.readyLabel,
              blockedLabel: validator.blockedLabel,
              issues: validator.issues(draft, data.profile?.ftpWatts),
            },
          ]
        : [],
    );
  }, [
    title,
    notes,
    kind,
    sport,
    subgroup,
    steps,
    editedExercises,
    workout,
    data.profile?.ftpWatts,
    envelope.plugins,
  ]);
  const issues = feedback.flatMap((item) => item.issues);
  const rest = kind === 'rest';
  const settings = data.profile?.equipmentPreferences;
  const [pickedLocation, setLocation] = useState<string | undefined>(
    workout ? (workout.trainingLocationId ?? '') : undefined,
  );
  const allowLocation =
    !rest &&
    (exercises.length > 0 ||
      subgroup === 'strength_training' ||
      sport === 'fitness_equipment' ||
      Boolean(workout?.trainingLocationId));
  const locationId = allowLocation ? (pickedLocation ?? settings?.defaultLocationId ?? '') : '';
  const [imperial] = useState(data.profile?.units === 'imperial');
  const [showStructure, setShowStructure] = useState(Boolean(workout?.steps.length));
  const [createId] = useState(requestId);
  const benchmark = useBenchmarkDraft(
    sport,
    workout?.id ?? createId,
    exercises,
    undefined,
    undefined,
    !!workout?.completion,
  );
  const action = useAction();
  const files = useFileDraft(workout?.id ?? createId, workout?.revision, 'preparation');
  const { submit, review, close } = useEditReview(
    workout,
    action,
    onClose,
    readCommands,
    onSaved,
    () => (rest ? Promise.resolve([]) : files.edits(exercises.map(strengthExerciseId))),
    retest?.evidence,
  );
  const [factor] = useState(data.profile?.units === 'imperial' ? 1609.344 : 1000);
  const metersPerElevationUnit = imperial ? 0.3048 : 1;
  const form = useRef<HTMLFormElement>(null);
  const openedValues = useRef('');
  function readFormValues(element: HTMLFormElement) {
    const values = new FormData(element);
    return {
      title: String(values.get('title')),
      kind,
      sport: rest ? null : sport,
      sportSubgroup: rest ? null : subgroup || null,
      schedule,
      durationSeconds: rest
        ? null
        : storedFromUnitField(values.get('duration'), workout?.durationSeconds, 60),
      distanceMeters: rest
        ? null
        : storedFromUnitField(values.get('distance'), workout?.distanceMeters, factor),
      plannedElevationGainMeters: rest
        ? null
        : storedFromUnitField(
            values.get('elevation'),
            workout?.plannedElevationGainMeters,
            metersPerElevationUnit,
          ),
      steps: rest ? [] : steps,
      ...(locationId || workout?.trainingLocationId
        ? { trainingLocationId: locationId || null }
        : {}),
      exercises: rest ? [] : (editedExercises ?? workout?.exercises ?? []),
      notes: String(values.get('notes') ?? ''),
    };
  }
  function hasUnsavedChanges() {
    if (files.dirty || benchmark.dirty) return true;
    const element = form.current;
    if (!element) return false;
    return (
      JSON.stringify(readFormValues(element)) !== openedValues.current ||
      Array.from(element.querySelectorAll('input')).some((input) => input.validity.badInput)
    );
  }
  function readCommands(element: HTMLFormElement): CommandInput[] {
    const payload = {
      ...readFormValues(element),
      order:
        workout?.order ??
        data.workouts.filter(
          (w) =>
            effectiveDate(w, data.plans) ===
            (schedule.kind === 'independent' ? schedule.date : null),
        ).length + 1,
    };
    return [
      workout
        ? {
            action: 'workout.update',
            id: workout.id,
            expectedRevision: workout.revision,
            values: withoutDefaultsStoredAsAbsent(payload, workout) as typeof payload,
          }
        : { action: 'workout.create', values: { ...payload, id: createId } },
      ...benchmark.commands(rest),
    ];
  }
  return (
    <Modal
      open
      onClose={close}
      title={workout ? 'Edit workout' : 'Add workout'}
      description="Build a session that fits your week."
      wide
      hasUnsavedChanges={hasUnsavedChanges}
      blockDismiss={action.busy}
    >
      {review}
      <WorkspaceDraftForm
        style={review ? { display: 'none' } : undefined}
        inert={action.busy}
        className="dialog-body"
        onSubmit={submit}
        ref={(element) => {
          form.current = element;
          if (element && !openedValues.current)
            openedValues.current = JSON.stringify(readFormValues(element));
        }}
      >
        <CheckedField label="Workout title" path="title" issues={issues}>
          <Input
            required
            name="title"
            onInput={(event) => {
              const input = event.currentTarget;
              input.setCustomValidity(
                input.value && !input.value.trim()
                  ? 'Enter a title with at least one visible character.'
                  : '',
              );
            }}
            maxLength={255}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Endurance ride"
          />
        </CheckedField>
        <Field label="Planning kind">
          <NativeSelect
            value={kind}
            disabled={Boolean(workout?.completion)}
            onChange={(event) => setKind(event.target.value as 'workout' | 'rest')}
          >
            <option value="workout">Training session</option>
            <option value="rest">Rest day</option>
          </NativeSelect>
        </Field>
        {!rest && (
          <>
            <SportFields
              sport={sport}
              subgroup={subgroup}
              disabled={Boolean(workout?.completion)}
              onChange={(group, type) => {
                setSport(group);
                setSubgroup(type);
              }}
            />
            <div className="form-grid three">
              <Field label="Duration · minutes">
                <Input
                  name="duration"
                  type="number"
                  min="0"
                  step="any"
                  defaultValue={unitFieldText(workout?.durationSeconds, 60)}
                  placeholder="Optional"
                />
              </Field>
              <Field label={`Distance · ${factor === 1000 ? 'km' : 'mi'}`}>
                <Input
                  name="distance"
                  type="number"
                  min="0"
                  step="any"
                  defaultValue={unitFieldText(workout?.distanceMeters, factor)}
                  placeholder="Optional"
                />
              </Field>
            </div>
            <Field label={`Elevation gain · ${imperial ? 'ft' : 'm'}`}>
              <Input
                name="elevation"
                type="number"
                min="0"
                step="any"
                placeholder="Unknown"
                defaultValue={unitFieldText(
                  workout?.plannedElevationGainMeters,
                  metersPerElevationUnit,
                )}
              />
            </Field>
          </>
        )}
        {!rest && benchmark.control()}
        <ScheduleFields schedule={schedule} onChange={setSchedule} plans={data.plans} />
        <div className="form-divider" />
        {!rest && (
          <>
            <div className="section-heading" style={{ border: 0, paddingBottom: 10 }}>
              <h3>Session structure</h3>
              <Button
                variant="link"
                className="text-button"
                type="button"
                onClick={() => setShowStructure(!showStructure)}
              >
                {showStructure ? 'Collapse' : 'Add intervals'}
              </Button>
            </div>
            {showStructure && (
              <IntervalEditor
                steps={steps}
                setSteps={setSteps}
                cycling={sport === 'cycling'}
                units={imperial ? 'imperial' : 'metric'}
                issues={issues}
              />
            )}
            <IssueText issues={issues} path="steps" />
            <IssueText issues={issues} path="profile.ftpWatts" />
            {feedback.map((item) => (
              <p role="status" key={item.readyLabel}>
                {item.issues.length ? item.blockedLabel : item.readyLabel}
              </p>
            ))}
            <IssueText issues={issues} path="exercises" />
            {allowLocation && (
              <TrainingLocationField
                settings={settings}
                locationId={locationId}
                select={setLocation}
                imperial={imperial}
              />
            )}
            <ExerciseEditor
              benchmarkField={benchmark.control}
              fileField={(id, i) => (
                <FileField draft={files} exerciseId={id} title={`Exercise ${i + 1} files`} />
              )}
              settings={settings}
              locationId={locationId}
              exercises={exercises}
              onChange={setExercises}
              imperial={imperial}
            />
          </>
        )}
        {!rest && <FileField draft={files} title="Workout files" />}
        <CheckedField
          label="Workout description"
          hint="Markdown supported"
          path="notes"
          issues={issues}
        >
          <Textarea
            name="notes"
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Effort, route, or anything to remember…"
          />
        </CheckedField>
        {!review && <ErrorMessage error={action.error} />}
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={close}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy} disabled={disconnected}>
            {workout ? 'Save workout' : 'Add workout'}
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}

export function CompletionEditor({
  initialSet,
  workout: initialWorkout,
  onClose,
  onSaved,
}: {
  workout: Workout;
  onClose: () => void;
  initialSet?: string;
  onSaved?: (saved: Workout, auditId: string | null) => void;
}) {
  const { data, envelope, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const [imperial] = useState(data.profile?.units === 'imperial');
  const today = localDate(new Date(), data.profile?.timezone);
  const plannedDate = effectiveDate(workout, data.plans);
  const [setEdits, editSets] = useState<ExerciseSetsEdit[]>([]);
  const [setDraft, openSet] = useState<SetDraft | null>(() =>
    initialSet ? draftSet(workout, initialSet, [], imperial) : null,
  );
  const [direct, setDirect] = useState(!!initialSet);
  function stage(id: string, name: string, sets: RecordedSets | null) {
    editSets((previous) => [
      ...previous.filter((e) => e.exerciseId !== id),
      { exerciseId: id, exerciseName: name, sets },
    ]);
    setDirect(false);
    openSet(null);
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLButtonElement>('[data-add-set="' + id + '"]')?.focus(),
    );
  }
  const [status, setStatus] = useState<'completed' | 'partial' | 'skipped'>(
    workout.completion?.status ?? 'completed',
  );
  const [feedback, setFeedback] = useState<WorkoutFeedback>(workout.completion?.feedback ?? {});
  const [hardEffort, setHardEffort] = useState((workout.completion?.rpe ?? 0) >= 8);
  const reference = envelope.plugins.some(
    (plugin) => plugin.id === 'race-analysis' && plugin.enabled,
  )
    ? linkedRaceReport(workout, data.raceReviews, data.raceLinks, data.events)
    : undefined;
  const report = { ...feedback, limiterNote: feedback.limiterNote?.trim() || undefined };
  const reported = Object.values(report).some(Boolean);
  const feedbackChanged =
    JSON.stringify(feedback) !== JSON.stringify(workout.completion?.feedback ?? {});
  const linked = Boolean(workout.completion?.activityId);
  const action = useAction();
  const files = useFileDraft(workout.id, workout.revision, 'log');
  const prescribed = new Set(workout.exercises?.map(strengthExerciseId));
  const removedFiles = new Map(
    files.existing.flatMap((l) =>
      l.exerciseId && !prescribed.has(l.exerciseId)
        ? [[l.exerciseId, l.exerciseName] as const]
        : [],
    ),
  );
  const { submit, review, close } = useEditReview(
    workout,
    action,
    onClose,
    readCommands,
    onSaved,
    () => files.edits(),
  );
  const [factor] = useState(data.profile?.units === 'imperial' ? 1609.344 : 1000);
  const metersPerElevationUnit = imperial ? 0.3048 : 1;
  const recordedElevationGainMeters = linked
    ? data.activities.find((activity) => activity.id === workout.completion!.activityId)
        ?.elevationMeters
    : workout.completion?.elevationGainMeters;
  const form = useRef<HTMLFormElement>(null);
  // Compare raw fields, including temporarily disabled measurements. Parsing
  // the submission here would lose incomplete numbers or reject unfinished reps.
  function hasUnsavedChanges() {
    if (!form.current) return false;
    if (setEdits.length || feedbackChanged || files.dirty) return true;
    if (status !== (workout.completion?.status ?? 'completed')) return true;
    const fields = form.current.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    );
    return Array.from(fields).some((field) => {
      if (field instanceof HTMLInputElement && field.type === 'checkbox')
        return field.checked !== field.defaultChecked;
      return field.validity.badInput || field.value !== field.defaultValue;
    });
  }
  function readCommands(element: HTMLFormElement): CommandInput[] {
    const fields = new FormData(element);
    const loads = status === 'skipped' ? [] : strengthLoadEdits(fields, workout, imperial);
    const exerciseSets =
      status === 'skipped' ? [] : [...setEdits, ...strengthSetEdits(fields, workout)];
    const notes = String(fields.get('completionNotes') ?? '');
    return [
      {
        action: 'workout.complete',
        id: workout.id,
        expectedRevision: workout.revision,
        ...(exerciseSets.length ? { exerciseSets } : {}),
        values: {
          status,
          // Skipping clears feedback even when this editor opened with no answers.
          ...(status === 'skipped' || feedbackChanged
            ? { feedback: status !== 'skipped' && reported ? report : null }
            : {}),
          performedDate: linked ? workout.completion!.performedDate : String(fields.get('date')),
          durationSeconds: linked
            ? workout.completion!.durationSeconds
            : status === 'skipped'
              ? null
              : storedFromUnitField(
                  fields.get('duration'),
                  workout.completion?.durationSeconds,
                  60,
                ),
          distanceMeters: linked
            ? workout.completion!.distanceMeters
            : status === 'skipped'
              ? null
              : storedFromUnitField(
                  fields.get('distance'),
                  workout.completion?.distanceMeters,
                  factor,
                ),
          ...(linked
            ? {}
            : {
                elevationGainMeters:
                  status === 'skipped'
                    ? null
                    : storedFromUnitField(
                        fields.get('elevation'),
                        workout.completion?.elevationGainMeters,
                        metersPerElevationUnit,
                      ),
              }),
          rpe: status === 'skipped' || fields.get('rpe') === '' ? null : Number(fields.get('rpe')),
          reason: String(fields.get('reason') ?? ''),
          ...(notes || workout.completion?.notes !== undefined ? { notes } : {}),
        },
      },
      ...(loads.length
        ? [
            {
              action: 'workout.logStrengthLoads' as const,
              id: workout.id,
              expectedRevision: workout.revision,
              loads,
            },
          ]
        : []),
    ];
  }
  const performedDate = (
    <Field label="Performed date">
      <Input
        required
        disabled={action.busy}
        readOnly={linked}
        type="date"
        name="date"
        max={linked || status === 'skipped' ? undefined : today}
        defaultValue={
          workout.completion?.performedDate ??
          (plannedDate && plannedDate < today ? plannedDate : today)
        }
      />
    </Field>
  );
  const measurements = (
    <>
      <div className="form-grid">
        <Field label="Actual duration · minutes">
          <Input
            readOnly={linked}
            name="duration"
            type="number"
            min="0"
            step="any"
            placeholder="Unknown"
            defaultValue={unitFieldText(workout.completion?.durationSeconds, 60)}
          />
        </Field>
        <Field label={`Actual distance · ${factor === 1000 ? 'km' : 'mi'}`}>
          <Input
            readOnly={linked}
            name="distance"
            type="number"
            min="0"
            step="any"
            placeholder="Unknown"
            defaultValue={unitFieldText(workout.completion?.distanceMeters, factor)}
          />
        </Field>
      </div>
      <Field label={`Actual elevation gain · ${imperial ? 'ft' : 'm'}`}>
        <Input
          readOnly={linked}
          name="elevation"
          type="number"
          min="0"
          step="any"
          placeholder="Unknown"
          defaultValue={unitFieldText(recordedElevationGainMeters, metersPerElevationUnit)}
        />
      </Field>
      {linked && (
        <p className="form-footnote">
          Date, duration, distance, and elevation gain come from the linked activity.
        </p>
      )}
    </>
  );
  const completionDialog = (
    <Modal
      open={!direct}
      onClose={close}
      className="feedback-dialog"
      title="Log completion"
      description={
        workout.title +
        (workout.completion ? ' · ' + dateLabel(workout.completion.performedDate) : '')
      }
      hasUnsavedChanges={hasUnsavedChanges}
      blockDismiss={action.busy}
    >
      {review}
      <WorkspaceDraftForm
        style={review ? { display: 'none' } : undefined}
        inert={action.busy}
        ref={form}
        className="dialog-body"
        onSubmit={submit}
      >
        <ToggleGroup
          type="single"
          className="segmented"
          value={status}
          disabled={action.busy}
          aria-label="Completion status"
          onValueChange={(value) => {
            if (value === 'completed' || value === 'partial' || value === 'skipped')
              setStatus(value);
          }}
        >
          {(['completed', 'partial', 'skipped'] as const)
            .filter((value) => !linked || value !== 'skipped')
            .map((value) => (
              <ToggleGroupItem key={value} value={value}>
                {sportLabel(value)}
              </ToggleGroupItem>
            ))}
        </ToggleGroup>
        {linked ? (
          <details className="completion-measurements">
            <summary>
              <WorkoutSource workout={workout} />
              <span>
                {completionDuration(workout.completion?.durationSeconds)} ·{' '}
                {distance(workout.completion?.distanceMeters, data.profile?.units)}
                {recordedElevationGainMeters != null &&
                  ' · ' + elevation(recordedElevationGainMeters, data.profile?.units) + ' gain'}
              </span>
              <ChevronDown size={16} aria-hidden />
            </summary>
            {performedDate}
            {measurements}
          </details>
        ) : (
          performedDate
        )}
        <fieldset
          className="completion-actuals"
          hidden={status === 'skipped'}
          disabled={action.busy || status === 'skipped'}
        >
          {!linked && measurements}
          {(['feeling', 'discomfort'] as const).map((key) => (
            <fieldset key={key} className="feedback-actions">
              <legend>{key === 'feeling' ? 'How did it feel?' : 'Discomfort'}</legend>
              {(key === 'feeling'
                ? ['very easy', 'easy', 'as expected', 'hard', 'very hard']
                : ['none', 'mild', 'limiting', 'stopped']
              ).map((value) => (
                <Button
                  variant={feedback[key] === value ? 'default' : 'outline'}
                  type="button"
                  key={value}
                  aria-pressed={feedback[key] === value}
                  onClick={() =>
                    setFeedback({
                      ...feedback,
                      [key]: feedback[key] === value ? undefined : value,
                    })
                  }
                >
                  {value.charAt(0).toUpperCase() + value.slice(1)}
                </Button>
              ))}
            </fieldset>
          ))}
          {((feedback.discomfort && feedback.discomfort !== 'none') ||
            feedback.area ||
            feedback.injuryId) && (
            <>
              <Field label="Affected area">
                <NativeSelect
                  value={feedback.injuryId ?? ''}
                  onChange={(e) => {
                    const injury = data.injuries.find((i) => i.id === e.target.value);
                    setFeedback({ ...feedback, injuryId: injury?.id, area: injury?.bodyPart });
                  }}
                >
                  <option value="">Other area or unspecified</option>
                  {feedback.injuryId && !data.injuries.some((i) => i.id === feedback.injuryId) && (
                    <option value={feedback.injuryId}>{feedback.area ?? 'Previous injury'}</option>
                  )}
                  {data.injuries.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.bodyPart} · {dateLabel(i.startDate)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {!feedback.injuryId && (
                <Field label="Other area">
                  <Input
                    maxLength={255}
                    value={feedback.area ?? ''}
                    onChange={(e) =>
                      setFeedback({ ...feedback, area: e.target.value || undefined })
                    }
                  />
                </Field>
              )}
              {feedback.discomfort && feedback.discomfort !== 'none' && (
                <p className="form-footnote">
                  You can record or update an injury in Settings → Injury constraints.
                </p>
              )}
            </>
          )}
          <Field label="Perceived effort · RPE 1–10">
            <Input
              name="rpe"
              onChange={(event) => setHardEffort(Number(event.target.value) >= 8)}
              type="number"
              min="1"
              max="10"
              step="1"
              placeholder="Optional"
              defaultValue={workout.completion?.rpe ?? ''}
            />
          </Field>
          <LimitationFields
            sport={workout.sport}
            busy={action.busy}
            value={feedback}
            reveal={
              status === 'partial' ||
              hardEffort ||
              feedback.feeling === 'hard' ||
              feedback.feeling === 'very hard' ||
              feedback.discomfort === 'limiting' ||
              feedback.discomfort === 'stopped'
            }
            reference={reference}
            onChange={(patch) => setFeedback({ ...feedback, ...patch })}
          />
          <ExerciseLoadFields
            date={workout.completion?.performedDate ?? plannedDate}
            edits={setEdits}
            stage={stage}
            openSet={(id, index) => {
              try {
                openSet(draftSet(workout, id, setEdits, imperial, form.current, index));
                action.setError(null);
              } catch (e) {
                action.setError(e instanceof Error ? e.message : 'Check the entered sets.');
              }
            }}
            fileField={(id, i) => (
              <FileField draft={files} exerciseId={id} title={`Exercise ${i + 1} log files`} />
            )}
            settings={data.profile?.equipmentPreferences}
            workout={workout}
            imperial={imperial}
          />
        </fieldset>
        <FileField draft={files} title="Workout log files" />
        {Array.from(removedFiles, ([id, name]) => (
          <FileField
            key={id}
            draft={files}
            exerciseId={id}
            removed
            title={name + ' · No longer prescribed'}
          />
        ))}
        <Field label={status === 'partial' ? 'Reason for partial completion' : 'Completion reason'}>
          <Textarea
            name="reason"
            disabled={action.busy}
            required={status === 'partial'}
            defaultValue={workout.completion?.reason ?? ''}
            rows={3}
            maxLength={20000}
            placeholder={
              status === 'partial' ? 'What changed during this session?' : 'How did it go?'
            }
          />
        </Field>
        <Field label="Completion notes" hint="Markdown supported">
          <Textarea
            name="completionNotes"
            disabled={action.busy}
            rows={3}
            maxLength={20000}
            defaultValue={workout.completion?.notes ?? ''}
            placeholder="How did it go?"
          />
        </Field>
        {!review && <ErrorMessage error={action.error} />}
        <div className="dialog-actions">
          <Button
            variant="outline"
            type="button"
            className="button"
            onClick={close}
            disabled={action.busy}
          >
            Cancel
          </Button>
          <SubmitButton busy={action.busy} disabled={disconnected}>
            Save completion
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
  return (
    <>
      {completionDialog}
      {setDraft && (
        <SetEditor
          draft={setDraft}
          workoutId={workout.id}
          title={workout.title}
          date={workout.completion?.performedDate ?? plannedDate}
          imperial={imperial}
          save={(sets) => stage(setDraft.id, setDraft.exercise.name, sets)}
          close={() => (direct ? close() : openSet(null))}
        />
      )}
    </>
  );
}

// Inspectors can survive an out-of-scope refresh while their editor is open.
// Reconcile the selection against the committed list, including direct saves
// whose close callback was created before the refresh.
export function useInspectedWorkout(
  workouts: Workout[],
  selectedId: string | null,
  setSelectedId: (id: string | null) => void,
) {
  const [draft, onDraftChange] = useState<Workout | null>(null);
  const selected =
    workouts.find((item) => item.id === selectedId) ?? (draft?.id === selectedId ? draft : null);
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!selected && selectedId && previous.current === selectedId) setSelectedId(null);
    previous.current = selected?.id ?? null;
  }, [selected, selectedId, setSelectedId]);
  return { selected, onDraftChange };
}

export function WorkoutInspector({
  workout,
  onClose,
  onActivityDetails,
  onDraftChange,
  alwaysOverlay = false,
}: {
  workout: Workout;
  onDraftChange?: (workout: Workout | null) => void;
  alwaysOverlay?: boolean;
  onClose: () => void;
  onActivityDetails?: (id: string) => void;
}) {
  const confirm = useConfirm();
  const { data, request, from, to, readRange } = useWorkspace();
  const attached = useWorkoutFiles(workout.id, workout.revision);
  const hasLogFiles = attached.links.some((l) => l.usage === 'log');
  const action = useAction();
  const logging = useInspectorCompletion(workout, action.busy);
  const [editor, setEditor] = useState<'workout' | 'completion' | 'sport' | null>(null);
  const [initialSet, selectSet] = useState<string>();
  function showEditor(next: typeof editor) {
    // A refresh may move the selected workout out of its parent list while
    // this editor is open. Release the selection only when the editor closes.
    onDraftChange?.(next ? workout : null);
    selectSet(undefined);
    setEditor(next);
  }
  const [linking, setLinking] = useState(false);
  const date = effectiveDate(workout, data.plans);
  const { schedule } = workout;
  const plan =
    schedule.kind === 'plan'
      ? data.plans.find((candidate) => candidate.id === schedule.planId)
      : undefined;
  const completion = workout.completion;
  const linkedProvider = completion && completion.source !== 'manual' ? completion.source : null;
  const activityId = completion?.activityId;
  const automatic = completion?.linkMethod === 'automatic';
  const ActivityDialog = useContext(WorkoutActivityDialogContext);
  const linkedActivity = activityId
    ? data.activities.find((item) => item.id === activityId)
    : undefined;
  const [viewedId, setViewedId] = useState<string | null>(null);
  const viewedActivity = linkedActivity?.id === viewedId ? linkedActivity : undefined;
  const openActivity = onActivityDetails ?? setViewedId;
  const [unlinkReview, setUnlinkReview] = useState<{
    id: string;
    revision: number;
    provider: ActivityProvider;
    automatic: boolean;
    exerciseResultsText: string;
  } | null>(null);
  const unlinkButton = useRef<HTMLButtonElement>(null);
  const { draftLocked, writeLocked } = logging;
  const undoClearsLog = logging.receipt?.firstLog && logging.receipt.auditId;
  async function reorder(direction: -1 | 1) {
    if (!date) return;
    const day = date < from || date > to ? (await readRange(date, date)).envelope.state : data;
    const siblings = day.workouts
      .filter((w) => effectiveDate(w, day.plans) === date)
      .sort((a, b) => a.order - b.order);
    const index = siblings.findIndex((w) => w.id === workout.id);
    if (siblings[index]?.revision !== workout.revision) {
      throw new Error('This workout changed. Reload the workspace to review its saved order.');
    }
    const swap = index + direction;
    if (swap < 0 || swap >= siblings.length) return;
    [siblings[index], siblings[swap]] = [siblings[swap]!, siblings[index]!];
    await mutate(request, [
      {
        action: 'workout.reorder',
        date,
        workouts: siblings.map((w) => ({ id: w.id, expectedRevision: w.revision })),
      },
    ]);
  }
  return (
    <>
      <WorkoutReviewPanel
        historyEnabled
        logSet={
          date && !draftLocked && completion?.status !== 'skipped'
            ? (id) => {
                showEditor('completion');
                selectSet(id);
              }
            : undefined
        }
        attachments={attached.links}
        workout={reviewWorkout(workout, data.profile?.equipmentPreferences)}
        date={date}
        units={data.profile?.units ?? 'metric'}
        activityLinked={!!linkedProvider}
        onClose={onClose}
        deferResize={editor !== null || linking || !!viewedActivity || unlinkReview !== null}
        alwaysOverlay={alwaysOverlay}
        completion={completion}
        plan={plan && { title: plan.title, href: `/plans?plan=${plan.id}` }}
        completionSection={
          <>
            {completion && completion.status !== 'skipped' && (
              <Button
                className="correct-workout-sport"
                variant="outline"
                disabled={draftLocked}
                onClick={() => showEditor('sport')}
              >
                <Edit3 size={14} /> Correct sport
              </Button>
            )}
            <WorkoutBenchmarks workout={workout} />
            {date && !isRest(workout) && !completion && !logging.command && (
              <p className="inspector-logging-hint">
                Training early? Log the day you trained, or choose Skipped.
              </p>
            )}
            {linkedProvider && activityId && (
              <LinkedActivityBlock
                provider={linkedProvider}
                automatic={automatic}
                onView={() => openActivity(activityId)}
                onUnlink={() =>
                  setUnlinkReview({
                    id: workout.id,
                    revision: workout.revision,
                    provider: linkedProvider,
                    automatic,
                    exerciseResultsText:
                      recordedExerciseResultsText(completion) +
                      (hasLogFiles ? ', links to log files (originals stay in the library)' : ''),
                  })
                }
                unlinkDisabled={writeLocked}
                unlinkButton={unlinkButton}
              />
            )}
            {completion && (
              <div className="inspector-section inspector-results">
                <h3>{linkedProvider ? 'Recorded results' : 'Completion'}</h3>
                {linkedProvider ? (
                  <LinkedResults
                    completion={completion}
                    activity={linkedActivity}
                    units={data.profile?.units}
                  />
                ) : (
                  <>
                    <div className="inspector-completion-summary">
                      <WorkoutStatus workout={workout} />
                      <WorkoutSource workout={workout} />
                    </div>
                    <dl className="inspector-details">
                      {completion.status !== 'skipped' && (
                        <>
                          <div>
                            <dt>Duration</dt>
                            <dd>{completionDuration(completion.durationSeconds)}</dd>
                          </div>
                          <div>
                            <dt>Distance</dt>
                            <dd>{distance(completion.distanceMeters, data.profile?.units)}</dd>
                          </div>
                          {completion.elevationGainMeters != null && (
                            <div>
                              <dt>Elevation gain</dt>
                              <dd>
                                {elevation(completion.elevationGainMeters, data.profile?.units)}
                              </dd>
                            </div>
                          )}
                          <div>
                            <dt>Effort</dt>
                            <dd>{completion.rpe == null ? '—' : `${completion.rpe} / 10`}</dd>
                          </div>
                        </>
                      )}
                      <div>
                        <dt>Date</dt>
                        <dd>{dateLabel(completion.performedDate)}</dd>
                      </div>
                    </dl>
                  </>
                )}
                {completion.feedback && (
                  <p>
                    <FeedbackSummary feedback={completion.feedback} />
                  </p>
                )}
                {completion.reason && (
                  <p style={{ marginTop: 13, whiteSpace: 'pre-wrap' }}>{completion.reason}</p>
                )}
                {completion.notes && (
                  <MarkdownContent className="completion-notes" source={completion.notes} />
                )}
                {!linkedProvider && !undoClearsLog && (
                  <Button
                    variant="link"
                    className="text-button"
                    style={{ marginTop: 8 }}
                    disabled={writeLocked}
                    onClick={async () => {
                      if (
                        hasLogFiles &&
                        !(await confirm(
                          'Clear completion and detach log files? Originals will stay in your library.',
                          'Clear completion',
                        ))
                      )
                        return;
                      return action.run(() =>
                        mutate(request, [
                          {
                            action: 'workout.clearCompletion',
                            id: workout.id,
                            expectedRevision: workout.revision,
                          },
                        ]),
                      );
                    }}
                  >
                    Clear completion
                  </Button>
                )}
              </div>
            )}
          </>
        }
      >
        <div className="inspector-actions">
          <Button
            variant="outline"
            className="button"
            disabled={draftLocked}
            onClick={() => showEditor('workout')}
          >
            <Edit3 size={14} />
            Edit
          </Button>
          <Button
            variant="outline"
            className="button"
            disabled={writeLocked}
            onClick={async () => {
              if (
                await confirm(
                  `Duplicate “${workout.title}”? The copy will not include completion history.`,
                  'Duplicate workout',
                )
              )
                void action.run(() =>
                  mutate(request, [
                    {
                      action: 'workout.duplicate',
                      id: workout.id,
                      expectedRevision: workout.revision,
                      values: { title: `${workout.title} (copy)`, schedule: workout.schedule },
                    },
                  ]),
                );
            }}
          >
            <Copy size={14} />
            Duplicate
          </Button>
          <ExtensionSlot kind="workout-actions" selection={{ kind: 'workout', id: workout.id }} />
        </div>
        <div className="inspector-actions">
          {!isRest(workout) && !linkedProvider && (
            <Button
              variant="outline"
              size="sm"
              className="button small"
              onClick={() => setLinking(true)}
              disabled={draftLocked || completion?.status === 'skipped' || !date}
            >
              <Link2 size={13} /> Link an activity
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="icon-button"
            onClick={() => action.run(() => reorder(-1))}
            aria-label="Move earlier in day"
            disabled={writeLocked || !date}
          >
            <ArrowUp size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="icon-button"
            onClick={() => action.run(() => reorder(1))}
            aria-label="Move later in day"
            disabled={writeLocked || !date}
          >
            <ArrowDown size={15} />
          </Button>
        </div>
        <div className="danger-zone">
          <Button
            variant="link"
            className="text-button"
            style={{ color: 'var(--danger)' }}
            disabled={writeLocked}
            onClick={async () => {
              if (await confirm(workoutDeleteQuestion(data, workout), 'Delete workout'))
                void action.run(
                  () =>
                    mutate(request, [
                      {
                        action: 'workout.delete',
                        id: workout.id,
                        expectedRevision: workout.revision,
                      },
                    ]),
                  onClose,
                );
            }}
          >
            <Trash2 size={13} />
            Delete workout
          </Button>
        </div>
        <ErrorMessage error={action.error} />
        <ExtensionSlot kind="inspector" selection={{ kind: 'workout', id: workout.id }} />
        {attached.failed && <p role="alert">Could not load attached files.</p>}
        {!isRest(workout) && date && (
          <InspectorCompletion
            state={logging}
            completed={!!completion}
            onLog={() => showEditor('completion')}
          />
        )}
      </WorkoutReviewPanel>
      {viewedActivity && (
        <ActivityDialog
          activity={viewedActivity}
          linkedWorkout={workout}
          onClose={() => setViewedId(null)}
          closeText="Back to workout"
        />
      )}
      {unlinkReview && (
        <UnlinkActivityDialog
          provider={unlinkReview.provider}
          automatic={unlinkReview.automatic}
          exerciseResultsText={unlinkReview.exerciseResultsText}
          unlink={() =>
            mutate(request, [
              {
                action: 'workout.unlink',
                id: unlinkReview.id,
                expectedRevision: unlinkReview.revision,
              },
            ])
          }
          onClose={() => setUnlinkReview(null)}
          restoreFocus={() =>
            (unlinkButton.current ?? logging.logButton.current)?.focus({ preventScroll: true })
          }
        />
      )}
      {editor === 'workout' && <WorkoutEditor workout={workout} onClose={() => showEditor(null)} />}
      {editor === 'sport' && (
        <WorkoutSportEditor
          key={workout.id}
          workout={workout}
          activity={linkedActivity}
          date={date}
          onClose={() => showEditor(null)}
          onSaved={logging.onSportSaved}
        />
      )}
      {editor === 'completion' && (
        <CompletionEditor
          initialSet={initialSet}
          workout={workout}
          onClose={() => showEditor(null)}
          onSaved={logging.onSaved}
        />
      )}
      {linking && <LinkActivityDialog workout={workout} onClose={() => setLinking(false)} />}
    </>
  );
}

export function LinkActivityDialog({
  workout: initialWorkout,
  onClose,
}: {
  workout: Workout;
  onClose: () => void;
}) {
  const { data, envelope, request, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const action = useAction();
  const linked = new Set(data.workouts.map((w) => w.completion?.activityId).filter(Boolean));
  const available = data.activities
    .filter((a) => !linked.has(a.id) && canLinkSport(workout, a))
    .sort(
      (a, b) =>
        Number(b.localDate === matchingDate(workout, data.plans)) -
          Number(a.localDate === matchingDate(workout, data.plans)) ||
        a.localDate.localeCompare(b.localDate),
    );
  const importSources = envelope.activitySources.selected.filter((source) =>
    envelope.plugins.some((plugin) => plugin.id === source && plugin.enabled),
  );
  const [selected, setSelected] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      title="Link an activity"
      description={`Choose the imported activity for ${workout.title}.`}
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(
            () =>
              mutate(request, [
                {
                  action: 'workout.link',
                  id: workout.id,
                  expectedRevision: workout.revision,
                  activityId: selected,
                },
              ]),
            onClose,
          );
        }}
      >
        {available.length ? (
          <>
            <Field label="Imported activity">
              <NativeSelect
                required
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">Choose an activity</option>
                {available.map((activity) => (
                  <option key={activity.id} value={activity.id}>
                    {dateLabel(activity.localDate)} · {activity.title} ·{' '}
                    {duration(activity.durationSeconds)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <p className="form-footnote">
              The imported activity becomes this workout’s actual result. It is counted once in
              weekly totals.
            </p>
          </>
        ) : (
          <EmptyState
            title="No compatible unlinked activities"
            action={
              <div className="link-empty-actions">
                {importSources.map((source) => (
                  <a key={source} href={importPages[source].path}>
                    {importPages[source].label}
                  </a>
                ))}
                <a href="/activities">Review recent activities</a>
              </div>
            }
          >
            Import an activity with a matching sport group and subgroup before linking.
          </EmptyState>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={disconnected || action.busy || !selected}>
            {action.busy ? 'Linking…' : 'Link an activity'}
          </Button>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
