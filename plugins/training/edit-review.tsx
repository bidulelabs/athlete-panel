'use client';

import type { CommandInput, Plan, Workout } from '@athlete-panel/contracts';
import {
  Button,
  Field,
  fetchWorkspace,
  dateLabel,
  NativeSelect,
  ReloadableRequestError,
  requestId,
  useWorkspace,
  type useAction,
} from '@athlete-panel/ui';
import { useLayoutEffect, useRef, useState } from 'react';
import { unitFieldText } from './unit-field';
import { valueText } from './history-summary';
import { WorkoutPrescription } from './prescription';
import { ExercisePrescription } from './exercises';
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

// Keep the submitted draft mounted. Only an explicit, rejected write can enter review.
// An uncertain response must retain its original idempotency key and recovery flow.
export function useEditReview(original: Workout | undefined, action: Action, onClose: () => void) {
  const { request, from, refresh } = useWorkspace();
  const [attempt, setAttempt] = useState<CommandInput[]>([]);
  const [loaded, setLoaded] = useState<{
    error: ReloadableRequestError;
    workout: Workout | null;
    plans: Plan[];
  }>();
  const edit = attempt[0];
  const latest = loaded?.workout;
  const compare =
    original &&
    latest &&
    loaded.error === action.error &&
    (edit?.action === 'workout.update' || edit?.action === 'workout.complete');
  function close() {
    onClose();
    if (loaded) void refresh();
  }
  async function write(commands: CommandInput[], idempotencyKey: string) {
    try {
      return await request('training', 'mutate', { commands, idempotencyKey });
    } catch (error) {
      if (!original || !(error instanceof ReloadableRequestError) || !error.rejectionReason)
        throw error;
      // A global refresh can unmount the editor when a concurrent change moved
      // this workout outside the calendar. Keep the comparison local until close.
      const conflict = new ReloadableRequestError(
        error.message,
        async () => {
          const { state } = await fetchWorkspace(from, from, 'all');
          const workout = state.workouts.find((item) => item.id === original.id) ?? null;
          setLoaded({ error: conflict, workout, plans: state.plans });
          if (!workout)
            action.setError(
              'This workout was removed. Copy any edits you need before closing the draft.',
            );
        },
        error.rejectionReason,
      );
      throw conflict;
    }
  }
  function send(commands: CommandInput[], idempotencyKey: string) {
    setAttempt(commands);
    return write(commands, idempotencyKey);
  }
  const review = compare && (
    <EditReview
      key={latest.revision}
      original={original}
      latest={latest}
      plans={loaded.plans}
      edit={edit}
      hasLoads={attempt.length > 1}
      close={close}
      save={(values) =>
        void action.run(() => {
          const commands = attempt.map((command) => {
            if (command.action === 'workout.logStrengthLoads')
              return { ...command, expectedRevision: latest.revision };
            if (command.action === 'workout.complete' || command.action === 'workout.update')
              return { ...command, expectedRevision: latest.revision, values } as Edit;
            return command;
          });
          return write(commands, requestId());
        }, onClose)
      }
    />
  );
  return {
    send,
    close,
    review,
    resetReview: () => {
      if (action.error instanceof ReloadableRequestError && action.error.rejectionReason)
        action.setError(null);
    },
  };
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

function EditReview({
  original,
  latest,
  plans,
  edit,
  hasLoads,
  close,
  save,
}: {
  original: Workout;
  latest: Workout;
  plans: Plan[];
  edit: Edit;
  hasLoads: boolean;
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
  const logging = edit.action === 'workout.complete';
  const incompatible = resultsChanged(original, latest, edit, hasLoads);
  const units = data.profile?.units ?? 'metric';
  const resolved = rows.every((row) => row.choice || choices[row.key]);
  const values: Record<string, unknown> = { ...edit.values };
  for (const row of rows) {
    if ((row.choice ?? choices[row.key]) === 'saved') {
      // Omit unchanged patch fields, including legacy defaults that were stored as absent.
      if (logging && (row.key === 'status' || row.key === 'performedDate'))
        values[row.key] = row.current;
      else delete values[row.key];
    }
  }
  const invalidSkip =
    logging &&
    values.status === 'skipped' &&
    ['durationSeconds', 'distanceMeters', 'elevationGainMeters', 'rpe'].some(
      (key) =>
        values[key] != null ||
        (!(key in values) && rows.some((row) => row.key === key && row.current != null)),
    );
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
          {choice ? (
            <small>{choice === 'saved' ? 'Keeping saved value' : 'Keeping your edit'}</small>
          ) : (
            <Field label={`Keep for ${label}`}>
              <NativeSelect
                value={choices[key] ?? ''}
                onChange={(e) => setChoices({ ...choices, [key]: e.target.value })}
              >
                <option value="">Choose a value</option>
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
          A skipped workout cannot keep recorded measurements. Review the status and measurements
          before saving.
        </p>
      )}
      <div className="dialog-actions">
        <Button variant="outline" onClick={close}>
          Use saved version
        </Button>
        <Button
          disabled={disconnected || !resolved || incompatible || invalidSkip}
          onClick={() => save(values)}
        >
          Save reviewed changes
        </Button>
      </div>
    </section>
  );
}
