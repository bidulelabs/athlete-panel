'use client';

import {
  canLinkSport,
  isRest,
  strengthExerciseId,
  type ActivityProvider,
  type CommandInput,
  type Plan,
  type Schedule,
  type Workout,
  type WorkoutStep,
} from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  distance,
  duration,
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
import { ArrowDown, ArrowUp, Copy, Edit3, Link2, Plus, Repeat2, Trash2, X } from 'lucide-react';
import { useContext, useRef, useState, type FormEvent } from 'react';
import { effectiveDate } from './dates';
import { workoutDeleteQuestion } from './delete-questions';
import { matchingDate } from './activity-matching';
import { WorkoutStatus, WorkoutSource } from './completion-state';
import { WorkoutReviewPanel } from './workout-review-panel';
import { reviewWorkout } from './workout-review';
import {
  LinkedActivityBlock,
  LinkedResults,
  UnlinkActivityDialog,
  WorkoutActivityDialogContext,
} from './linked-activity';
import { ExerciseEditor, ExerciseLoadFields } from './exercises';
import { recordedExerciseResultsText, strengthLoadEdits, strengthSetEdits } from './strength-loads';
import { storedFromUnitField, unitFieldText, unitFieldTextKeepingTyped } from './unit-field';
import { SportFields } from './sport-fields';
import { usualSport } from './usual-sport';

export async function mutate(
  request: PluginPageProps['request'],
  commands: CommandInput[],
  idempotencyKey = requestId(),
) {
  return request('training', 'mutate', { commands, idempotencyKey });
}

const importPages = {
  garmin: { path: '/garmin', label: 'Open Garmin import' },
  'apple-health': { path: '/apple-health', label: 'Open Apple Health' },
};

const blankStep = (): WorkoutStep => ({
  kind: 'work',
  durationSeconds: 300,
  distanceMeters: null,
  target: null,
  notes: '',
});
function IntervalRow({
  step,
  onChange,
  onRemove,
}: {
  step: any;
  onChange: (step: any) => void;
  onRemove: () => void;
}) {
  const [typedMinutes, setTypedMinutes] = useState('');
  const measure = step.endsOnLapButton
    ? 'lapButton'
    : step.distanceMeters !== null
      ? 'distance'
      : 'time';
  return (
    <div className="interval-editor-row">
      <Field label="Phase">
        <NativeSelect
          value={step.kind}
          onChange={(event) => onChange({ ...step, kind: event.target.value })}
        >
          <option value="warmup">Warm up</option>
          <option value="work">Work</option>
          <option value="recovery">Recovery</option>
          <option value="cooldown">Cool down</option>
        </NativeSelect>
      </Field>
      {measure === 'lapButton' ? (
        <div />
      ) : (
        <Field label={measure === 'distance' ? 'Distance · meters' : 'Duration · minutes'}>
          <Input
            required
            type="number"
            min="0.01"
            step="any"
            value={
              measure === 'distance'
                ? (step.distanceMeters ?? '')
                : unitFieldTextKeepingTyped(typedMinutes, step.durationSeconds, 60)
            }
            onChange={(event) => {
              if (measure !== 'distance') setTypedMinutes(event.target.value);
              onChange({
                ...step,
                ...(measure === 'distance'
                  ? { distanceMeters: Number(event.target.value) }
                  : { durationSeconds: Number(event.target.value) * 60 }),
              });
            }}
          />
        </Field>
      )}
      <Field label="Measure">
        <NativeSelect
          value={measure}
          onChange={(event) =>
            onChange({
              ...step,
              durationSeconds: event.target.value === 'time' ? 300 : null,
              distanceMeters: event.target.value === 'distance' ? 1000 : null,
              endsOnLapButton: event.target.value === 'lapButton' || undefined,
            })
          }
        >
          <option value="time">Time</option>
          <option value="distance">Distance</option>
          <option value="lapButton">Lap button</option>
        </NativeSelect>
      </Field>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        className="icon-button"
        aria-label="Remove interval"
        onClick={onRemove}
      >
        <X size={15} />
      </Button>
      <div className="interval-target">
        <Field label="Effort target">
          <NativeSelect
            value={step.target?.kind ?? ''}
            onChange={(event) =>
              onChange({
                ...step,
                target: event.target.value
                  ? { kind: event.target.value, min: NaN, max: NaN }
                  : null,
              })
            }
          >
            <option value="">No target</option>
            <option value="heartRateBpm">Heart rate · bpm</option>
            <option value="powerWatts">Power · watts</option>
            <option value="paceSecondsPerKilometer">Pace · sec/km</option>
            <option value="rpe">RPE · 1–10</option>
          </NativeSelect>
        </Field>
        {step.target && (
          <>
            <Field label="Minimum">
              <Input
                required
                type="number"
                step="any"
                min="1"
                value={Number.isNaN(step.target.min) ? '' : step.target.min}
                onChange={(event) =>
                  onChange({
                    ...step,
                    target: { ...step.target, min: event.target.valueAsNumber },
                  })
                }
              />
            </Field>
            <Field label="Maximum">
              <Input
                required
                type="number"
                step="any"
                min="1"
                value={Number.isNaN(step.target.max) ? '' : step.target.max}
                onChange={(event) =>
                  onChange({
                    ...step,
                    target: { ...step.target, max: event.target.valueAsNumber },
                  })
                }
              />
            </Field>
          </>
        )}
      </div>
    </div>
  );
}

