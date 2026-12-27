'use client';
import { Conditions } from '../activity-records/public/client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Flag } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  NativeSelect,
  PageHeader,
  addDays,
  dateLabel,
  duration,
  localDate,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  emptyRaceReviewFields,
  activityProviderLabel,
  coveragePageSchema,
  workspaceEnvelopeSchema,
  type Activity,
  type Workout,
  type CommandInput,
  type RaceAnalysis,
  type RaceReview,
} from '@athlete-panel/contracts';
import { mutate } from '../training/public/client';
import { ResultSource } from './result-source';
import { ResultDialog } from './race-review-dialog';
import { WatchSummary, watchDifferenceText } from './result-fields';
import { withAnalysisReload } from './use-analysis';
import { RaceLessons } from './race-review-lessons';
import { ReviewComparisonView } from './race-review-comparison-view';
import { PowerReviewView } from './power-review-view';
import { isCyclingRace } from './race-tabs';
import { reviewComparison } from './race-review-comparison';
import {
  freezePlan,
  reachableStations,
  activityImportFailedOn,
  reviewActivity,
  writtenForEarlierCourse,
  type PlannedRace,
} from './race-review';
import { clockTime } from './presentation';

const longDate = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;
function useRaceDayRead(raceDate: string, matchedId: string | null) {
  const sequence = useRef(0);
  const [state, setState] = useState<{
    activities: Activity[];
    workouts: Workout[];
    pendingProposals: number;
    importFailed: boolean;
    importCheckFailed: boolean;
    error: string | null;
  } | null>(null);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    setState(null);
    try {
      const response = await fetch(`/api/workspace?from=${raceDate}&to=${addDays(raceDate, 1)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('The activities could not be loaded.');
      const envelope = workspaceEnvelopeSchema.parse(await response.json());
      const importCheck = envelope.plugins.some((p) => p.id === 'garmin' && p.enabled)
        ? await garminImportFailedOn(raceDate).then(
            (importFailed) => ({ importFailed, importCheckFailed: false }),
            () => ({ importFailed: false, importCheckFailed: true }),
          )
        : { importFailed: false, importCheckFailed: false };
      if (sequence.current !== request) return;
      setState({
        workouts: envelope.state.workouts,
        activities: envelope.state.activities.filter((activity) => activity.localDate === raceDate),
        pendingProposals: envelope.proposals.filter((proposal) => proposal.status === 'pending')
          .length,
        ...importCheck,
        error: null,
      });
    } catch {
      if (sequence.current !== request) return;
      setState({
        activities: [],
        workouts: [],
        pendingProposals: 0,
        importFailed: false,
        importCheckFailed: false,
        error: 'The activities of race day could not be loaded.',
      });
    }
  }, [raceDate]);
  useEffect(() => {
    void load();
  }, [load, matchedId]);
  return { state, reload: load };
}

async function garminImportFailedOn(raceDate: string) {
  for (let offset = 0; ;) {
    const response = await fetch('/api/plugins/garmin/coverage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filter: 'failed', offset }),
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error('The Garmin import could not be checked.');
    const page = coveragePageSchema.parse(await response.json());
    if (activityImportFailedOn(page.rows, raceDate)) return true;
    offset += page.limit;
    const oldest = page.rows.at(-1);
    if (!oldest || oldest.to < raceDate || offset >= page.total) return false;
  }
}

function PlannedFacts({
  planned,
  courseName,
}: {
  planned: PlannedRace;
  courseName: string | undefined;
}) {
  const reachable = reachableStations(planned);
  return (
    <dl
      className="race-metrics race-review-facts"
      aria-label="Plan as it was when the review started"
    >
      <div>
        <dt>Planned finish</dt>
        <dd>
          {planned.finish ? clockTime(planned.finish.seconds) : 'Unknown'}
          {planned.finish && (
            <small>
              range {clockTime(planned.finish.lowSeconds)}–{clockTime(planned.finish.highSeconds)}
            </small>
          )}
        </dd>
      </div>
      <div>
        <dt>Stations</dt>
        <dd>
          {reachable.length}
          <small>
            {Math.round(reachable.reduce((sum, station) => sum + station.stopSeconds, 0) / 60)} min
            of stops
          </small>
        </dd>
      </div>
      <div>
        <dt>Effort · weather</dt>
        <dd>
          {planned.effortPercent} % · {planned.weatherPercent} %<small>your assumptions</small>
        </dd>
      </div>
      <div>
        <dt>Course</dt>
        <dd>{courseName ?? 'No course'}</dd>
      </div>
    </dl>
  );
}

function StartPanel({
  matchedId,
  race,
  planned,
  courseName,
  activities,
  onStart,
}: {
  matchedId?: string | null;
  race: RaceAnalysis['race'];
  planned: PlannedRace | null;
  courseName: string | undefined;
  activities: ReturnType<typeof useRaceDayRead>;
  onStart: (activity: RaceReview['activity']) => Promise<unknown>;
}) {
  const action = useAction();
  const found = activities.state?.activities ?? [];
  return (
    <form
      className="race-form"
      onSubmit={(event) => {
        event.preventDefault();
        const id = String(new FormData(event.currentTarget).get('activity'));
        void action.run(() =>
          onStart(found.filter((activity) => activity.id === id).map(reviewActivity)[0] ?? null),
        );
      }}
    >
      <h2>Review this race</h2>
      <p className="race-hint">
        {planned
          ? 'Starting the review keeps a copy of the plan as it is now, so you can compare it with what happened.'
          : 'This race has no saved plan. Only the result and your lessons are recorded.'}
      </p>
      {planned && <PlannedFacts planned={planned} courseName={courseName} />}
      <Field
        label="Watch activity of the race"
        hint={`Activities from ${dateLabel(race.date)}. You can link one later.`}
      >
        <NativeSelect
          name="activity"
          disabled={action.busy || activities.state === null}
          key={activities.state === null ? 'loading' : (matchedId ?? 'unmatched')}
          defaultValue={found.some((a) => a.id === matchedId) ? (matchedId ?? '') : ''}
        >
          <option value="">No activity</option>
          {found.map((activity) => (
            <option key={activity.id} value={activity.id}>
              {activity.title} · {duration(activity.durationSeconds)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {activities.state?.error && (
        <p className="race-recovery" role="alert">
          {activities.state.error}{' '}
          <Button type="button" variant="outline" onClick={() => void activities.reload()}>
            Try again
          </Button>
        </p>
      )}
      <ErrorMessage error={action.error} />
      <Button
        type="submit"
        variant="outline"
        disabled={action.busy || (!!matchedId && activities.state === null)}
      >
        {action.busy ? 'Starting…' : 'Start the review'}
      </Button>
      {planned && (
        <p className="race-hint">
          Later edits to the plan, the course or your reference efforts do not change this copy.
        </p>
      )}
    </form>
  );
}

export function RaceReviewTab({
  record,
  onRecordChange,
  race,
  course,
  sections,
  estimate,
  revision,
  data,
  request,
  reloadAnalysis,
  refresh,
  onOpenTab,
}: Pick<PluginPageProps, 'data' | 'request' | 'refresh'> &
  Pick<RaceAnalysis, 'race' | 'course' | 'sections' | 'estimate' | 'revision'> & {
    reloadAnalysis: () => Promise<unknown>;
    record: boolean;
    onRecordChange: (v: boolean) => void;
    onOpenTab: (tab: 'preparation') => void;
  }) {
  const event = data.events.find((e) => e.id === race.id);
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const review = data.raceReviews.find((candidate) => candidate.eventId === race.id);
  const link = data.raceLinks.find((l) => l.eventId === race.id);
  const raceDate = review?.raceDate ?? race.date;
  const activities = useRaceDayRead(raceDate, link?.activityId ?? null);
  const [editing, setEditing] = useState<false | 'result' | 'activity'>(false);
  const currentCourseId = course?.id ?? null;
  const needsPlanReview = !review && racePlan && writtenForEarlierCourse(racePlan, currentCourseId);
  const close = () => {
    setEditing(false);
    onRecordChange(false);
    const url = new URL(window.location.href);
    if (url.searchParams.has('record')) {
      url.searchParams.delete('record');
      window.history.replaceState(window.history.state, '', url);
    }
  };
  const header = (
    <PageHeader
      title="Review"
      description={dateLabel(raceDate, longDate)}
      actions={
        !needsPlanReview && (
          <Button variant={review ? 'outline' : 'default'} onClick={() => onRecordChange(true)}>
            {review ? 'Edit result' : 'Record result'}
          </Button>
        )
      }
    />
  );
  const message = (title: string, body: ReactNode, extra?: ReactNode) => (
    <div className="race-analysis">
      {header}
      <EmptyState icon={<Flag size={25} />} title={title} action={extra}>
        {body}
      </EmptyState>
    </div>
  );
  const freeze = () =>
    racePlan
      ? freezePlan(
          racePlan,
          estimate,
          sections,
          data.profile?.nutrition?.products ?? [],
          new Date(),
          currentCourseId,
        )
      : null;
  const send = (command: CommandInput) => mutate(request, [command]);
  const start = async (command: CommandInput) => {
    if (command.action !== 'raceReview.create') throw new Error('Expected a new review.');
    try {
      return await request('race-analysis', 'review-start', {
        expectedRevision: revision,
        idempotencyKey: crypto.randomUUID(),
        command,
      });
    } catch (error) {
      throw withAnalysisReload(error, reloadAnalysis);
    }
  };
  if (needsPlanReview)
    return message(
      racePlan.writtenFor.courseId
        ? 'Plan written for an earlier course'
        : 'Course added after the plan',
      'Check the plan in Preparation and choose Mark as reviewed before starting the race review.',
      <Button onClick={() => onOpenTab('preparation')}>Open Preparation</Button>,
    );
  const selection = event && event.date === raceDate && (
    <ResultSource
      key={event.id + ':' + event.revision}
      race={event}
      onSave={async (resultDesignation) => {
        await send({
          action: 'event.update',
          id: event.id,
          expectedRevision: event.revision,
          values: { resultDesignation },
        });
      }}
    />
  );
  const dialog = (record || editing) && (review || !link?.activityId || activities.state) && (
    <ResultDialog
      designation={event?.resultDesignation}
      today={localDate(new Date(), data.profile?.timezone ?? 'UTC')}
      analysisRevision={revision}
      creating={!review}
      review={
        review ?? {
          ...emptyRaceReviewFields,
          id: crypto.randomUUID(),
          revision: 1,
          eventId: race.id,
          raceDate,
          timezone: data.profile?.timezone ?? 'UTC',
          planned: freeze(),
          activity:
            activities.state?.activities
              .filter((a) => a.id === link?.activityId)
              .map(reviewActivity)[0] ?? null,
        }
      }
      activities={activities.state?.activities ?? []}
      raceTitle={race.title}
      workouts={activities.state?.workouts ?? []}
      link={link}
      raceType={event?.raceType}
      raceDate={event?.date}
      units={data.profile?.units ?? 'metric'}
      refresh={refresh}
      linkingActivity={editing === 'activity'}
      onSave={review ? send : start}
      onClose={close}
    />
  );
  if (!review)
    return (
      <div className="race-analysis">
        {header}
        {selection}
        {dialog}
        {raceDate <= localDate(new Date(), data.profile?.timezone ?? 'UTC') && (
          <Conditions kind="race" id={race.id} />
        )}
        <StartPanel
          matchedId={link?.activityId}
          race={race}
          planned={freeze()}
          courseName={course?.filename}
          activities={activities}
          onStart={(activity) =>
            start({
              action: 'raceReview.create',
              values: {
                id: crypto.randomUUID(),
                eventId: race.id,
                raceDate,
                planned: freeze(),
                activity,
              },
            })
          }
        />
      </div>
    );
  const linkedActivity = activities.state?.activities.find(
    (activity) => activity.id === review.activity?.id,
  );
  const currentWatch = activities.state?.activities.find(
    (activity) => activity.id === link?.activityId,
  );
  const provider = linkedActivity ? activityProviderLabel(linkedActivity.provider) : null;
  return (
    <div className="race-analysis">
      {header}
      {selection}
      {dialog}
      {link && link.activityId !== (review.activity?.id ?? null) && (
        <div role="status">
          <p>
            The current race recording differs from this saved review. Edit the result to change the
            review’s watch activity.
          </p>
          {currentWatch && (
            <WatchSummary
              watch={reviewActivity(currentWatch)}
              review={review}
              units={data.profile?.units ?? 'metric'}
            />
          )}
          {currentWatch?.durationSeconds != null && review.officialSeconds != null && (
            <p>
              Current watch vs official ·{' '}
              {watchDifferenceText(currentWatch.durationSeconds - review.officialSeconds)}
            </p>
          )}
        </div>
      )}
      <ReviewComparisonView
        review={review}
        comparison={reviewComparison(review, activities.state?.activities ?? [])}
        read={{
          failed: !!activities.state?.error,
          loading: activities.state === null,
          importFailed: activities.state?.importFailed ?? false,
          importCheckFailed: activities.state?.importCheckFailed ?? false,
          activitiesOnRaceDay: activities.state?.activities.length ?? 0,
          pendingProposals: activities.state?.pendingProposals ?? 0,
        }}
        units={data.profile?.units ?? 'metric'}
        activityProvider={provider}
        courseChanged={!!review.planned && review.planned.courseId !== currentCourseId}
        frozenOn={
          review.planned && dateLabel(localDate(new Date(review.planned.frozenAt), review.timezone))
        }
        onEdit={() => setEditing('result')}
        onLinkActivity={() => setEditing('activity')}
        onReload={() => void activities.reload()}
        onUseCurrentActivity={() =>
          send({
            action: 'raceReview.update',
            id: review.id,
            expectedRevision: review.revision,
            values: {
              activity: reviewActivity(
                activities.state!.activities.find(
                  (activity) => activity.id === review.activity?.id,
                )!,
              ),
            },
          })
        }
      />
      {isCyclingRace(data.events.find((event) => event.id === race.id) ?? {}) && (
        <PowerReviewView
          raceId={race.id}
          request={request}
          units={data.profile?.units ?? 'metric'}
          reviewKey={`${review.revision}:${review.activity?.id ?? 'none'}`}
          timezone={review.timezone}
        />
      )}
      <RaceLessons review={review} refresh={refresh} onSave={send} />
    </div>
  );
}
