'use client';

import { EffortChoices, useSessionFeedback } from './session-feedback';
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
  Watch,
  Unlink,
  Dumbbell,
  PenLine,
  ChevronUp,
  ArrowLeft,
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
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, effectiveDate, todayInTimeZone } from './dates';
import { sortPlans } from './plan-order';
import { workoutDeleteQuestion } from './delete-questions';
import { difference, ReplacementNote } from './link-workout-dialog';
import { matchingDate } from './activity-matching';
import { completionDuration, WorkoutSource } from './completion-state';
import { recordTime, DetailPage, RecordNumbers, RecordHeader } from './record-detail';
import { WorkoutReviewPanel } from './workout-review-panel';
import { reviewWorkout, workoutSportLabel } from './workout-review';
import { UnlinkActivityDialog, WorkoutActivityDialogContext } from './linked-activity';
import { TrainingLocationField } from './equipment-fields';
import { SetEditor, type SetDraft } from './set-editor';
import { MovementReview, MovementNote } from './movement-review';
import { movementResults } from './movement-list';
import { strengthLogRows } from './strength-loads';
import { AttachedFiles } from './file-viewer';
import { draftSet, repeatSet } from './set-drafts';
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
  onAction,
  initialExercise,
  initialSet,
  workout: initialWorkout,
  onClose,
  onSaved,
}: {
  workout: Workout;
  onClose: () => void;
  onAction?: (next: 'edit' | 'duplicate' | 'link') => void;
  initialExercise?: string;
  initialSet?: { id: string; index?: number | 'repeat' };
  onSaved?: (saved: Workout, auditId: string | null) => void;
}) {
  const { data, envelope, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const [imperial] = useState(data.profile?.units === 'imperial');
  const today = localDate(new Date(), data.profile?.timezone);
  const plannedDate = effectiveDate(workout, data.plans);
  const [setEdits, editSets] = useState<ExerciseSetsEdit[]>(() => {
    if (initialSet?.index !== 'repeat') return [];
    const row = strengthLogRows(workout).find((r) => r.id === initialSet.id);
    return row?.sets?.details
      ? [{ exerciseId: row.id, exerciseName: row.name, sets: repeatSet(row.sets) }]
      : [];
  });
  const [setDraft, openSet] = useState<SetDraft | null>(() =>
    initialSet && initialSet.index !== 'repeat'
      ? draftSet(workout, initialSet.id, [], imperial, null, initialSet.index)
      : null,
  );
  const rows = movementResults(strengthLogRows(workout), setEdits);
  const [active, select] = useState(() =>
    Math.max(
      0,
      rows.findIndex((row) => row.id === (initialSet?.id ?? initialExercise)),
    ),
  );
  const current = rows[active];
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const confirm = useConfirm();
  const [reviewingLog, showLog] = useState(false);
  const [sessionNote, showNote] = useState<string>();
  const logPosition = useRef(0);
  function backToSets() {
    showLog(false);
    requestAnimationFrame(() => {
      if (form.current) {
        form.current.scrollTop = logPosition.current;
        form.current
          .querySelector<HTMLButtonElement>('.review-sets')
          ?.focus({ preventScroll: true });
      }
    });
  }
  function locate(index: number, expand = true) {
    showLog(false);
    select(index);
    requestAnimationFrame(() => {
      const button = form.current?.querySelector<HTMLButtonElement>(
        '[data-movement="' + rows[index]?.id + '"]',
      );
      if (expand && button?.getAttribute('aria-expanded') === 'false') button.click();
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({
        block: matchMedia('(min-width:761px)').matches ? 'center' : 'start',
      });
    });
  }
  useEffect(() => {
    if ((initialExercise && !initialSet) || initialSet?.index === 'repeat') locate(active);
  }, []);
  const [direct, setDirect] = useState(!!setDraft);
  const [stageMessage, announce] = useState(
    initialSet?.index === 'repeat' ? 'Last set repeated in draft' : '',
  );
  useEffect(() => {
    if (!stageMessage) return;
    const timeout = setTimeout(() => announce(''), 2600);
    return () => clearTimeout(timeout);
  }, [stageMessage]);
  function stage(id: string, name: string, sets: RecordedSets | null) {
    setPreview(undefined);
    const before = rows.find((row) => row.id === id)?.current?.reps.length ?? 0;
    const after = sets?.reps.length ?? 0;
    announce(
      after > before
        ? 'Set added to draft'
        : after < before
          ? 'Set removed from draft'
          : 'Set updated in draft',
    );
    editSets((previous) => [
      ...previous.filter((e) => e.exerciseId !== id),
      { exerciseId: id, exerciseName: name, sets },
    ]);
    setDirect(false);
    openSet(null);
    locate(rows.findIndex((row) => row.id === id));
  }
  const [status, setStatus] = useState<'completed' | 'partial' | 'skipped'>(
    workout.completion?.status ?? 'completed',
  );
  const [feedback, setFeedback] = useState<WorkoutFeedback>(workout.completion?.feedback ?? {});
  const [effort, setEffort] = useState(workout.completion?.rpe ?? null);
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
    if (
      effort !== (workout.completion?.rpe ?? null) ||
      setEdits.length ||
      feedbackChanged ||
      files.dirty
    )
      return true;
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
  const strength = rows.length > 0;
  const enteringSets = strength && !reviewingLog;
  const indoorExercises = strength && workout.sport === 'fitness_equipment';
  const compactVolume =
    indoorExercises &&
    !linked &&
    workout.completion?.distanceMeters == null &&
    recordedElevationGainMeters == null;
  const actualDistance = (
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
  );
  const actualGain = (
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
        {!compactVolume && actualDistance}
      </div>
      {compactVolume ? (
        <details className="session-disclosure">
          <summary>Distance & elevation</summary>
          {actualDistance}
          {actualGain}
        </details>
      ) : (
        actualGain
      )}
      {linked && (
        <p className="form-footnote">
          Date, duration, distance, and elevation gain come from the linked activity.
        </p>
      )}
    </>
  );
  const target = current?.exercise?.sets;
  const count = current?.current?.reps.length ?? 0;
  const full = target != null && count >= target;
  const hasNext = full && active + 1 < rows.length;
  const [noteFor, setNoteFor] = useState<string>();
  const [preview, setPreview] = useState<ReturnType<typeof movementResults>>();
  function checkSets() {
    if (!form.current) return;
    try {
      const fields = new FormData(form.current);
      const loads = strengthLoadEdits(fields, workout, imperial);
      const edits = strengthSetEdits(fields, workout);
      const results = movementResults(strengthLogRows(workout), [...edits, ...setEdits]);
      setPreview(
        results.map((row) => {
          const changed = loads.find((e) => e.exerciseId === row.id);
          if (!changed) return row;
          return {
            ...row,
            load: changed.load
              ? {
                  exerciseName: changed.exerciseName,
                  weightKg: changed.load.weightKg,
                  equipment: changed.load.equipment ?? undefined,
                }
              : undefined,
          };
        }),
      );
      return true;
    } catch (e) {
      action.setError(e instanceof Error ? e.message : 'Check the entered sets.');
      return false;
    }
  }
  function editSet(id: string, index?: number) {
    try {
      openSet(draftSet(workout, id, setEdits, imperial, form.current, index));
      action.setError(null);
    } catch (e) {
      action.setError(e instanceof Error ? e.message : 'Check the entered sets.');
    }
  }
  async function switchEditor(next: 'edit' | 'duplicate' | 'link') {
    if (
      hasUnsavedChanges() &&
      !(await confirm('Discard your draft to leave this log?', 'Discard changes'))
    )
      return;
    onAction?.(next);
  }
  const completionDialog = (
    <Modal
      open={!direct}
      guardClose
      onClose={close}
      className={strength ? 'feedback-dialog strength-work' : 'feedback-dialog'}
      focusHeading={strength}
      header={
        strength && !review
          ? (dismiss) => (
              <div className="log-head">
                {reviewingLog ? (
                  <div className="log-title">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Back to exercises"
                      onClick={backToSets}
                    >
                      <ArrowLeft />
                    </Button>
                    <h2>Review log</h2>
                    <Button variant="ghost" size="icon" aria-label="Close dialog" onClick={dismiss}>
                      <X />
                    </Button>
                  </div>
                ) : (
                  <>
                    <RecordHeader
                      sport={workoutSportLabel(workout)}
                      label={workoutSportLabel(workout)}
                      date={workout.completion?.performedDate ?? plannedDate}
                      status="Draft"
                      close={dismiss}
                      closeLabel="Close dialog"
                    >
                      {onAction ? (
                        <>
                          <Button variant="outline" onClick={() => void switchEditor('edit')}>
                            <Edit3 />
                            Edit workout
                          </Button>
                          <Button
                            variant="outline"
                            disabled={disconnected}
                            onClick={() => void switchEditor('duplicate')}
                          >
                            <Copy />
                            Duplicate
                          </Button>
                          {!linked && plannedDate && (
                            <Button variant="outline" onClick={() => void switchEditor('link')}>
                              <Link2 />
                              Link an activity
                            </Button>
                          )}
                          <p className="form-footnote">
                            Save or discard this draft before changing the workout.
                          </p>
                        </>
                      ) : (
                        <Button variant="outline" onClick={dismiss}>
                          Return to workout
                        </Button>
                      )}
                    </RecordHeader>
                    <h2>{workout.title}</h2>
                  </>
                )}
              </div>
            )
          : undefined
      }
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
        onInput={(event) => {
          if (
            event.target instanceof HTMLInputElement &&
            /^(weight|equipment|reps|per-side)-/.test(event.target.name)
          )
            setPreview(undefined);
        }}
        onInvalidCapture={(event) => {
          const input = event.target;
          if (!(input instanceof HTMLInputElement)) return;
          const item = input.closest('.movement-list>li');
          if (!item || !item.parentElement) {
            if (strength) showLog(true);
            return;
          }
          const index = Array.from(item.parentElement.children).indexOf(item);
          const details = input.closest('details');
          if (details) details.open = true;
          locate(index);
          requestAnimationFrame(() => input.focus());
        }}
        className="dialog-body"
        onSubmit={(event) => {
          if (enteringSets) return event.preventDefault();
          submit(event);
        }}
      >
        {strength && current && (
          <fieldset
            className="strength-workspace"
            hidden={reviewingLog}
            disabled={status === 'skipped' && reviewingLog}
          >
            <ExerciseLoadFields
              planned={
                workout.durationSeconds != null ? recordTime(workout.durationSeconds) : undefined
              }
              sessionNote={
                <Button
                  type="button"
                  variant="link"
                  onClick={() =>
                    showNote(
                      form.current?.querySelector<HTMLTextAreaElement>('[name=completionNotes]')
                        ?.value ?? '',
                    )
                  }
                >
                  <PenLine size={16} /> Session note
                </Button>
              }
              date={workout.completion?.performedDate ?? plannedDate}
              edits={setEdits}
              active={active}
              select={select}
              note={(name) => {
                const note =
                  form.current?.querySelector<HTMLTextAreaElement>('[name=completionNotes]');
                if (note) setNoteFor(name);
              }}
              stage={stage}
              openSet={editSet}
              fileField={(id, i) => (
                <FileField draft={files} exerciseId={id} title={`Exercise ${i + 1} log files`} />
              )}
              settings={data.profile?.equipmentPreferences}
              workout={workout}
              imperial={imperial}
            />

            <AttachedFiles
              compact
              links={files.preparation.filter((l) => !l.exerciseId || l.exerciseId === current.id)}
            />
            <div className="movement-bar">
              {stageMessage && <span role="status">{stageMessage}</span>}
              <Button
                variant="ghost"
                type="button"
                className="locate-movement"
                onClick={() => locate(active)}
              >
                <Dumbbell size={16} />
                <span>{current.label}</span>
                <small>
                  {full
                    ? count + ' in draft'
                    : 'Set ' + (count + 1) + (target ? ' of ' + target : '')}
                </small>
                <ChevronUp size={14} />
              </Button>
              <Button
                type="button"
                className="review-sets"
                variant="outline"
                onClick={() => {
                  if (!checkSets()) return;
                  logPosition.current = form.current?.scrollTop ?? 0;
                  showLog(true);
                  requestAnimationFrame(() => {
                    reviewHeading.current?.focus({ preventScroll: true });
                    if (form.current) form.current.scrollTop = 0;
                  });
                }}
              >
                Review log
              </Button>
              <Button
                type="button"
                disabled={!hasNext && count >= 100}
                onClick={() => {
                  if (hasNext) locate(active + 1);
                  else editSet(current.id);
                }}
              >
                {!hasNext && <Plus size={16} />}{' '}
                {hasNext ? 'Next exercise' : full ? 'Extra set' : 'Log set'}
              </Button>
            </div>
          </fieldset>
        )}
        {enteringSets && <ErrorMessage error={action.error} />}
        <div className="completion-fields" hidden={enteringSets}>
          {strength && (
            <section className="log-review">
              <h3 ref={reviewHeading} tabIndex={-1}>
                {workout.title}
              </h3>
              {status !== 'skipped' && (
                <div className="record-progress">
                  <strong>
                    {(preview ?? rows).filter((r) => r.exercise && r.current?.reps.length).length}{' '}
                    of {workout.exercises?.length ?? 0} exercises with sets
                  </strong>
                  <small>
                    {(preview ?? rows).reduce((n, r) => n + (r.current?.reps.length ?? 0), 0)} sets
                    · Missing results will stay empty.
                  </small>
                </div>
              )}
              {status !== 'skipped' && (
                <MovementReview
                  check={checkSets}
                  rows={preview ?? rows}
                  imperial={imperial}
                  locate={locate}
                />
              )}
            </section>
          )}
          {strength ? (
            <Field label="Completion status">
              <NativeSelect
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
              >
                <option value="completed">Completed</option>
                <option value="partial">Partial</option>
                {!linked && <option value="skipped">Skipped</option>}
              </NativeSelect>
            </Field>
          ) : (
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
          )}
          {linked ? (
            <details className="completion-measurements">
              <summary>
                <WorkoutSource workout={workout} />
                <span>
                  {completionDuration(workout.completion?.durationSeconds)}
                  {!indoorExercises &&
                    workout.completion?.distanceMeters != null &&
                    ' · ' + distance(workout.completion.distanceMeters, data.profile?.units)}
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
            {strength ? (
              <div className="session-feedback">
                <EffortChoices
                  value={effort}
                  onChange={(n) => {
                    setEffort(n);
                    setHardEffort((n ?? 0) >= 8);
                  }}
                />
                <input type="hidden" name="rpe" value={effort ?? ''} />
              </div>
            ) : (
              <>
                {' '}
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
              </>
            )}
            <details
              className="session-disclosure"
              open={!strength || status === 'partial' || hardEffort || reported}
            >
              <summary>Feeling, discomfort & limitations</summary>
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
                      {feedback.injuryId &&
                        !data.injuries.some((i) => i.id === feedback.injuryId) && (
                          <option value={feedback.injuryId}>
                            {feedback.area ?? 'Previous injury'}
                          </option>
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
            </details>
          </fieldset>
          <details className="session-disclosure" open={!strength || files.existing.length > 0}>
            <summary>Log attachments</summary>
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
          </details>
          <details
            className="session-disclosure"
            open={!strength || !!workout.completion?.reason || status !== 'completed'}
          >
            <summary>Reason</summary>
            <Field
              label={status === 'partial' ? 'Reason for partial completion' : 'Completion reason'}
            >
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
          </details>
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
              onClick={async () => {
                if (strength) {
                  backToSets();
                  return;
                }
                if (
                  !hasUnsavedChanges() ||
                  (await confirm('Discard your changes?', 'Discard changes'))
                )
                  close();
              }}
              disabled={action.busy}
            >
              {strength ? 'Back to sets' : 'Cancel'}
            </Button>
            <SubmitButton busy={action.busy} disabled={disconnected || enteringSets}>
              Save completion
            </SubmitButton>
          </div>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
  return (
    <>
      {completionDialog}
      {sessionNote !== undefined && (
        <MovementNote
          name="Session note"
          initial={sessionNote}
          close={() => showNote(undefined)}
          append={(value) => {
            const note = form.current?.querySelector<HTMLTextAreaElement>('[name=completionNotes]');
            if (!note || value.length > note.maxLength) return false;
            note.value = value;
            note.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          }}
        />
      )}
      {noteFor && (
        <MovementNote
          name={noteFor}
          close={() => setNoteFor(undefined)}
          append={(line) => {
            const note = form.current?.querySelector<HTMLTextAreaElement>('[name=completionNotes]');
            if (!note) return false;
            const text = (note.value && !note.value.endsWith('\n') ? '\n' : '') + line;
            if (note.value.length + text.length > note.maxLength) return false;
            note.setRangeText(text, note.value.length, note.value.length, 'end');
            note.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          }}
        />
      )}
      {setDraft && (
        <SetEditor
          draft={setDraft}
          workoutId={workout.id}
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
  const confirm = useConfirm();
  async function select(id: string) {
    if (draft && draft.id !== id && !(await confirm('Discard your changes?', 'Discard changes')))
      return;
    if (id !== selectedId) onDraftChange(null);
    setSelectedId(id);
  }
  return { selected, onDraftChange, select };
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
  const strength = !!workout.exercises?.length;
  const closeActionsRef = useRef<() => void>(null);
  const [feedbackOpen, openFeedback] = useState(false);
  const feedback = useSessionFeedback(workout, onDraftChange, (saved, id) => {
    logging.onSaved(saved, id);
    openFeedback(false);
  });
  async function leaveFeedback(next: () => void) {
    if (feedback.busy) return;
    if (feedback.dirty) {
      if (!(await confirm('Discard your changes?', 'Discard changes'))) return;
      feedback.close();
    }
    next();
  }
  const [editor, setEditor] = useState<'workout' | 'completion' | 'sport' | null>(null);
  const [selectedExercise, selectExercise] = useState<string>();
  const [initialSet, selectSet] = useState<{ id: string; index?: number | 'repeat' }>();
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
  // A ride-source extension can replace the linked recording outside LinkActivityDialog.
  // Dismiss actions for the previous source without remounting the header's focus target.
  useEffect(() => {
    if (activityId) closeActionsRef.current?.();
  }, [activityId]);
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
  const { draftLocked } = logging;
  const writeLocked = logging.writeLocked || feedback.dirty;
  const siblingsOnDate = date
    ? data.workouts
        .filter((w) => effectiveDate(w, data.plans) === date)
        .sort((a, b) => a.order - b.order)
    : [];
  const dayIndex = siblingsOnDate.findIndex((w) => w.id === workout.id);
  const undoClearsLog = logging.receipt?.firstLog && logging.receipt.auditId;
  async function duplicate() {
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
  }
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
        closeActionsRef={closeActionsRef}
        historyEnabled
        onSelectExercise={selectExercise}
        logSet={
          date && !draftLocked && !feedback.dirty && completion?.status !== 'skipped'
            ? (id, index) => {
                showEditor('completion');
                selectSet({ id, index });
              }
            : undefined
        }
        attachments={attached.links}
        workout={reviewWorkout(workout, data.profile?.equipmentPreferences)}
        date={date}
        units={data.profile?.units ?? 'metric'}

        onClose={() => void leaveFeedback(onClose)}
        feedback={!strength && feedback.fields}
        ftp={data.profile?.ftpWatts}
        tools={
          <ExtensionSlot kind="workout-actions" selection={{ kind: 'workout', id: workout.id }} />
        }
        deferResize={
          feedbackOpen ||
          feedback.busy ||
          editor !== null ||
          linking ||
          !!viewedActivity ||
          unlinkReview !== null
        }
        alwaysOverlay={alwaysOverlay}
        completion={completion}
        plan={plan && { title: plan.title, href: `/plans?plan=${plan.id}` }}
        activity={linkedActivity}
        early={!!date && !completion && !logging.command}
        onActivity={activityId ? () => openActivity(activityId) : undefined}
        onFeedback={() => openFeedback(true)}
        footer={
          <>
            {!isRest(workout) && date && !feedback.reviewing && (
              <InspectorCompletion
                state={logging}
                completed={!!completion}
                strength={strength}
                linked={!!linkedProvider}
                onFeedback={() => openFeedback(true)}
                onLog={() => void leaveFeedback(() => showEditor('completion'))}
                feedback={feedback}
              />
            )}

            {attached.failed && <p role="alert">Could not load attached files.</p>}
          </>
        }
      >
        {completion && (
          <Button
            variant="outline"
            disabled={draftLocked || feedback.busy}
            onClick={() => void leaveFeedback(() => showEditor('completion'))}
          >
            <Edit3 />
            Edit completion
          </Button>
        )}
        {linkedProvider && activityId && (
          <>
            <Button variant="outline" onClick={() => openActivity(activityId)}>
              <Watch /> View imported activity
            </Button>
            <Button
              ref={unlinkButton}
              variant="outline"
              disabled={writeLocked}
              onClick={() =>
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
            >
              <Unlink /> Unlink activity
            </Button>
          </>
        )}
        {completion && completion.status !== 'skipped' && (
          <Button
            className="correct-workout-sport"
            variant="outline"
            disabled={draftLocked || feedback.dirty}
            onClick={() => showEditor('sport')}
          >
            <Edit3 size={14} /> Correct sport
          </Button>
        )}
        <ExtensionSlot kind="inspector" selection={{ kind: 'workout', id: workout.id }} />
        {completion && (
          <div className="inspector-actions session-tools">
            <ExtensionSlot kind="workout-actions" selection={{ kind: 'workout', id: workout.id }} />
          </div>
        )}
        <WorkoutBenchmarks workout={workout} />
        <div className="inspector-actions">
          <Button
            variant="outline"
            className="button"
            disabled={draftLocked || feedback.dirty}
            onClick={() => showEditor('workout')}
          >
            <Edit3 size={14} />
            Edit workout
          </Button>
          <Button variant="outline" className="button" disabled={writeLocked} onClick={duplicate}>
            <Copy size={14} />
            Duplicate
          </Button>
        </div>
        <div className="inspector-actions">
          {!isRest(workout) && !linkedProvider && (!date || completion?.status === 'skipped') && (
            <p className="form-footnote">Linking is unavailable for skipped or undated workouts.</p>
          )}
          {!isRest(workout) && !linkedProvider && date && completion?.status !== 'skipped' && (
            <Button
              variant="outline"
              size="sm"
              className="button small"
              onClick={() => setLinking(true)}
              disabled={draftLocked || feedback.dirty}
            >
              <Link2 size={13} /> Link an activity
            </Button>
          )}
          {dayIndex >= 0 && siblingsOnDate.length > 1 && (
            <details className="session-disclosure reorder-day">
              <summary>Reorder day</summary>
              <Button
                variant="ghost"
                size="icon"
                className="icon-button"
                onClick={() => action.run(() => reorder(-1))}
                aria-label="Move earlier in day"
                disabled={writeLocked || dayIndex === 0}
              >
                <ArrowUp size={15} /> Move earlier in day
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="icon-button"
                onClick={() => action.run(() => reorder(1))}
                aria-label="Move later in day"
                disabled={writeLocked || dayIndex === siblingsOnDate.length - 1}
              >
                <ArrowDown size={15} /> Move later in day
              </Button>
            </details>
          )}
        </div>
        {completion && (
          <>
            {' '}
            {!linkedProvider && !undoClearsLog && (
              <Button
                variant="link"
                className="text-button"
                style={{ marginTop: 8 }}
                disabled={writeLocked || feedback.dirty}
                onClick={async () => {
                  if (
                    !(await confirm(
                      hasLogFiles
                        ? 'Clear completion and detach log files? Originals will stay in your library.'
                        : 'Clear this completion and its logged results?',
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
            <p className="form-footnote">Clear or unlink the log before removing this workout.</p>
          </>
        )}
        {!completion && (
          <div className="danger-zone">
            <Button
              variant="link"
              className="text-button"
              style={{ color: 'var(--danger)' }}
              disabled={writeLocked || !!completion}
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
        )}
        <ErrorMessage error={action.error} />
      </WorkoutReviewPanel>
      {feedbackOpen && (
        <DetailPage
          title="Feedback"
          subtitle={workout.title}
          blockDismiss={feedback.busy}
          close={() => openFeedback(false)}
          actions={
            <>
              <Button
                variant="outline"
                disabled={feedback.busy}
                onClick={() => openFeedback(false)}
              >
                Back to workout
              </Button>
              {feedback.actions}
            </>
          }
        >
          <RecordNumbers
            items={[
              completion?.durationSeconds != null && [
                'Recorded',
                recordTime(completion.durationSeconds),
              ],
              linkedActivity?.averageHeartRateBpm != null && [
                'Avg HR',
                Math.round(linkedActivity.averageHeartRateBpm) + ' bpm',
              ],
            ]}
          />
          {feedback.fields}
          {feedback.error}
        </DetailPage>
      )}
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
          onUnlinked={() => closeActionsRef.current?.()}
          onClose={() => setUnlinkReview(null)}
          restoreFocus={() => {
            if (unlinkButton.current) unlinkButton.current.focus({ preventScroll: true });
            // A successful unlink also dismisses More actions. Let both focus scopes release.
            else
              requestAnimationFrame(() =>
                logging.logButton.current?.focus({ preventScroll: true }),
              );
          }}
        />
      )}
      {editor === 'workout' && (
        <WorkoutEditor
          workout={workout}
          onSaved={() => closeActionsRef.current?.()}
          onClose={() => showEditor(null)}
        />
      )}
      {editor === 'sport' && (
        <WorkoutSportEditor
          key={workout.id}
          workout={workout}
          activity={linkedActivity}
          date={date}
          onClose={() => showEditor(null)}
          onSaved={(saved, id) => {
            closeActionsRef.current?.();
            logging.onSportSaved(saved, id);
          }}
        />
      )}
      {editor === 'completion' && (
        <CompletionEditor
          onAction={(next) => {
            showEditor(next === 'edit' ? 'workout' : null);
            if (next === 'link') setLinking(true);
            if (next === 'duplicate') void duplicate();
          }}
          initialSet={initialSet}
          initialExercise={selectedExercise}
          workout={workout}
          onClose={() => showEditor(null)}
          onSaved={(saved, id) => {
            closeActionsRef.current?.();
            logging.onSaved(saved, id);
          }}
        />
      )}
      {linking && (
        <LinkActivityDialog
          workout={workout}
          onLinked={() => closeActionsRef.current?.()}
          onClose={() => setLinking(false)}
        />
      )}
    </>
  );
}

export function LinkActivityDialog({
  workout: initialWorkout,
  onLinked,
  onClose,
}: {
  workout: Workout;
  onLinked?: () => void;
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
  const chosen = available.find((a) => a.id === selected);
  const linkKey = useMemo(requestId, [selected]);
  return (
    <Modal
      open
      className="workout-link-dialog"
      blockDismiss={action.busy}
      onClose={onClose}
      title="Link an activity"
      description={`Choose the imported activity for ${workout.title}.`}
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (!chosen || disconnected || action.busy) return;
          void action.run(
            () =>
              mutate(
                request,
                [
                  {
                    action: 'workout.link',
                    id: workout.id,
                    expectedRevision: workout.revision,
                    activityId: selected,
                  },
                ],
                linkKey,
              ),
            () => {
              onLinked?.();
              onClose();
            },
          );
        }}
      >
        {available.length ? (
          <>
            <Field label="Imported activity">
              <NativeSelect
                required
                disabled={action.busy}
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">Choose an activity</option>
                {available.map((activity) => (
                  <option key={activity.id} value={activity.id}>
                    {dateLabel(activity.localDate)} · {activity.title} ·{' '}
                    {completionDuration(activity.durationSeconds)}
                    {activity.distanceMeters != null &&
                      ' · ' + distance(activity.distanceMeters, data.profile?.units)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {chosen && (
              <>
                <p aria-live="polite">
                  <strong>{chosen.title}</strong>
                  <br />
                  {dateLabel(chosen.localDate)}
                  {chosen.dateSource === 'inferred' && ' · Inferred local date'} ·{' '}
                  {completionDuration(chosen.durationSeconds)}
                  <br />
                  Planned {duration(workout.durationSeconds)}
                  {workout.distanceMeters != null &&
                    ' · ' + distance(workout.distanceMeters, data.profile?.units)}
                  <br />
                  {difference(chosen, workout, data.profile?.units)}
                </p>
                <ReplacementNote activity={chosen} candidate={workout} />
              </>
            )}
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
            Import an activity with the same sport group before linking.
          </EmptyState>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button
            variant="outline"
            type="button"
            className="button"
            disabled={action.busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={disconnected || action.busy || !chosen}>
            {action.busy ? 'Linking…' : 'Link an activity'}
          </Button>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
