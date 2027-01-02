'use client';

import {
  workoutFeedbackSchema,
  type CommandInput,
  type OutcomeEvidence,
  type FileEdit,
  type Plan,
  type Workout,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Field,
  fetchWorkspace,
  dateLabel,
  NativeSelect,
  ReloadableRequestError,
  requestId,
  useWorkspace,
  type useAction,
} from '@athlete-panel/ui';
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { unitFieldText } from './unit-field';
import { valueText } from './history-summary';
import { WorkoutPrescription } from './prescription';
import { ExercisePrescription } from './exercises';
import { FeedbackSummary } from './completion-state';
import './edit-review.css';

type Edit = Extract<CommandInput, { action: 'workout.update' | 'workout.complete' }>;
type Action = ReturnType<typeof useAction>;
const labels: Record<string, string> = {
  title: 'Workout title',
  notes: 'Notes',
  schedule: 'Schedule',
  durationSeconds: 'Duration',
  distanceMeters: 'Distance',
  plannedElevationGainMeters: 'Planned elevation',
  elevationGainMeters: 'Elevation',
  sport: 'Sport',
  sportSubgroup: 'Sport subgroup',
  steps: 'Intervals',
  exercises: 'Exercises',
  kind: 'Planning kind',
  order: 'Position in day',
  status: 'Status',
  performedDate: 'Performed date',
  reason: 'Reason',
  rpe: 'Perceived effort',
  feedback: 'Feedback',
};
function comparable(key: string, value: unknown) {
  if (key === 'kind') return value ?? 'workout';
  if (key === 'exercises') return value ?? [];
  if (key === 'notes' || key === 'reason') return value ?? '';
  return value ?? null;
}
function equal(key: string, a: unknown, b: unknown) {
  return JSON.stringify(comparable(key, a)) === JSON.stringify(comparable(key, b));
}

function reviewFields(original: Workout, latest: Workout, edit: Edit) {
  const logging = edit.action === 'workout.complete';
  const base: Record<string, unknown> = (logging ? original.completion : original) ?? {};
  const saved: Record<string, unknown> = (logging ? latest.completion : latest) ?? {};
  // Legacy defaults are intentionally omitted on the wire. A field that was
  // absent when the editor opened can still have a new value to review.
  const inputs = logging
    ? { notes: original.completion?.notes ?? '', ...edit.values }
    : {
        kind: original.kind,
        sportSubgroup: original.sportSubgroup,
        plannedElevationGainMeters: original.plannedElevationGainMeters,
        exercises: original.exercises,
        notes: original.notes,
        ...edit.values,
      };
  return Object.entries(inputs).flatMap(([key, draft]) => {
    const current = saved[key];
    if (equal(key, current, draft)) return [];
    const mine = !equal(key, base[key], draft);
    const theirs = !equal(key, base[key], current);
    return [
      {
        key,
        label: labels[key] ?? key,
        current,
        draft,
        choice: mine && theirs ? null : mine ? 'draft' : 'saved',
      },
    ];
  });
}

type ReviewedWrite = { commands: CommandInput[]; idempotencyKey: string };

function reviewedWrite(
  commands: CommandInput[],
  revision: number,
  values: Record<string, unknown>,
): ReviewedWrite {
  return {
    idempotencyKey: requestId(),
    commands: commands.map((command) => {
      if (command.action === 'workout.logStrengthLoads')
        return { ...command, expectedRevision: revision };
      if (command.action === 'workout.complete' || command.action === 'workout.update')
        return { ...command, expectedRevision: revision, values } as Edit;
      return command;
    }),
  };
}

