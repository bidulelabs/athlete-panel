'use client';

import { useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  activityProviderLabel,
  canLinkSport,
  isUnresolvedActivitySport,
  sportSelectionLabel,
  sportTypeLabel,
  validSportSelection,
  type Activity,
  type Workout,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Modal,
  SubmitButton,
  WorkspaceDraftForm,
  requestId,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import { SportFields } from '../training/public/client';
import { recordedExerciseResultsText } from '../training/public/shared';
import { correctActivitySport, type SportCorrectionSelection } from './sport-correction';

type SportEditorProps = { activity: Activity; linkedWorkout?: Workout; onSaved?: () => void };
type SportControlProps = SportEditorProps & { disabled?: boolean };

function recordedLabel(activity: Activity) {
  const raw = activity.appleHealth?.workoutType ?? activity.garminActivityType?.typeKey;
  const imported = activity.importedSport
    ? { provider: activity.provider, ...activity.importedSport }
    : activity;
  return raw ? sportTypeLabel(raw) : sportSelectionLabel(imported);
}

export function ActivitySportControl({
  activity,
  linkedWorkout,
  disabled,
  onSaved,
}: SportControlProps) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="activity-sport-control">
      {activity.importedSport && (
        <span>
          Recorded as {recordedLabel(activity)} by {activityProviderLabel(activity.provider)}
        </span>
      )}
      <Button type="button" variant="outline" disabled={disabled} onClick={() => setEditing(true)}>
        <Pencil size={14} /> Correct sport
      </Button>
      {editing && (
        <SportEditor
          activity={activity}
          linkedWorkout={linkedWorkout}
          onSaved={onSaved}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

function SportEditor({
  activity,
  linkedWorkout,
  onClose,
  onSaved,
}: SportEditorProps & { onClose: () => void }) {
  const { disconnected, request } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const [reviewed, setReviewed] = useState(activity);
  const [selection, setSelection] = useState(() => ({
    sport:
      validSportSelection(activity) && !isUnresolvedActivitySport(activity) ? activity.sport : '',
    sportSubgroup: activity.sportSubgroup ?? null,
  }));
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const stale = reviewed.revision !== activity.revision;

  function save(value: SportCorrectionSelection) {
    void action.run(async () => {
      const next = correctActivitySport(reviewed, value);
      const conflict =
        linkedWorkout && !canLinkSport(linkedWorkout, next) ? linkedWorkout : undefined;
      if (conflict) {
        const exerciseResultsText = recordedExerciseResultsText(conflict.completion);
        const confirmed = await confirm(
          `“${conflict.title}” will return to Planned. This clears its logged results${exerciseResultsText}, completion notes, reason and perceived effort. The activity keeps its recorded measurements.`,
          'Unlink and save',
        );
        if (!confirmed) return;
      }
      const input = {
        id: reviewed.id,
        expectedRevision: reviewed.revision,
        selection: value,
        ...(conflict && {
          confirmUnlink: { id: conflict.id, expectedRevision: conflict.revision },
        }),
      };
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: requestId() };
      await request('activity-records', 'set-sport', {
        ...input,
        idempotencyKey: attempt.current.key,
      });
      onClose();
      onSaved?.();
    });
  }
  return (
    <Modal
      open
      className="activity-sport-editor"
      onClose={() => {
        if (!action.busy) onClose();
      }}
      title="Edit sport"
      description={`Recorded as ${recordedLabel(reviewed)} by ${activityProviderLabel(reviewed.provider)}. This change applies to this activity in Athlete Panel.`}
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (!stale && selection.sport) save(selection);
        }}
      >
        <SportFields
          sport={selection.sport}
          subgroup={selection.sportSubgroup ?? ''}
          disabled={action.busy}
          onChange={(sport, subgroup) => setSelection({ sport, sportSubgroup: subgroup || null })}
        />
        {stale && (
          <div role="status">
            <p>Saved activity changed. Its current sport is {sportSelectionLabel(activity)}.</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReviewed(activity);
                action.setError(null);
              }}
            >
              Keep editing with this version
            </Button>
          </div>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions flex-wrap">
          {reviewed.importedSport && (
            <Button
              type="button"
              variant="outline"
              disabled={disconnected || action.busy || stale}
              onClick={() => save(null)}
            >
              Use imported sport
            </Button>
          )}
          <Button type="button" variant="outline" disabled={action.busy} onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton
            busy={action.busy}
            disabled={
              disconnected ||
              stale ||
              !selection.sport ||
              correctActivitySport(reviewed, selection) === reviewed
            }
          >
            Save sport
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
