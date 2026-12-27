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
  Modal,
  sportLabel,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { RecordedBenchmark } from '../../training/public/client';
import { ActivityMetrics } from '../activity-metrics';
import { ActivitySportControl } from '../sport-editor';
import '../imported-activity-details.css';
import { ArrowUpRight, Download } from 'lucide-react';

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
  onLinkWorkout,
  closeText = 'Close',
}: {
  activity: Activity;
  linkedWorkout?: Workout;
  sportEditDisabled?: boolean;
  onOpenWorkout?: (id: string) => void;
  onClose: () => void;
  onLinkWorkout?: () => void;
  closeText?: string;
}) {
  const { data, envelope } = useWorkspace();
  const race =
    envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) &&
    data.raceLinks.find((l) => l.activityId === activity.id);
  const date = dateLabel(activity.localDate, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={activity.title || `${activityProviderLabel(activity.provider)} activity`}
      description={`${sportSelectionLabel(activity)} · ${date}`}
      className="imported-activity-dialog"
    >
      <div className="dialog-body">
        <ActivitySportControl
          activity={activity}
          linkedWorkout={linkedWorkout}
          disabled={sportEditDisabled}
        />
        <ActivityMetrics
          activity={activity}
          units={data.profile?.units}
          timeZone={data.profile?.timezone}
        />
        {race && (
          <Button asChild variant="outline">
            <a href={`/races?race=${race.eventId}&tab=analysis`}>
              Analyze race recording <ArrowUpRight />
            </a>
          </Button>
        )}
        <RecordedBenchmark activity={activity} linked={linkedWorkout} />
        <AddPastRace activity={activity} />
        {hasStoredRoute(activity) && <DownloadActivityRoute id={activity.id} />}
        {activity.dateSource === 'inferred' && (
          <p className="form-footnote">The activity’s calendar date was inferred during import.</p>
        )}
        <section className="imported-activity-link">
          <h3>Linked workout</h3>
          {linkedWorkout ? (
            <>
              <Button
                variant="link"
                className="text-button"
                onClick={() => onOpenWorkout(linkedWorkout.id)}
              >
                {linkedWorkout.title}
                <ArrowUpRight size={15} />
              </Button>
              <p className="form-footnote">
                {sportLabel(linkedWorkout.completion?.status)} · Counted once in actual totals.
              </p>
            </>
          ) : (
            <>
              <p>No workout linked.</p>
              {onLinkWorkout && (
                <Button variant="outline" onClick={onLinkWorkout}>
                  Link a workout
                </Button>
              )}
            </>
          )}
        </section>
        <p className="form-footnote">Imported measurements are read-only.</p>
        <div className="dialog-actions">
          <Button variant="outline" className="button" onClick={onClose}>
            {closeText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export { recordingSourceHint } from '../power-sources';