export function useEditReview(
  original: Workout | undefined,
  action: Action,
  onClose: () => void,
  readCommands: (form: HTMLFormElement) => CommandInput[],
  onSaved?: (saved: Workout, auditId: string | null) => void,
  fileEdits?: () => Promise<FileEdit[]>,
  outcomeEvidence?: OutcomeEvidence,
) {
  const { request, from, refresh } = useWorkspace();
  const key = useMemo(requestId, [original?.id, original?.revision]);
  const [loaded, setLoaded] = useState<{
    workout: Workout;
    plans: Plan[];
    commands: CommandInput[];
  }>();
  const [pending, setPending] = useState<ReviewedWrite>();
  const currentDraft = useRef(readCommands);
  useLayoutEffect(() => {
    currentDraft.current = readCommands;
  });
  const form = useRef<HTMLFormElement | null>(null);
  const attempt = useRef(0);
  const reviewed = useRef(false);
  function finish() {
    // Inline feedback stays mounted between edits of this workout.
    attempt.current++;
    form.current = null;
    setLoaded(undefined);
    setPending(undefined);
    reviewed.current = false;
    onClose();
  }
  function close() {
    if (reviewed.current) void refresh();
    finish();
  }
  async function write(payload: ReviewedWrite) {
    const sequence = ++attempt.current;
    try {
      const edits = await fileEdits?.();
      return await request('training', 'mutate', {
        ...payload,
        ...(edits?.length && { fileEdits: edits }),
        ...(outcomeEvidence && { outcomeEvidence }),
      });
    } catch (error) {
      // Keep the entire reviewed transaction, including strength commands and
      // its original key, if the server may already have applied it.
      if (error instanceof ReloadableRequestError && !error.rejectionReason) throw error;
      setPending(undefined);
      if (!original || !(error instanceof ReloadableRequestError)) throw error;
      setLoaded(undefined);
      throw new ReloadableRequestError(
        error.message,
        async () => {
          // A global refresh can move the workout out of the editor's range.
          const { state } = await fetchWorkspace(from, from, 'all');
          if (sequence !== attempt.current || !form.current?.isConnected) return;
          reviewed.current = true;
          const workout = state.workouts.find((item) => item.id === original.id);
          if (!workout) {
            action.setError(
              'This workout was removed. Copy any edits you need before closing the draft.',
            );
            return;
          }
          // Read both live inputs and React state after the fetch. Buttons such
          // as Remove interval and Skipped don't emit a form change event.
          if (!form.current.reportValidity()) return;
          try {
            const commands = currentDraft.current(form.current);
            setLoaded({ workout, plans: state.plans, commands });
            action.setError(null);
          } catch (invalid) {
            action.setError(
              invalid instanceof Error ? invalid.message : 'Check the draft before reviewing.',
            );
          }
        },
        error.rejectionReason,
      );
    }
  }
  async function save(payload: ReviewedWrite) {
    const result = await write(payload);
    // A dismissed editor must never close a newer draft or announce its result there.
    if (!form.current?.isConnected) return;
    if (onSaved) {
      const first = payload.commands[0];
      const id = original?.id ?? (first?.action === 'workout.create' ? first.values.id : undefined);
      const change = result.changes.find((item) => item.id === id && item.entity === 'workout');
      const saved = change?.entity === 'workout' ? change.after : original;
      if (saved) onSaved(saved, result.id);
    }
    finish();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    form.current = element;
    void action.run(() => save({ commands: readCommands(element), idempotencyKey: key }));
  }
  const edit = loaded?.commands[0];
  const review = original &&
    loaded &&
    (edit?.action === 'workout.update' || edit?.action === 'workout.complete') && (
      <EditReview
        key={loaded.workout.revision}
        original={original}
        latest={loaded.workout}
        plans={loaded.plans}
        edit={edit}
        hasLoads={loaded.commands.length > 1}
        action={action}
        retrying={!!pending}
        close={close}
        save={(values) =>
          void action.run(() => {
            const payload =
              pending ?? reviewedWrite(loaded.commands, loaded.workout.revision, values);
            setPending(payload);
            return save(payload);
          })
        }
      />
    );
  return { submit, close, review };
}

function resultsChanged(original: Workout, latest: Workout, edit: Edit, hasLoads: boolean) {
  const logging = edit.action === 'workout.complete';
  const recordingChanged =
    logging &&
    ((original.completion?.activityId ?? null) !== (latest.completion?.activityId ?? null) ||
      (original.completion && !latest.completion));
  const strengthChanged =
    logging &&
    (hasLoads || edit.exerciseSets?.length || edit.values.status === 'skipped') &&
    (!equal('exercises', original.exercises, latest.exercises) ||
      !equal(
        'strengthLoads',
        original.completion?.strengthLoads,
        latest.completion?.strengthLoads,
      ) ||
      !equal('strengthSets', original.completion?.strengthSets, latest.completion?.strengthSets));
  return Boolean(recordingChanged || strengthChanged);
}

function describe(key: string, value: unknown, units: 'metric' | 'imperial', plans: Plan[]) {
  if (key === 'feedback' && value != null)
    return <FeedbackSummary feedback={workoutFeedbackSchema.parse(value)} />;
  if (typeof value === 'number' && key === 'durationSeconds' && value % 60)
    return unitFieldText(value, 60) + ' min';
  if (typeof value === 'number' && key === 'distanceMeters') {
    const factor = units === 'imperial' ? 1609.344 : 1000;
    const text = unitFieldText(value, factor);
    return (text.includes('.') ? text : text + '.0') + (units === 'imperial' ? ' mi' : ' km');
  }
  if (
    typeof value === 'number' &&
    (key === 'plannedElevationGainMeters' || key === 'elevationGainMeters')
  )
    return units === 'imperial'
      ? unitFieldText(value, 0.3048) + ' ft'
      : unitFieldText(value, 1) + ' m';
  if (key === 'performedDate' && typeof value === 'string')
    return dateLabel(value, { day: 'numeric', month: 'short', year: 'numeric' });
  if (key === 'schedule' && value && typeof value === 'object' && 'date' in value)
    return dateLabel(String(value.date), { day: 'numeric', month: 'short', year: 'numeric' });

  if (Array.isArray(value)) {
    if (!value.length) return 'None';
    return key === 'steps' ? (
      <WorkoutPrescription steps={value} units={units} />
    ) : (
      <ExercisePrescription exercises={value} imperial={units === 'imperial'} />
    );
  }
  return valueText(comparable(key, value), key, units, plans) ?? 'Not set';
}

