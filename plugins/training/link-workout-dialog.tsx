'use client';

import { useEffect, useState } from 'react';
import {
  activityProviderLabel,
  canLinkSport,
  sportSelectionLabel,
  type Activity,
  type OperationOutput,
} from '@athlete-panel/contracts';
import {
  Button,
  Modal,
  Field,
  NativeSelect,
  ErrorMessage,
  EmptyState,
  dateLabel,
  duration,
  distance,
  elevation,
  requestId,
  useAction,
  useWorkspace,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import { mutate } from './editors';

export function LinkWorkoutDialog({
  activity,
  workoutId = '',
  onClose,
}: {
  activity: Activity;
  workoutId?: string;
  onClose: () => void;
}) {
  const { data, request, disconnected } = useWorkspace();
  const action = useAction();
  // Keep the reviewed revisions for the lifetime of this draft, including failed refreshes.
  const [query] = useState(() => ({
    sport: activity.sport,
    sportSubgroup: activity.sportSubgroup,
    sportResolution: activity.sportResolution,
    localDate: activity.localDate,
  }));
  const [candidates, setCandidates] = useState<OperationOutput<
    'training',
    'link-candidates'
  > | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoadError(null);
    request('training', 'link-candidates', query).then(
      (rows) => {
        if (active) setCandidates(rows);
      },
      (err: unknown) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Unable to load workouts.');
      },
    );
    return () => {
      active = false;
    };
  }, [query, request, attempt]);
  const [selected, setSelected] = useState(workoutId);
  const [createdWorkoutId] = useState(requestId);
  const [createKey] = useState(requestId);
  const candidate = candidates?.find((workout) => workout.id === selected);
  const createFromActivity = () =>
    void action.run(
      () =>
        mutate(
          request,
          [
            {
              action: 'workout.create',
              values: {
                id: createdWorkoutId,
                title: activity.title.trim().slice(0, 255) || sportSelectionLabel(activity),
                sport: activity.sport,
                sportSubgroup: activity.sportSubgroup ?? null,
                schedule: { kind: 'independent', date: activity.localDate },
                durationSeconds: activity.durationSeconds,
                distanceMeters: activity.distanceMeters,
                plannedElevationGainMeters: activity.elevationMeters,
              },
            },
            {
              action: 'workout.link',
              id: createdWorkoutId,
              expectedRevision: 1,
              activityId: activity.id,
            },
          ],
          createKey,
        ),
      onClose,
    );
  const createFromActivityButton = canLinkSport(activity, activity) && (
    <Button
      type="button"
      variant="outline"
      disabled={disconnected || action.busy}
      onClick={createFromActivity}
    >
      Create a workout from this activity
    </Button>
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Link workout"
      description={`Choose the workout for ${activity.title || 'this activity'}.`}
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (candidate)
            void action.run(
              () =>
                mutate(request, [
                  {
                    action: 'workout.link',
                    id: candidate.id,
                    expectedRevision: candidate.revision,
                    activityId: activity.id,
                  },
                ]),
              onClose,
            );
        }}
      >
        <p>
          Recorded {dateLabel(activity.localDate)} · {duration(activity.durationSeconds)} ·{' '}
          {distance(activity.distanceMeters, data.profile?.units)}
        </p>
        {loadError ? (
          <div>
            <ErrorMessage error={loadError} />
            <Button
              type="button"
              variant="outline"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          </div>
        ) : !candidates ? (
          <p role="status">Loading compatible workouts…</p>
        ) : candidates.length ? (
          <>
            <Field label="Workout">
              <NativeSelect
                required
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">Choose a workout</option>
                {candidates.map((workout) => (
                  <option key={workout.id} value={workout.id}>
                    {workout.date === activity.localDate ? 'Same day · ' : ''}
                    {dateLabel(workout.date)} · {workout.title} · {sportSelectionLabel(workout)} ·
                    Planned {duration(workout.durationSeconds)}
                    {workout.distanceMeters !== null
                      ? ` · ${distance(workout.distanceMeters, data.profile?.units)}`
                      : ''}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {candidate && (
              <p style={{ overflowWrap: 'anywhere' }} aria-live="polite">
                <strong>{candidate.title}</strong>
                <br />
                {dateLabel(candidate.date, {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}{' '}
                · {sportSelectionLabel(candidate)} · Planned {duration(candidate.durationSeconds)}
              </p>
            )}
            {candidate?.completion && (
              <p className="form-footnote">
                {activityProviderLabel(activity.provider)} measurements replace the manually logged{' '}
                {duration(candidate.completion.durationSeconds)} ·{' '}
                {distance(candidate.completion.distanceMeters, data.profile?.units)}
                {candidate.completion.elevationGainMeters != null &&
                  ` · ${elevation(candidate.completion.elevationGainMeters, data.profile?.units)}`}
                . Status, notes and effort are kept.
              </p>
            )}
            <p className="form-footnote">
              The activity is counted once in recorded totals. Linking does not change the planned
              date.
            </p>
            {createFromActivityButton}
          </>
        ) : (
          <EmptyState title="No compatible unlinked workouts" action={createFromActivityButton}>
            {createFromActivityButton
              ? 'Schedule a workout with a matching sport group and subgroup before linking, or create one from this activity.'
              : 'The sport of this activity is not set. Choose it with Edit sport in the activity window, then link a workout or create one from this activity.'}
          </EmptyState>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={disconnected || action.busy || !candidate}>
            {action.busy ? 'Linking…' : 'Link a workout'}
          </Button>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
