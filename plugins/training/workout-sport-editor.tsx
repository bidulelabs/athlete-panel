'use client';

import { useMemo, useState } from 'react';
import {
  activityProviderLabel,
  sportSelectionLabel,
  sportTypeLabel,
  type Activity,
  type Workout,
  type WorkoutSportCorrection,
} from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  distance,
  ErrorMessage,
  Modal,
  requestId,
  SubmitButton,
  useAction,
  useWorkspace,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import { completionDuration, WorkoutSource, WorkoutStatus } from './completion-state';
import { WorkoutPrescription } from './prescription';
import { recordedSportConflict } from './recorded-sport';
import { SportFields } from './sport-fields';

type Props = {
  workout: Workout;
  activity?: Activity;
  date: string | null;
  onClose: () => void;
  onSaved: (workout: Workout, auditId: string | null) => void;
};

export function WorkoutSportEditor({ workout, activity, date, onClose, onSaved }: Props) {
  const { disconnected, request } = useWorkspace();
  const action = useAction();
  const [values, setValues] = useState<WorkoutSportCorrection['values']>({
    sport: workout.sport!,
    sportSubgroup: workout.sportSubgroup ?? null,
  });
  const revision = workout.revision;
  const activityRevision = activity?.revision ?? null;
  const [reviewed, setReviewed] = useState({ revision, activityRevision });
  const stale = reviewed.revision !== revision || reviewed.activityRevision !== activityRevision;
  const changed =
    values.sport !== workout.sport || values.sportSubgroup !== (workout.sportSubgroup ?? null);
  const conflict = recordedSportConflict(workout, values, activity);
  const idempotencyKey = useMemo(requestId, [reviewed, values]);
  const disabled = !changed || stale || !!conflict || disconnected || action.busy;

  function choose(sport: string, subgroup: string) {
    setValues({ sport, sportSubgroup: subgroup || null });
    action.setError(null);
  }

  async function save() {
    const command: WorkoutSportCorrection = {
      action: 'workout.correctSport',
      id: workout.id,
      expectedRevision: reviewed.revision,
      expectedActivityRevision: reviewed.activityRevision,
      values,
    };
    const result = await request('training', 'mutate', { idempotencyKey, commands: [command] });
    const change = result.changes.find((item) => item.id === workout.id);
    if (change?.entity === 'workout' && change.after) onSaved(change.after, result.id);
    onClose();
  }

  return (
    <Modal
      open
      title="Correct workout sport"
      className="workout-sport-editor"
      onClose={onClose}
      blockDismiss={action.busy}
      hasUnsavedChanges={() => changed}
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void action.run(save);
        }}
      >
        <div className="sport-review-heading">
          <h3>{workout.title}</h3>
          <WorkoutStatus workout={workout} />
        </div>
        <p className="sport-current">
          Current sport · <strong>{sportSelectionLabel(workout)}</strong>
        </p>
        <SportFields
          sport={values.sport}
          subgroup={values.sportSubgroup ?? ''}
          disabled={action.busy}
          onChange={choose}
        />
        <SportWarning
          stale={stale && !action.busy}
          conflict={conflict}
          activity={activity}
          onChoose={choose}
          onReview={() => {
            setReviewed({ revision, activityRevision });
            action.setError(null);
          }}
        />
        <ErrorMessage error={action.error} />
        <SavedResult workout={workout} activity={activity} date={date} />
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={onClose} disabled={action.busy}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy} disabled={disabled}>
            Save sport
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}

function SportWarning({
  stale,
  conflict,
  activity,
  onChoose,
  onReview,
}: {
  stale: boolean;
  conflict: ReturnType<typeof recordedSportConflict>;
  activity?: Activity;
  onChoose: (sport: string, subgroup: string) => void;
  onReview: () => void;
}) {
  if (stale)
    return (
      <div className="sport-warning" role="alert">
        <p>The workout or recording changed. Check the saved results before continuing.</p>
        <Button type="button" variant="outline" onClick={onReview}>
          Keep editing with this version
        </Button>
      </div>
    );
  if (!conflict) return null;
  return (
    <div className="sport-warning" role="alert">
      <p>{conflict.message}</p>
      {activity && conflict.code === 'INVALID_LINK' && (
        <Button type="button" variant="outline" onClick={() => onChoose(activity.sport, '')}>
          Use {sportTypeLabel(activity.sport)}
        </Button>
      )}
    </div>
  );
}

function SavedResult({ workout, activity, date }: Pick<Props, 'workout' | 'activity' | 'date'>) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const result = workout.completion;
  if (!result || result.status === 'skipped') return null;
  const measured = activity ?? result;
  return (
    <>
      <div className="sport-results">
        <WorkoutSource workout={workout} />
        <dl>
          <div>
            <dt>Recorded · {dateLabel(result.performedDate)}</dt>
            <dd>
              {completionDuration(measured.durationSeconds)} ·{' '}
              {distance(measured.distanceMeters, units)}
            </dd>
          </div>
          <div>
            <dt>Planned{date && ' · ' + dateLabel(date)}</dt>
            <dd>
              {completionDuration(workout.durationSeconds)} ·{' '}
              {distance(workout.distanceMeters, units)}
            </dd>
          </div>
        </dl>
        {result.rpe != null && <p>RPE {result.rpe}/10</p>}
        {result.reason && <p className="sport-reason">{result.reason}</p>}
        <p className="sport-recording">
          {activity
            ? `Planned totals follow the new sport. The ${activityProviderLabel(activity.provider)} recording still counts as ${sportSelectionLabel(activity)}.`
            : 'Planned and recorded totals both follow the new sport.'}
        </p>
      </div>
      <p className="sport-kept">
        Only the workout sport changes. Your results, notes, feedback and files stay in place.
      </p>
      {workout.steps.length > 0 && <WorkoutPrescription steps={workout.steps} units={units} />}
    </>
  );
}