const clearedOnSkip = [
  'durationSeconds',
  'distanceMeters',
  'elevationGainMeters',
  'rpe',
  'feedback',
] as const;
const skipFields = new Set<string>(['status', ...clearedOnSkip]);

function reviewedValues(
  edit: Edit,
  rows: ReturnType<typeof reviewFields>,
  choices: Record<string, string>,
) {
  const values: Record<string, unknown> = { ...edit.values };
  for (const row of rows) {
    if ((choices[row.key] || row.choice) !== 'saved') continue;
    // Keep required fields explicit. Omitted patch fields keep their saved
    // value, including legacy defaults that were stored as absent.
    if (edit.action === 'workout.complete' && (row.key === 'status' || row.key === 'performedDate'))
      values[row.key] = row.current;
    else delete values[row.key];
  }
  return values;
}

function EditReview({
  original,
  latest,
  plans,
  edit,
  hasLoads,
  action,
  retrying,
  close,
  save,
}: {
  original: Workout;
  latest: Workout;
  plans: Plan[];
  edit: Edit;
  hasLoads: boolean;
  action: Action;
  retrying: boolean;
  close: () => void;
  save: (values: Record<string, unknown>) => void;
}) {
  const { data, disconnected } = useWorkspace();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const rows = reviewFields(original, latest, edit);
  const incompatible = resultsChanged(original, latest, edit, hasLoads);
  const units = data.profile?.units ?? 'metric';
  const skipChoice =
    edit.action === 'workout.complete' &&
    latest.completion &&
    (edit.values.status === 'skipped' || latest.completion.status === 'skipped');
  const resolved = rows.every((row) => row.choice || choices[row.key]);
  const values = reviewedValues(edit, rows, choices);
  const invalidSkip =
    edit.action === 'workout.complete' &&
    values.status === 'skipped' &&
    (hasLoads ||
      Boolean(edit.exerciseSets?.length) ||
      clearedOnSkip.some(
        (key) => (key in values ? values[key] : latest.completion?.[key]) != null,
      ));
  return (
    <section className="dialog-body edit-review" aria-label="Compare changes">
      <h3 tabIndex={-1} ref={heading}>
        Review changes to {latest.title}
      </h3>
      <p>Saved data reloaded. Review what to keep before saving.</p>
      {rows.map(({ key, label, current, draft, choice }) => (
        <div key={key} className="edit-review-row">
          <strong>{label}</strong>
          <div>Saved · {describe(key, current, units, plans)}</div>
          <div>Your draft · {describe(key, draft, units, plans)}</div>
          {choice && !(skipChoice && skipFields.has(key)) ? (
            <small>{choice === 'saved' ? 'Keeping saved value' : 'Keeping your edit'}</small>
          ) : (
            <Field label={`Keep for ${label}`}>
              <NativeSelect
                disabled={retrying || action.busy}
                value={choices[key] ?? choice ?? ''}
                onChange={(e) => setChoices({ ...choices, [key]: e.target.value })}
              >
                {!choice && <option value="">Choose a value</option>}
                <option value="saved">Saved value</option>
                <option value="draft">My edit</option>
              </NativeSelect>
            </Field>
          )}
        </div>
      ))}
      {!rows.length && <p>The values match. Other parts of this workout changed.</p>}
      {incompatible && (
        <p role="alert">
          The recording or strength results changed. Reopen the workout to check them before logging
          again.
        </p>
      )}
      {invalidSkip && (
        <p role="alert">
          A skipped workout cannot keep recorded measurements or feedback. Review what to keep or
          change the status before saving.
        </p>
      )}
      <ErrorMessage error={action.error} />
      <div className="dialog-actions">
        <Button variant="outline" disabled={action.busy} onClick={close}>
          Use saved version
        </Button>
        <Button
          disabled={action.busy || disconnected || !resolved || incompatible || invalidSkip}
          onClick={() => save(values)}
        >
          {action.busy ? 'Saving…' : retrying ? 'Retry reviewed save' : 'Save reviewed changes'}
        </Button>
      </div>
    </section>
  );
}
