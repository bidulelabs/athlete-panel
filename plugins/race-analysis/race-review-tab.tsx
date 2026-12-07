'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Flag } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  NativeSelect,
  PageHeader,
  ReloadableRequestError,
  addDays,
  dateLabel,
  duration,
  localDate,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  activityProviderLabel,
  coveragePageSchema,
  workspaceEnvelopeSchema,
  type Activity,
  type CommandInput,
  type RaceAnalysis,
  type RaceReview,
} from '@athlete-panel/contracts';
import { mutate } from '../training/public/client';
import { ResultDialog } from './race-review-dialog';
import { RaceLessons } from './race-review-lessons';
import { ReviewComparisonView } from './race-review-comparison-view';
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
function useRaceDayRead(raceDate: string, enabled: boolean) {
  const [state, setState] = useState<{
    activities: Activity[];
    pendingProposals: number;
    importFailed: boolean;
    importCheckFailed: boolean;
    error: string | null;
  } | null>(null);
  const load = useCallback(async () => {
    setState(null);
    try {
      const response = await fetch(`/api/workspace?from=${raceDate}&to=${addDays(raceDate, 1)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('The activities could not be loaded.');
      const envelope = workspaceEnvelopeSchema.parse(await response.json());
      const importCheck = await garminImportFailedOn(raceDate).then(
        (importFailed) => ({ importFailed, importCheckFailed: false }),
        () => ({ importFailed: false, importCheckFailed: true }),
      );
      setState({
        activities: envelope.state.activities.filter((activity) => activity.localDate === raceDate),
        pendingProposals: envelope.proposals.filter((proposal) => proposal.status === 'pending')
          .length,
        ...importCheck,
        error: null,
      });
    } catch {
      setState({
        activities: [],
        pendingProposals: 0,
        importFailed: false,
        importCheckFailed: false,
        error: 'The activities of race day could not be loaded.',
      });
    }
  }, [raceDate]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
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
        <dd>{courseName ?? 'An earlier course'}</dd>
      </div>
    </dl>
  );
}

function StartPanel({
  race,
  planned,
  courseName,
  activities,
  onStart,
}: {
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
          defaultValue=""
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
      <Button type="submit" disabled={action.busy}>
        {action.busy ? 'Starting…' : planned ? 'Start the review' : 'Record result only'}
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
    onOpenTab: (tab: 'preparation' | 'race-day' | 'scenarios') => void;
  }) {
  const timezone = data.profile?.timezone;
  const raceHasRun = race.date <= localDate(new Date(), timezone);
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const review = data.raceReviews.find((candidate) => candidate.eventId === race.id);
  const raceDate = review?.raceDate ?? race.date;
  const activities = useRaceDayRead(raceDate, review !== undefined || raceHasRun);
  const [editing, setEditing] = useState<false | 'result' | 'activity'>(false);
  const currentCourseId = course?.id ?? null;
  const header = (
    <PageHeader
      eyebrow="Race / Review"
      title={race.title}
      description={dateLabel(raceDate, longDate)}
      actions={
        review && (
          <Button variant="outline" onClick={() => setEditing('result')}>
            Edit result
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
  const start = async (planned: PlannedRace | null, activity: RaceReview['activity']) => {
    try {
      return await request('race-analysis', 'review-start', {
        expectedRevision: revision,
        idempotencyKey: crypto.randomUUID(),
        command: {
          action: 'raceReview.create',
          values: {
            id: crypto.randomUUID(),
            eventId: race.id,
            raceDate: race.date,
            planned,
            activity,
          },
        },
      });
    } catch (error) {
      if (!(error instanceof ReloadableRequestError)) throw error;
      throw new ReloadableRequestError(error.message, async () => {
        await error.reload();
        if (!(await reloadAnalysis())) throw new Error('Unable to reload course analysis.');
      });
    }
  };
  if (!review && !raceHasRun)
    return message(
      'Review after race day',
      `You can start the review from ${dateLabel(race.date, longDate)}. Until then, Race day and Scenarios are where the plan changes.`,
      <div className="race-empty-actions">
        <Button onClick={() => onOpenTab('race-day')}>Open Race day</Button>
        <Button variant="outline" onClick={() => onOpenTab('scenarios')}>
          Open Scenarios
        </Button>
      </div>,
    );
  if (!review && racePlan && writtenForEarlierCourse(racePlan, currentCourseId))
    return message(
      'Plan written for an earlier course',
      'The saved plan was written for a different course than the one on this race. Review the plan in Preparation first, then start the review.',
      <Button onClick={() => onOpenTab('preparation')}>Open Preparation</Button>,
    );
  if (!review)
    return (
      <div className="race-analysis">
        {header}
        <StartPanel
          race={race}
          planned={freeze()}
          courseName={course?.filename}
          activities={activities}
          onStart={(activity) => start(freeze(), activity)}
        />
      </div>
    );
  const linkedActivity = activities.state?.activities.find(
    (activity) => activity.id === review.activity?.id,
  );
  const provider = linkedActivity ? activityProviderLabel(linkedActivity.provider) : null;
  return (
    <div className="race-analysis">
      {header}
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
      <RaceLessons review={review} refresh={refresh} onSave={send} />
      {editing && (
        <ResultDialog
          review={review}
          activities={activities.state?.activities ?? []}
          units={data.profile?.units ?? 'metric'}
          refresh={refresh}
          linkingActivity={editing === 'activity'}
          onSave={send}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
