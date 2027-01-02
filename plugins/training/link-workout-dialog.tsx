'use client';

import { useEffect, useState, useMemo } from 'react';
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
import { DetailPage, DetailRow, recordTime } from './record-detail';
import { Plus, Info, Link2 } from 'lucide-react';
import { mutate } from './editors';

function useWorkoutCandidates(activity: Activity) {
  const { request } = useWorkspace();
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

  return { candidates, loadError, setAttempt };
}

export function SameDayWorkouts({
  activity,
  review,
  disabled,
}: {
  activity: Activity;
  review: (id: string) => void;
  disabled?: boolean;
}) {
  const { data, disconnected } = useWorkspace();
  const { candidates, loadError } = useWorkoutCandidates(activity);
  const today = candidates?.filter((w) => w.date === activity.localDate);
  if (!today)
    return loadError ? <ErrorMessage error={loadError} /> : <p>Checking same-day workouts…</p>;
  if (!today.length) return <p>No compatible workout on this day.</p>;
  return (
    <div className="same-day-workouts">
      {today.some((w) => w.completion) && (
        <p className="inferred-date">
          <strong>Possible duplicate</strong> · A manual session may already count toward your
          totals.
        </p>
      )}
      {today.map((w) => (
        <Button
          variant="ghost"
          key={w.id}
          data-review={w.id}
          disabled={disabled || disconnected}
          onClick={() => review(w.id)}
        >
          <span>
            <strong>{w.title}</strong>
            <small>
              {dateLabel(w.date)}
              {w.durationSeconds != null && ' · ' + recordTime(w.durationSeconds)}
              {w.distanceMeters != null && ' · ' + distance(w.distanceMeters, data.profile?.units)}
            </small>
            <small>{difference(activity, w, data.profile?.units)}</small>
            {w.completion && <small>Manual log · review replacement</small>}
          </span>
          <span>Review ›</span>
        </Button>
      ))}
    </div>
  );
}

export function ReplacementNote({
  activity,
  candidate,
}: {
  activity: Activity;
  candidate: Pick<OperationOutput<'training', 'link-candidates'>[number], 'completion'>;
}) {
  const { data } = useWorkspace();
  return (
    candidate.completion && (
      <p className="replacement-note">
        <strong>Replace manual measurements?</strong>
        <br />
        {activityProviderLabel(activity.provider)} measurements replace the manually logged{' '}
        {candidate.completion.durationSeconds == null
          ? 'Duration unknown'
          : recordTime(candidate.completion.durationSeconds)}{' '}
        · {distance(candidate.completion.distanceMeters, data.profile?.units)}
        {candidate.completion.elevationGainMeters != null &&
          ` · ${elevation(candidate.completion.elevationGainMeters, data.profile?.units)} ascent`}
        . Status, notes and effort are kept. The reason, sets and log files stay with the workout.
        Unlinking will not restore replaced measurements.
      </p>
    )
  );
}

