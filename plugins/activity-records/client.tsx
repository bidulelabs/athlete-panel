'use client';
import { WorkoutConditions } from './conditions-view';

import {
  Button,
  NativeSelect,
  Input,
  Badge,
  HistoryNavigation,
  Skeleton,
  localDate,
} from '@athlete-panel/ui';
import { historyRange, type HistoryPeriod } from '@athlete-panel/ui/history-range';
import { useId, useMemo, useState } from 'react';
import {
  dateSchema,
  activityProviderLabel,
  isUnresolvedActivitySport,
  sportGroups,
  sportSubgroups,
  sportTypeLabel,
  sportSelectionLabel,
  type Activity as ActivityRecord,
  type Workout,
} from '@athlete-panel/contracts';
import { Activity, ArrowUpRight, Link2, Search } from 'lucide-react';
import {
  dateLabel,
  distance,
  duration,
  EmptyState,
  ErrorMessage,
  PageHeader,
  SportIcon,
  Stat,
  useAddressValue,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { ActivitySurface } from './activity-surface';
import {
  RecordHeader,
  RecordNumbers,
  recordTime,
  LinkWorkoutDialog,
} from '../training/public/client';
import { effectiveDate } from '../training/public/shared';
import { logCompleteness, logSentence, type LogCompleteness } from './log-completeness';
import { activityMetricSummary } from './summary';
import { useActivitiesInRange } from './use-activities-in-range';
import { ImportedActivityDetails } from './public/client';
import { LinkedComparison } from './comparison-view';
import { RideLinkNotice } from './ride-link-notice';
import { RideSourcesAction } from './ride-sources-dialog';
import { TrainerSync } from './trainer-sync';
import { TrainerMatches } from './trainer-matches';
import './client.css';

export const contributions = {
  'effort-conditions': WorkoutConditions,
  'trainer-sync': TrainerSync,
  'ride-link-notice': RideLinkNotice,
  'ride-sources': RideSourcesAction,
};

type Row = { kind: 'import'; activity: ActivityRecord } | { kind: 'manual'; workout: Workout };
const rowDate = (row: Row) =>
  row.kind === 'import' ? row.activity.localDate : row.workout.completion!.performedDate;
const rowStart = (row: Row) => (row.kind === 'import' ? row.activity.startedAt : '');
const calendarWorkoutHref = (date: string, workout: Workout) =>
  `/calendar?date=${date}&workout=${workout.id}`;

function metricCoverage(
  summary: ReturnType<typeof activityMetricSummary>,
  metric: 'duration' | 'distance',
) {
  const { knownCount, missingCount } = summary;
  if (!knownCount && !missingCount) return undefined;
  if (!missingCount)
    return knownCount === 1 ? '1 activity recorded' : `All ${knownCount} activities recorded`;
  return (
    <>
      {knownCount > 0 && <span className="activity-partial">Partial</span>}
      {knownCount > 0 && ' · '}
      {missingCount} {missingCount === 1 ? 'activity' : 'activities'} missing {metric}
    </>
  );
}

export default function ActivitiesPage({ data }: PluginPageProps) {
  const { navigate, envelope } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const [days, setDays] = useState<HistoryPeriod>(30);
  const [evidenceDate] = useAddressValue('date', '');
  const [endDate, setEndDate] = useState<string | null>(() =>
    dateSchema.safeParse(evidenceDate).success ? evidenceDate : null,
  );
  const { from, to } = historyRange(endDate ?? today, days);
  const history = useActivitiesInRange(from, to);
  const imports = [
    { id: 'garmin', path: '/garmin', label: 'Garmin import' },
    { id: 'apple-health', path: '/apple-health', label: 'Apple Health' },
    { id: 'coros', path: '/coros', label: 'COROS import' },
    { id: 'igpsport', path: '/igpsport', label: 'iGPSPORT import' },
  ].filter(({ id }) => envelope.plugins.some((plugin) => plugin.id === id && plugin.enabled));
  const [chosenSport, setSport] = useAddressValue('sport', 'all');
  const [chosenSubgroup, setSubgroup] = useAddressValue('subgroup', '');
  const [search, setSearch] = useAddressValue('q', '');
  const [linkFilter, setLinkFilter] = useAddressValue('link', '');
  const unlinkedOnly = linkFilter === 'unlinked';
  const sport =
    chosenSport === 'unresolved' || sportGroups.some((group) => group.typeKey === chosenSport)
      ? chosenSport
      : 'all';
  const subgroup = sportSubgroups(sport).some((type) => type.typeKey === chosenSubgroup)
    ? chosenSubgroup
    : '';
  const [comparison, setComparison] = useAddressValue('compareActivities', '');
  const [evidenceId] = useAddressValue('activity', '');
  const [manualId] = useAddressValue('manual', '');
  const [selectedId, setSelectedId] = useState<string | null>(evidenceId || manualId || null);
  const selected = history.activities?.find((activity) => activity.id === selectedId);
  const activitiesInPeriod = useMemo(
    () =>
      (history.activities ?? []).filter(
        (activity) => activity.localDate >= from && activity.localDate <= to,
      ),
    [history.activities, from, to],
  );
  const log = useMemo(
    () =>
      history.activities &&
      logCompleteness(
        { ...data, activities: history.activities },
        { startDate: from, endDate: to },
        today,
      ),
    [data, history.activities, from, to, today],
  );
  const manualInPeriod = log?.manualSessions ?? [];
  const manual = manualInPeriod.find((w) => w.id === selectedId);
  const showSportFilter =
    sport !== 'all' ||
    new Set([
      ...activitiesInPeriod.map((activity) => `${activity.sport}/${activity.sportSubgroup}`),
      ...manualInPeriod.map((workout) => `${workout.sport}/${workout.sportSubgroup}`),
    ]).size > 1;
  const activities = useMemo(
    () =>
      activitiesInPeriod
        .filter(
          (activity) =>
            (!unlinkedOnly || log?.unlinkedImports.some(({ id }) => id === activity.id)) &&
            (sport === 'all' ||
              (sport === 'unresolved'
                ? isUnresolvedActivitySport(activity)
                : activity.sport === sport)) &&
            (!subgroup || activity.sportSubgroup === subgroup) &&
            activity.title.toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [activitiesInPeriod, sport, subgroup, search, unlinkedOnly, log],
  );
  const manualSessions = unlinkedOnly
    ? []
    : manualInPeriod.filter(
        (workout) =>
          (sport === 'all' || workout.sport === sport) &&
          (!subgroup || workout.sportSubgroup === subgroup) &&
          workout.title.toLowerCase().includes(search.toLowerCase()),
      );
  const rows: Row[] = [
    ...activities.map((activity) => ({ kind: 'import' as const, activity })),
    ...manualSessions.map((workout) => ({ kind: 'manual' as const, workout })),
  ].sort((a, b) => rowDate(b).localeCompare(rowDate(a)) || rowStart(b).localeCompare(rowStart(a)));
  const time = activityMetricSummary(activities, 'durationSeconds');
  const length = activityMetricSummary(activities, 'distanceMeters');
  const hasFilters = Boolean(search || sport !== 'all' || unlinkedOnly);
  const clearFilters = () => {
    setSearch('');
    setSport('all');
    setSubgroup('');
    setLinkFilter('');
  };
  return (
    <div className="activities-page">
      <PageHeader
        title="Activities"
        description="Your recorded sessions, linked to the training you planned."
        actions={imports.map(({ id, path, label }) => (
          <Button key={id} variant="outline" className="button" onClick={() => navigate(path)}>
            {label} <ArrowUpRight size={15} />
          </Button>
        ))}
      />
      {activitiesInPeriod.some((a) => a.provider === 'trainer') && (
        <TrainerMatches from={from} to={to} />
      )}
      <HistoryNavigation
        label="Activity dates"
        from={from}
        to={to}
        today={today}
        days={days}
        onDaysChange={setDays}
        onEndChange={(date) => setEndDate(date === today ? null : date)}
      />
      {history.loading ? (
        <div className="activity-history-status" role="status">
          <Skeleton className="h-24 w-full" />
          <p>Loading activities…</p>
        </div>
      ) : history.error ? (
        <div className="activity-history-status">
          <ErrorMessage error={history.error} />
          <Button variant="outline" onClick={history.retry}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {log && (
            <LogStatus
              log={log}
              unlinkedOnly={unlinkedOnly}
              onToggleUnlinked={() => setLinkFilter(unlinkedOnly ? '' : 'unlinked')}
            />
          )}
          <section className="summary-strip activity-summary" aria-label="Activity summary">
            <Stat
              label="Imported sessions"
              value={activities.length}
              hint={activities.length ? undefined : 'No activities in this selection'}
            />
            <Stat
              label="Recorded time"
              value={duration(time.value)}
              hint={metricCoverage(time, 'duration')}
            />
            <Stat
              label="Recorded distance"
              value={distance(length.value, data.profile?.units)}
              hint={metricCoverage(length, 'distance')}
            />
          </section>
          <div className="activity-filters" role="search" aria-label="Filter activities">
            <div className="activity-search">
              <Search size={16} aria-hidden="true" />
              <Input
                aria-label="Search activities"
                placeholder="Search activities"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {showSportFilter && (
              <div className="filter-row">
                <NativeSelect
                  aria-label="Filter activities by sport"
                  value={sport}
                  onChange={(event) => {
                    setSport(event.target.value);
                    setSubgroup('');
                  }}
                >
                  <option value="all">All sports</option>
                  {sportGroups.map((group) => (
                    <option key={group.typeKey} value={group.typeKey}>
                      {sportTypeLabel(group.typeKey)}
                    </option>
                  ))}
                  <option value="unresolved">Unresolved classification</option>
                </NativeSelect>
                {sportSubgroups(sport).length > 0 && (
                  <NativeSelect
                    aria-label="Filter activities by subgroup"
                    value={subgroup}
                    onChange={(event) => setSubgroup(event.target.value)}
                  >
                    <option value="">All subgroups</option>
                    {sportSubgroups(sport).map((type) => (
                      <option key={type.typeKey} value={type.typeKey}>
                        {sportTypeLabel(type.typeKey)}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </div>
            )}
            {hasFilters && (
              <Button variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
          {rows.length ? (
            <table className="activity-table">
              <caption className="sr-only">
                Activities and manual sessions in this selection
              </caption>
              <thead>
                <tr>
                  <th scope="col">Activity</th>
                  <th scope="col">Date</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Distance</th>
                  <th scope="col">Planned session</th>
                  <th scope="col">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  if (row.kind === 'manual')
                    return (
                      <ManualSessionRow
                        view={() => setSelectedId(row.workout.id)}
                        key={row.workout.id}
                        workout={row.workout}
                      />
                    );
                  const { activity } = row;
                  const linked = data.workouts.find(
                    (workout) => workout.completion?.activityId === activity.id,
                  );
                  const title = activity.title || `${sportSelectionLabel(activity)} activity`;
                  return (
                    <tr key={activity.id}>
                      <td className="activity-name">
                        <SportIcon sport={activity.sport} size={21} />
                        <div>
                          <strong>{title}</strong>
                          <small>
                            {sportSelectionLabel(activity)} ·{' '}
                            {activityProviderLabel(activity.provider)}
                          </small>
                        </div>
                      </td>
                      <td className="activity-date">
                        <time dateTime={activity.localDate}>{dateLabel(activity.localDate)}</time>
                      </td>
                      <td className="activity-measurement">
                        <span className="activity-mobile-label" aria-hidden="true">
                          Duration
                        </span>
                        <span
                          className={
                            activity.durationSeconds === null ? 'activity-unknown' : undefined
                          }
                        >
                          {activity.durationSeconds === null
                            ? 'Not recorded'
                            : duration(activity.durationSeconds)}
                        </span>
                      </td>
                      <td className="activity-measurement">
                        <span className="activity-mobile-label" aria-hidden="true">
                          Distance
                        </span>
                        <span
                          className={
                            activity.distanceMeters === null ? 'activity-unknown' : undefined
                          }
                        >
                          {activity.distanceMeters === null
                            ? 'Not recorded'
                            : distance(activity.distanceMeters, data.profile?.units)}
                        </span>
                      </td>
                      <td className="activity-link-status">
                        {linked ? (
                          <Badge className="badge success">
                            <Link2 size={12} aria-hidden="true" />
                            Linked
                          </Badge>
                        ) : (
                          <span>Unlinked</span>
                        )}
                      </td>
                      <td className="activity-details-action">
                        <Button
                          variant="link"
                          aria-label={`View ${title}`}
                          onClick={() => setSelectedId(activity.id)}
                        >
                          View <ArrowUpRight size={14} aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <EmptyState
              icon={<Activity size={26} />}
              title={
                hasFilters
                  ? 'No matching activities'
                  : `No activities from ${dateLabel(from)} to ${dateLabel(to)}`
              }
              action={
                hasFilters ? (
                  <Button variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : imports.length === 1 && imports[0]?.id === 'garmin' ? (
                  <Button
                    variant="default"
                    className="button primary"
                    onClick={() => navigate('/garmin')}
                  >
                    Connect Garmin <ArrowUpRight size={15} />
                  </Button>
                ) : undefined
              }
            >
              {hasFilters
                ? 'Try another search, sport, or date range.'
                : 'Connect an import source to see your recorded activities here.'}
            </EmptyState>
          )}
        </>
      )}
      {comparison && (
        <LinkedComparison key={comparison} value={comparison} onClose={() => setComparison('')} />
      )}
      {manual && !selected && (
        <ManualSessionDetail workout={manual} close={() => setSelectedId(null)} />
      )}
      {selected && (
        <ActivityDetail
          key={selected.id}
          activity={selected}
          refreshing={history.refreshing}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}

function LogStatus({
  log,
  unlinkedOnly,
  onToggleUnlinked,
}: {
  log: LogCompleteness;
  unlinkedOnly: boolean;
  onToggleUnlinked: () => void;
}) {
  const { data } = useWorkspace();
  const [missingOpen, setMissingOpen] = useState(false);
  const missingListId = useId();
  const sentence = logSentence(log);
  return (
    <section className="activity-log-status" aria-label="Log completeness">
      <p>
        {sentence.whole ?? (
          <>
            {sentence.missing && (
              <span>
                <Button
                  variant="link"
                  className="activity-log-part"
                  aria-expanded={missingOpen}
                  aria-controls={missingListId}
                  onClick={() => setMissingOpen(!missingOpen)}
                >
                  {sentence.missing}
                </Button>
                {sentence.unlinked ? ' ·' : '.'}
              </span>
            )}
            {sentence.missing && sentence.unlinked && ' '}
            {sentence.unlinked && (
              <span>
                <Button
                  variant="link"
                  className="activity-log-part"
                  aria-pressed={unlinkedOnly}
                  onClick={onToggleUnlinked}
                >
                  {sentence.unlinked}
                </Button>
                .
              </span>
            )}
          </>
        )}
      </p>
      <ul id={missingListId} hidden={!missingOpen || !sentence.missing}>
        {log.plannedWithNothingRecorded.map((workout) => {
          const date = effectiveDate(workout, data.plans)!;
          return (
            <li key={workout.id}>
              <a href={calendarWorkoutHref(date, workout)}>{workout.title}</a>
              <small>{dateLabel(date)}</small>
            </li>
          );
        })}
      </ul>
      {log.manualMayMatchImport && (
        <p className="activity-log-warning">
          Some manual sessions may match imported activities. Link them so a session is not counted
          twice.
        </p>
      )}
    </section>
  );
}

function ManualSessionDetail({ workout, close }: { workout: Workout; close: () => void }) {
  const { data } = useWorkspace();
  const completion = workout.completion!;
  const date = completion.performedDate;
  const sport = sportSelectionLabel(workout);
  const view = (
    <Button asChild>
      <a href={calendarWorkoutHref(effectiveDate(workout, data.plans) ?? date, workout)}>
        View workout <ArrowUpRight size={14} />
      </a>
    </Button>
  );
  return (
    <ActivitySurface
      title={workout.title}
      description={sport}
      dockable
      onClose={close}
      header={
        <RecordHeader
          sport={workout.sport}
          label={sport}
          date={date}
          status="Manual"
          close={close}
          closeLabel="Close dialog"
        >
          {view}
          <p className="record-copy">Edit the log or correct the sport in the workout.</p>
        </RecordHeader>
      }
    >
      <div className="dialog-body">
        <h2>{workout.title}</h2>
        <div className="recording-layout">
          <div className="recording-primary">
            <RecordNumbers
              items={[
                completion.durationSeconds != null && [
                  'Recorded',
                  recordTime(completion.durationSeconds),
                ],
                workout.sportSubgroup !== 'strength_training' &&
                  completion.distanceMeters != null && [
                    'Distance',
                    distance(completion.distanceMeters, data.profile?.units),
                  ],
              ]}
            />
            <p className="record-copy">Logged manually · No imported measurements.</p>
          </div>
          <section className="imported-activity-link">
            <h3>Workout log</h3>
            <div className="record-fact">
              <span>Perceived effort</span>
              <strong>{completion.rpe == null ? 'Not rated' : completion.rpe + '/10'}</strong>
            </div>
            <p className="record-copy">Manual results open in the workout editor.</p>
          </section>
        </div>
      </div>
      <div className="dialog-actions">{view}</div>
    </ActivitySurface>
  );
}
function ManualSessionRow({ workout, view }: { workout: Workout; view: () => void }) {
  const { data } = useWorkspace();
  const completion = workout.completion!;
  return (
    <tr>
      <td className="activity-name">
        <SportIcon sport={workout.sport} size={21} />
        <div>
          <strong>{workout.title}</strong>
          <small>{sportSelectionLabel(workout)} · Manual</small>
        </div>
      </td>
      <td className="activity-date">
        <time dateTime={completion.performedDate}>{dateLabel(completion.performedDate)}</time>
      </td>
      {(
        [
          ['Duration', completion.durationSeconds, duration],
          [
            'Distance',
            completion.distanceMeters,
            (value: number) => distance(value, data.profile?.units),
          ],
        ] as const
      ).map(([label, value, format]) => (
        <td className="activity-measurement" key={label}>
          <span className="activity-mobile-label" aria-hidden="true">
            {label}
          </span>
          <span className={value === null ? 'activity-unknown' : undefined}>
            {value === null ? 'Not recorded' : format(value)}
          </span>
        </td>
      ))}
      <td className="activity-link-status">
        <span>Logged manually</span>
      </td>
      <td className="activity-details-action">
        <Button variant="link" onClick={view} aria-label={'View ' + workout.title}>
          View <ArrowUpRight size={14} aria-hidden="true" />
        </Button>
      </td>
    </tr>
  );
}

function ActivityDetail({
  activity,
  refreshing,
  onClose,
}: {
  activity: ActivityRecord;
  refreshing: boolean;
  onClose: () => void;
}) {
  const { data } = useWorkspace();
  const [linking, setLinking] = useState<string>();
  const linked = data.workouts.find((w) => w.completion?.activityId === activity.id);
  return (
    <>
      <ImportedActivityDetails
        activity={activity}
        linkedWorkout={linked}
        sportEditDisabled={refreshing}
        onClose={onClose}
        partnerHref={
          linked
            ? calendarWorkoutHref(effectiveDate(linked, data.plans) ?? activity.localDate, linked)
            : undefined
        }
        onLinkWorkout={(id) => setLinking(id ?? '')}
      />
      {linking !== undefined && (
        <LinkWorkoutDialog
          activity={activity}
          workoutId={linking}
          onClose={() => setLinking(undefined)}
        />
      )}
    </>
  );
}
