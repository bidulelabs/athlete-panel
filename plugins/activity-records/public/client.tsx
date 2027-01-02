'use client';
export { Conditions } from '../conditions-view';
export { GroupSummary } from '../condition-groups';

import {
  activityProviderLabel,
  isRunningOrHiking,
  hasStoredRoute,
  sportSelectionLabel,
  type Activity,
  type Workout,
} from '@athlete-panel/contracts';
import {
  Button,
  localDate,
  dateLabel,
  ErrorMessage,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { useRef, useState } from 'react';
import { Conditions } from '../conditions-view';
import { RideRecordings } from '../ride-sources-dialog';
import { ActivitySurface } from '../activity-surface';
import { recordedExerciseResultsText } from '../../training/public/shared';
import {
  RecordHeader,
  InferredDate,
  CreateFromRecording,
  RecordedBenchmark,
  SameDayWorkouts,
  LinkWorkoutDialog,
  UnlinkActivityDialog,
  mutate,
} from '../../training/public/client';
import { ActivityMetrics } from '../activity-metrics';
import { ActivitySportControl } from '../sport-editor';
import '../imported-activity-details.css';
import { Link2, Unlink, ArrowUpRight, Download } from 'lucide-react';

export { ActivityMetrics, HeartRateZones } from '../activity-metrics';
export { ActivitySportControl };
export { TrainerMatches } from '../trainer-matches';
export { submitTrainerRide, onTrainerRideSaved } from '../trainer-sync';
export {
  BaseMapControl,
  BaseMapCredit,
  BaseMapTiles,
  useBaseMap,
  type BaseMap,
} from '../base-map-view';

export function DownloadActivityRoute({ id }: { id: string }) {
  const { request } = useWorkspace();
  const action = useAction();
  return (
    <div className="mt-3">
      <Button
        variant="outline"
        disabled={action.busy}
        onClick={() =>
          action.run(async () => {
            const { filename, gpx } = await request('activity-records', 'download-gpx', { id });
            const url = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          })
        }
      >
        <Download size={15} />
        Download GPX
      </Button>
      <ErrorMessage error={action.error} />
    </div>
  );
}

export function AddPastRace({ activity }: { activity: Activity }) {
  const { data, envelope } = useWorkspace();
  if (
    !envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) ||
    !isRunningOrHiking(activity) ||
    activity.localDate >= localDate(new Date(), data.profile?.timezone) ||
    data.raceLinks.some((l) => l.activityId === activity.id)
  )
    return null;
  return (
    <Button asChild variant="outline">
      <a href={'/races?history=1&fromRun=' + activity.id}>
        Add past race <ArrowUpRight aria-hidden="true" />
      </a>
    </Button>
  );
}
export function ImportedActivityDetails({
  activity,
  linkedWorkout,
  sportEditDisabled,
  onClose,
  onOpenWorkout = onClose,
  allowLinking = false,
  partnerHref,
  closeText = 'Close',
}: {
  activity: Activity;
  linkedWorkout?: Workout;
  sportEditDisabled?: boolean;
  onOpenWorkout?: (id: string) => void;
  onClose: () => void;
  allowLinking?: boolean;
  partnerHref?: string;
  closeText?: string;
}) {
  const { data, envelope, request, disconnected } = useWorkspace();
  const [linking, setLinking] = useState<string>();
  const closeActionsRef = useRef<() => void>(null);
  const [unpair, review] = useState<Workout>();
  const button = useRef<HTMLButtonElement>(null);
  const race =
    envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) &&
    data.raceLinks.find((l) => l.activityId === activity.id);
  const date = dateLabel(activity.localDate, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const resolveSport = activity.sportResolution === 'unresolved';
  const sportControl = (
    <ActivitySportControl
      onSaved={() => closeActionsRef.current?.()}
      activity={activity}
      linkedWorkout={linkedWorkout}
      disabled={sportEditDisabled}
    />
  );
  const unlinkAction = linkedWorkout && allowLinking && (
    <Button
      variant="outline"
      disabled={disconnected || sportEditDisabled}
      onClick={(e) => {
        button.current = e.currentTarget;
        review(linkedWorkout);
      }}
    >
      <Unlink size={16} />
      Unlink activity
    </Button>
  );
  const canMatch = allowLinking && !linkedWorkout && !resolveSport;
  const conditions = <Conditions kind="activity" id={activity.id} />;
  const benchmark = <RecordedBenchmark activity={activity} linked={linkedWorkout} />;
  const matchFirst = activity.dateSource === 'inferred' && activity.sport === 'running';
  const relationship = (
    <section className="imported-activity-link">
      {linkedWorkout ? (
        <>
          <h3>Linked workout</h3>
          {partnerHref ? (
            <a
              className="activity-linked-workout"
              aria-label={'Linked to ' + linkedWorkout.title}
              href={partnerHref}
            >
              {linkedWorkout.title}
              <ArrowUpRight size={16} />
            </a>
          ) : (
            <Button
              variant="link"
              className="text-button"
              onClick={() => onOpenWorkout(linkedWorkout.id)}
            >
              {linkedWorkout.title}
              <ArrowUpRight size={15} />
            </Button>
          )}
          <p>
            {linkedWorkout.completion?.linkMethod === 'automatic' ? 'Automatic' : 'Manual'} link ·
            Counted once in actual totals.
          </p>
          <div className="activity-unlink">{unlinkAction}</div>
          {allowLinking && <RideRecordings workout={linkedWorkout} disabled={sportEditDisabled} />}
        </>
      ) : resolveSport ? (
        <>
          <p>Resolve the imported sport before linking.</p>
          {sportControl}
        </>
      ) : canMatch ? (
        <>
          <h3>{matchFirst ? 'Which workout fits?' : 'Planned workout'}</h3>
          <InferredDate activity={activity} />
          <SameDayWorkouts
            key={activity.revision}
            activity={activity}
            disabled={sportEditDisabled}
            review={setLinking}
          />
          <CreateFromRecording activity={activity} disabled={sportEditDisabled} />
        </>
      ) : (
        <p>No workout linked.</p>
      )}
      {unpair && (
        <UnlinkActivityDialog
          provider={activity.provider}
          automatic={unpair.completion?.linkMethod === 'automatic'}
          exerciseResultsText={
            recordedExerciseResultsText(unpair.completion) +
            ' and any links to log files (originals stay in the library)'
          }
          unlink={() =>
            mutate(request, [
              { action: 'workout.unlink', id: unpair.id, expectedRevision: unpair.revision },
            ])
          }
          onUnlinked={() => closeActionsRef.current?.()}
          onClose={() => review(undefined)}
          restoreFocus={() => button.current?.focus({ preventScroll: true })}
        />
      )}
    </section>
  );
  const title = activity.title || activityProviderLabel(activity.provider) + ' activity';
  const sport = resolveSport ? 'Unresolved' : sportSelectionLabel(activity).split(' · ').at(-1)!;
  const details = (
    <ActivitySurface
      title={title}
      description={sport + ' · ' + date}
      dockable={allowLinking}
      onClose={onClose}
      header={
        <RecordHeader
          closeActionsRef={closeActionsRef}
          sport={activity.sportSubgroup === 'strength_training' ? 'strength' : activity.sport}
          label={sport}
          date={activity.localDate}
          status={linkedWorkout ? 'Linked' : 'Unlinked'}
          close={onClose}
          closeLabel="Close dialog"
        >
          {canMatch && (
            <Button
              variant="outline"
              disabled={disconnected || sportEditDisabled}
              onClick={() => setLinking('')}
            >
              <Link2 size={16} /> Link a workout
            </Button>
          )}
          {sportControl}
          {conditions}
          {benchmark}
          {unlinkAction}
          {race && (
            <Button asChild variant="outline">
              <a href={`/races?race=${race.eventId}&tab=analysis`}>
                Analyze race recording <ArrowUpRight />
              </a>
            </Button>
          )}
          <AddPastRace activity={activity} />
          {hasStoredRoute(activity) && <DownloadActivityRoute id={activity.id} />}
        </RecordHeader>
      }
    >
      <div className="dialog-body">
        <h2>{title}</h2>
        <ActivityMetrics
          activity={activity}
          units={data.profile?.units}
          timeZone={data.profile?.timezone}
          relationship={relationship}
          tools={
            !matchFirst && (
              <div className="recording-tools">
                {conditions}
                {benchmark}
              </div>
            )
          }
        />
      </div>
      {!allowLinking && (
        <div className="dialog-actions">
          <Button variant="outline" onClick={onClose}>
            {closeText}
          </Button>
        </div>
      )}
    </ActivitySurface>
  );
  return (
    <>
      {details}
      {allowLinking && linking !== undefined && (
        <LinkWorkoutDialog
          activity={activity}
          workoutId={linking}
          onLinked={() => closeActionsRef.current?.()}
          onClose={() => setLinking(undefined)}
        />
      )}
    </>
  );
}
export { recordingSourceHint } from '../power-sources';