export function difference(
  activity: Activity,
  w: { durationSeconds: number | null; distanceMeters: number | null },
  units?: string,
) {
  const time =
    activity.durationSeconds != null && w.durationSeconds != null
      ? activity.durationSeconds - w.durationSeconds
      : null;
  const meters =
    activity.distanceMeters != null && w.distanceMeters != null
      ? activity.distanceMeters - w.distanceMeters
      : null;
  const seconds = Math.round(Math.abs(time ?? 0));
  const delta =
    seconds % 60
      ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      : seconds / 60 + ' min';
  const length = meters != null ? distance(Math.abs(meters), units) : null;
  return [
    time == null
      ? null
      : time === 0
        ? 'Same duration'
        : 'Recording was ' + delta + (time > 0 ? ' longer' : ' shorter'),
    meters == null
      ? null
      : meters === 0
        ? 'Same distance'
        : (length?.startsWith('0.0 ') ? (units === 'imperial' ? '< 0.1 mi' : '< 0.1 km') : length) +
          (meters > 0 ? ' farther' : ' shorter'),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function InferredDate({ activity }: { activity: Activity }) {
  const { data } = useWorkspace();
  if (activity.dateSource !== 'inferred') return null;
  const local = new Date(activity.startedAt).toLocaleTimeString('en-GB', {
    timeZone: data.profile?.timezone,
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  return (
    <div className="inferred-date">
      <Info size={16} />
      <span>
        <strong>Inferred date</strong> · {dateLabel(activity.localDate)} · {local}
        <br />
        {new Date(activity.startedAt).toISOString().slice(11, 16)} UTC · Check the day before
        linking.
      </span>
    </div>
  );
}

export function CreateFromRecording({
  activity,
  disabled,
  onCreated,
}: {
  activity: Activity;
  disabled?: boolean;
  onCreated?: () => void;
}) {
  const { request, disconnected, data } = useWorkspace();
  const [open, setOpen] = useState(false);
  const action = useAction();
  const [createdWorkoutId] = useState(requestId);
  const [createKey] = useState(requestId);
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
      () => {
        setOpen(false);
        onCreated?.();
      },
    );

  if (!canLinkSport(activity, activity)) return null;
  const close = () => {
    if (!action.busy) setOpen(false);
  };
  return (
    <>
      <DetailRow
        icon={Plus}
        label="Create from recording"
        disabled={disconnected || disabled}
        onClick={() => setOpen(true)}
      />
      {open && (
        <DetailPage
          title="Create from recording"
          subtitle={activity.title}
          close={close}
          actions={
            <>
              <Button variant="outline" disabled={action.busy} onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={disconnected || disabled || action.busy}
                onClick={createFromActivity}
              >
                Create & link
              </Button>
            </>
          }
        >
          <p>
            Create a completed workout on {dateLabel(activity.localDate)} and link this recording.
            It will count once. Other workouts stay unchanged.
          </p>
          <p className="record-copy">
            {sportSelectionLabel(activity)}
            {activity.durationSeconds != null && ' · ' + recordTime(activity.durationSeconds)}
            {activity.distanceMeters != null &&
              ' · ' + distance(activity.distanceMeters, data.profile?.units)}
          </p>
          <InferredDate activity={activity} />
          <ErrorMessage error={action.error} />
        </DetailPage>
      )}
    </>
  );
}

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
  const { candidates, loadError, setAttempt } = useWorkoutCandidates(activity);
  const [selected, setSelected] = useState(workoutId);
  const candidate = candidates?.find((workout) => workout.id === selected);
  const linkKey = useMemo(requestId, [selected]);
  const createFromActivityButton = canLinkSport(activity, activity) && (
    <CreateFromRecording activity={activity} onCreated={onClose} />
  );
  return (
    <Modal
      open
      onClose={onClose}
      className="workout-link-dialog record-page"
      back={() => {
        if (!action.busy) onClose();
      }}
      blockDismiss={action.busy}
      focusHeading
      title={workoutId ? 'Review link' : 'Link workout'}
      description={
        dateLabel(activity.localDate, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }) +
        ' · ' +
        sportSelectionLabel(activity)
      }
    >
      <WorkspaceDraftForm
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (candidate && !action.busy && !disconnected)
            void action.run(
              () =>
                mutate(
                  request,
                  [
                    {
                      action: 'workout.link',
                      id: candidate.id,
                      expectedRevision: candidate.revision,
                      activityId: activity.id,
                    },
                  ],
                  linkKey,
                ),
              onClose,
            );
        }}
      >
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
            {(!workoutId || !candidate) && (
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
            )}
            {candidate && (
              <div aria-live="polite">
                <h3>{candidate.title}</h3>
                {(!workoutId ||
                  sportSelectionLabel(activity) !== sportSelectionLabel(candidate)) && (
                  <p>{sportSelectionLabel(candidate)}</p>
                )}
                <p className="record-copy">
                  {activityProviderLabel(activity.provider)}
                  {activity.appleHealth && ' · ' + activity.appleHealth.recordingSource}
                </p>
                <p>
                  {candidate.completion ? 'Updates this workout.' : 'Marks this workout complete.'}{' '}
                  Counts once. The date and recording stay unchanged.
                </p>
                <div className="record-fact">
                  <span>Recorded</span>
                  <strong>
                    {activity.durationSeconds == null
                      ? 'Duration unknown'
                      : recordTime(activity.durationSeconds)}
                    {activity.distanceMeters != null &&
                      ' · ' + distance(activity.distanceMeters, data.profile?.units)}
                  </strong>
                </div>
                <div className="record-fact">
                  <span>
                    Planned
                    {candidate.date !== activity.localDate && ' · ' + dateLabel(candidate.date)}
                  </span>
                  <strong>
                    {candidate.durationSeconds == null
                      ? 'Duration unknown'
                      : recordTime(candidate.durationSeconds)}
                    {candidate.distanceMeters != null &&
                      ' · ' + distance(candidate.distanceMeters, data.profile?.units)}
                  </strong>
                </div>
                <p className="record-copy">
                  {difference(activity, candidate, data.profile?.units)}
                </p>
                <InferredDate activity={activity} />
              </div>
            )}
            {candidate && <ReplacementNote activity={activity} candidate={candidate} />}
            {!candidate && (
              <p className="form-footnote">
                Recorded · {activity.title} · {dateLabel(activity.localDate)}
              </p>
            )}
            {!candidate && createFromActivityButton}
          </>
        ) : (
          <EmptyState title="No compatible unlinked workouts" action={createFromActivityButton}>
            {createFromActivityButton
              ? 'Schedule a workout with the same sport group before linking, or create one from this activity.'
              : 'The sport of this activity is not set. Choose it with Edit sport in the activity window, then link a workout or create one from this activity.'}
          </EmptyState>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" onClick={onClose}>
            {workoutId ? 'Keep unlinked' : 'Cancel'}
          </Button>
          <Button type="submit" disabled={disconnected || action.busy || !candidate}>
            <Link2 size={16} />
            {action.busy ? 'Linking…' : candidate?.completion ? 'Replace & link' : 'Link workout'}
          </Button>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