function IntervalEditor({
  steps,
  setSteps,
}: {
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
            {step.steps.map((child, childIndex) => (
              <IntervalRow
                key={childIndex}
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
              onClick={() =>
                replace(index, { ...step, steps: [...step.steps, blankStep() as any] })
              }
            >
              <Plus size={13} />
              Add repeated step
            </Button>
          </div>
        ) : (
          <IntervalRow
            key={index}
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
                  blankStep() as any,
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
            onChange({ kind: 'plan', planId: plans[0]?.id ?? '', day: 1 });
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
              {plans.map((plan) => (
                <option value={plan.id} key={plan.id}>
                  {plan.title}
                  {!plan.startDate ? ' · undated' : ''}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Day in plan" hint="Day 1 is the plan's start date.">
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
  defaultDate,
  defaultPlan,
  onClose,
}: {
  workout?: Workout;
  defaultDate?: string;
  defaultPlan?: Plan;
  onClose: () => void;
}) {
  const { data, request, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const [schedule, setSchedule] = useState<Schedule>(
    workout?.schedule ??
      (defaultPlan
        ? { kind: 'plan', planId: defaultPlan.id, day: 1 }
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
    (workout?.exercises ?? []).map((exercise, index) =>
      workout?.completion?.strengthLoads || workout?.completion?.strengthSets
        ? { ...exercise, id: strengthExerciseId(exercise, index) }
        : exercise,
    );
  const rest = kind === 'rest';
  const imperial = data.profile?.units === 'imperial';
  const [showStructure, setShowStructure] = useState(Boolean(workout?.steps.length));
  const [key] = useState(requestId);
  const [createId] = useState(requestId);
  const action = useAction();
  const [factor] = useState(data.profile?.units === 'imperial' ? 1609.344 : 1000);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const payload = {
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
      plannedElevationGainMeters:
        rest || values.get('elevation') === ''
          ? null
          : Number(values.get('elevation')) / (imperial ? 3.28084 : 1),
      steps: rest ? [] : steps,
      exercises: rest ? [] : (editedExercises ?? workout?.exercises ?? []),
      notes: String(values.get('notes') ?? ''),
      order:
        workout?.order ??
        data.workouts.filter(
          (w) =>
            effectiveDate(w, data.plans) ===
            (schedule.kind === 'independent' ? schedule.date : null),
        ).length + 1,
    };
    await action.run(
      () =>
        mutate(
          request,
          [
            workout
              ? {
                  action: 'workout.update',
                  id: workout.id,
                  expectedRevision: workout.revision,
                  values: payload,
                }
              : { action: 'workout.create', values: { ...payload, id: createId } },
          ],
          key,
        ),
      onClose,
    );
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={workout ? 'Edit workout' : 'Add workout'}
      description="Build a session that fits your week."
      wide
    >
      <WorkspaceDraftForm className="dialog-body" onSubmit={submit}>
        <Field label="Workout title">
          <Input
            required
            autoFocus
            name="title"
            maxLength={255}
            defaultValue={workout?.title ?? ''}
            placeholder="e.g. Endurance ride"
          />
        </Field>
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
                defaultValue={
                  workout?.plannedElevationGainMeters == null
                    ? ''
                    : Number(
                        (workout.plannedElevationGainMeters * (imperial ? 3.28084 : 1)).toFixed(2),
                      )
                }
              />
            </Field>
          </>
        )}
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
            {showStructure && <IntervalEditor steps={steps} setSteps={setSteps} />}
            <ExerciseEditor exercises={exercises} onChange={setExercises} imperial={imperial} />
          </>
        )}
        <Field label="Workout description" hint="Markdown supported">
          <Textarea
            name="notes"
            rows={3}
            maxLength={20000}
            defaultValue={workout?.notes ?? ''}
            placeholder="Effort, route, or anything to remember…"
          />
        </Field>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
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
  workout: initialWorkout,
  onClose,
}: {
  workout: Workout;
  onClose: () => void;
}) {
  const { data, request, disconnected } = useWorkspace();
  const [workout] = useState(initialWorkout);
  const [imperial] = useState(data.profile?.units === 'imperial');
  const today = localDate(new Date(), data.profile?.timezone);
  const plannedDate = effectiveDate(workout, data.plans);
  const [status, setStatus] = useState<'completed' | 'partial' | 'skipped'>(
    workout.completion?.status ?? 'completed',
  );
  const linked = Boolean(workout.completion?.activityId);
  const action = useAction();
  const [key] = useState(requestId);
  const [factor] = useState(data.profile?.units === 'imperial' ? 1609.344 : 1000);
  return (
    <Modal open onClose={onClose} title="Log completion" description={workout.title}>
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void action.run(() => {
            const loads = status === 'skipped' ? [] : strengthLoadEdits(fields, workout, imperial);
            const exerciseSets = status === 'skipped' ? [] : strengthSetEdits(fields, workout);
            const notes = String(fields.get('completionNotes') ?? '');
            return mutate(
              request,
              [
                {
                  action: 'workout.complete',
                  id: workout.id,
                  expectedRevision: workout.revision,
                  ...(exerciseSets.length ? { exerciseSets } : {}),
                  values: {
                    status,
                    performedDate: linked
                      ? workout.completion!.performedDate
                      : String(fields.get('date')),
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
                    rpe:
                      status === 'skipped' || fields.get('rpe') === ''
                        ? null
                        : Number(fields.get('rpe')),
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
              ],
              key,
            );
          }, onClose);
        }}
      >
        <ToggleGroup
          type="single"
          className="segmented"
          value={status}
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
        <Field label="Performed date">
          <Input
            required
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
        {status !== 'skipped' && (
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
            {linked && (
              <p className="form-footnote">
                Date, duration, and distance come from the linked activity.
              </p>
            )}
            <Field label="Perceived effort · RPE 1–10">
              <Input
                name="rpe"
                type="number"
                min="1"
                max="10"
                step="1"
                placeholder="Optional"
                defaultValue={workout.completion?.rpe ?? ''}
              />
            </Field>
            <ExerciseLoadFields workout={workout} imperial={imperial} />
          </>
        )}
        <Field label={status === 'partial' ? 'Reason for partial completion' : 'Completion reason'}>
          <Textarea
            name="reason"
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
            rows={3}
            maxLength={20000}
            defaultValue={workout.completion?.notes ?? ''}
            placeholder="How did it go?"
          />
        </Field>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy} disabled={disconnected}>
            Save completion
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}

export function WorkoutInspector({
  workout,
  onClose,
  onActivityDetails,
  alwaysOverlay = false,
}: {
  workout: Workout;
  alwaysOverlay?: boolean;
  onClose: () => void;
  onActivityDetails?: (id: string) => void;
}) {
  const confirm = useConfirm();
  const { data, request, from, to, readRange } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [linking, setLinking] = useState(false);
  const action = useAction();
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
  const logButton = useRef<HTMLButtonElement>(null);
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
        workout={reviewWorkout(workout)}
        date={date}
        units={data.profile?.units ?? 'metric'}
        activityLinked={!!linkedProvider}
        onClose={onClose}
        deferResize={editing || completing || linking || !!viewedActivity || unlinkReview !== null}
        alwaysOverlay={alwaysOverlay}
        completion={completion}
        plan={plan && { title: plan.title, href: `/plans?plan=${plan.id}` }}
        completionSection={
          <>
            {!isRest(workout) && (
              <div className="inspector-log-action">
                <Button
                  variant="default"
                  className="button primary full-width"
                  ref={logButton}
                  onClick={() => setCompleting(true)}
                >
                  {linkedProvider && <Edit3 size={16} />}
                  {completion ? 'Edit completion' : 'Log workout'}
                </Button>
              </div>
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
                    exerciseResultsText: recordedExerciseResultsText(completion),
                  })
                }
                unlinkDisabled={action.busy}
                unlinkButton={unlinkButton}
              />
            )}
            {!isRest(workout) && (
              <div className="inspector-section">
                <h3>{linkedProvider ? 'Recorded results' : 'Completion'}</h3>
                {completion ? (
                  <>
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
                          <div>
                            <dt>Duration</dt>
                            <dd>{duration(completion.durationSeconds)}</dd>
                          </div>
                          <div>
                            <dt>Distance</dt>
                            <dd>{distance(completion.distanceMeters, data.profile?.units)}</dd>
                          </div>
                          <div>
                            <dt>Effort</dt>
                            <dd>{completion.rpe == null ? '—' : `${completion.rpe} / 10`}</dd>
                          </div>
                          <div>
                            <dt>Date</dt>
                            <dd>{dateLabel(completion.performedDate)}</dd>
                          </div>
                        </dl>
                      </>
                    )}
                    {completion.reason && (
                      <p style={{ marginTop: 13, whiteSpace: 'pre-wrap' }}>{completion.reason}</p>
                    )}
                    {completion.notes && (
                      <MarkdownContent className="completion-notes" source={completion.notes} />
                    )}
                  </>
                ) : (
                  <>
                    <WorkoutStatus workout={workout} />
                    <p>This session has not been logged yet.</p>
                  </>
                )}
                {completion && !linkedProvider && (
                  <Button
                    variant="link"
                    className="text-button"
                    style={{ marginTop: 8 }}
                    disabled={action.busy}
                    onClick={() =>
                      action.run(() =>
                        mutate(request, [
                          {
                            action: 'workout.clearCompletion',
                            id: workout.id,
                            expectedRevision: workout.revision,
                          },
                        ]),
                      )
                    }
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
          <Button variant="outline" className="button" onClick={() => setEditing(true)}>
            <Edit3 size={14} />
            Edit
          </Button>
          <Button
            variant="outline"
            className="button"
            disabled={action.busy}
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
        </div>
        <div className="inspector-actions">
          {!isRest(workout) && !linkedProvider && (
            <Button
              variant="outline"
              size="sm"
              className="button small"
              onClick={() => setLinking(true)}
              disabled={completion?.status === 'skipped' || !date}
            >
              <Link2 size={13} /> Link activity
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="icon-button"
            onClick={() => action.run(() => reorder(-1))}
            aria-label="Move earlier in day"
            disabled={action.busy || !date}
          >
            <ArrowUp size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="icon-button"
            onClick={() => action.run(() => reorder(1))}
            aria-label="Move later in day"
            disabled={action.busy || !date}
          >
            <ArrowDown size={15} />
          </Button>
        </div>
        <div className="danger-zone">
          <Button
            variant="link"
            className="text-button"
            style={{ color: 'var(--danger)' }}
            disabled={action.busy}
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
            (unlinkButton.current ?? logButton.current)?.focus({ preventScroll: true })
          }
        />
      )}
      {editing && <WorkoutEditor workout={workout} onClose={() => setEditing(false)} />}
      {completing && <CompletionEditor workout={workout} onClose={() => setCompleting(false)} />}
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
            {action.busy ? 'Linking…' : 'Link activity'}
          </Button>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
