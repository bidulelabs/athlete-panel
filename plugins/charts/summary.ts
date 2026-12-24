import {
  chartsLongLoadAverageDays,
  chartsUsualRangeLookbackNights,
  chartsSports,
  isUnresolvedActivitySport,
  type ChartsHeartRateZoneWeek,
  type ChartsNight,
  type ChartsSport,
  type ChartsSummary,
  type ChartsSummaryInput,
  type SportSelection,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { currentHealthProvider, healthProviders } from '../activity-records/public/shared';
import {
  addDays,
  weeklySummary,
  weekTargets,
  type MetricTotal,
  type SportBreakdown,
} from '../training/public/shared';
import { addMetricTotals } from './metric-totals';

const toChartsSport = (item: SportSelection): ChartsSport =>
  !isUnresolvedActivitySport(item) && chartsSports.includes(item.sport as ChartsSport)
    ? (item.sport as ChartsSport)
    : 'other';

function sumBySport(
  breakdown: SportBreakdown[],
  measure: (recorded: SportBreakdown['actual']) => MetricTotal,
  source: 'actual' | 'planned' = 'actual',
) {
  const bySport = Object.fromEntries(
    chartsSports.map((sport) => [sport, { value: 0, knownCount: 0, missingCount: 0 }]),
  ) as Record<ChartsSport, MetricTotal>;
  for (const entry of breakdown.filter((item) => item.sportSubgroup === null)) {
    const sport = toChartsSport(entry);
    bySport[sport] = addMetricTotals(bySport[sport], measure(entry[source]));
  }
  return bySport;
}

type CalendarWeek = ReturnType<typeof weeklySummary>;

/** Each measure comes from one watch for the whole range, its usual range included. */
function nightsBetween(
  health: WorkspaceState['health'],
  from: string,
  to: string,
): Pick<ChartsSummary, 'nights' | 'nightSources'> {
  const inRange = health.filter(
    (record) => record.localDate >= from && record.localDate <= to && record.value !== null,
  );
  const source = (metric: keyof ChartsSummary['nightSources']) => {
    const records = inRange.filter((record) => record.metric === metric);
    const provider = currentHealthProvider(records);
    return (
      provider && {
        provider,
        leftOut: healthProviders(records).filter((other) => other !== provider),
      }
    );
  };
  const nightSources = {
    restingHeartRateBpm: source('restingHeartRateBpm'),
    hrvMilliseconds: source('hrvMilliseconds'),
  };
  const byDate = new Map<string, ChartsNight>();
  for (const record of inRange) {
    if (record.metric !== 'restingHeartRateBpm' && record.metric !== 'hrvMilliseconds') continue;
    if (record.provider !== nightSources[record.metric]?.provider) continue;
    const night = byDate.get(record.localDate) ?? {
      date: record.localDate,
      restingHeartRateBpm: null,
      restingHeartRateMayBeMinimum: false,
      hrvMilliseconds: null,
    };
    night[record.metric] = record.value;
    if (record.metric === 'restingHeartRateBpm')
      night.restingHeartRateMayBeMinimum = record.provenance?.restingHeartRateMayBeMinimum ?? false;
    byDate.set(record.localDate, night);
  }
  return {
    nights: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    nightSources,
  };
}

function heartRateZoneWeek(
  activities: WorkspaceState['activities'],
  week: { startDate: string; endDate: string },
): ChartsHeartRateZoneWeek {
  const inWeek = activities.filter(
    (activity) => activity.localDate >= week.startDate && activity.localDate <= week.endDate,
  );
  const withZones = inWeek.filter((activity) =>
    activity.heartRateZoneSeconds?.some((seconds) => seconds !== null),
  );
  return {
    startDate: week.startDate,
    endDate: week.endDate,
    zoneSeconds: Array.from({ length: 5 }, (_, zone) =>
      withZones.reduce((total, activity) => total + (activity.heartRateZoneSeconds![zone] ?? 0), 0),
    ),
    activitiesWithZones: withZones.length,
    activitiesWithoutZones: inWeek.length - withZones.length,
  };
}

export function chartsSummary(
  state: WorkspaceState,
  { template, weekStart, weeks }: ChartsSummaryInput,
  /** Read by the server from Activity Records; Charts never fits a model of its own. */
  powerProfile: ChartsSummary['powerProfile'] = null,
): ChartsSummary {
  const lastDay = addDays(weekStart, weeks * 7 - 1);
  const activitiesById = new Map(state.activities.map((activity) => [activity.id, activity]));
  const workoutsById = new Map(state.workouts.map((workout) => [workout.id, workout]));
  const recordedSessions = (week: CalendarWeek) =>
    week.recordedSessions.map((session) => {
      const activity = session.kind === 'activity' ? activitiesById.get(session.id)! : null;
      const completion = activity ? null : workoutsById.get(session.id)!.completion!;
      return {
        id: session.id,
        date: session.localDate,
        title: session.title,
        sport: toChartsSport(activity ?? workoutsById.get(session.id)!),
        averageHeartRateBpm: activity?.averageHeartRateBpm ?? null,
        durationSeconds: session.durationSeconds,
        distanceMeters: activity ? activity.distanceMeters : completion!.distanceMeters,
        elevationMeters: activity
          ? activity.elevationMeters
          : (completion!.elevationGainMeters ?? null),
      };
    });
  const calendarWeeks = Array.from({ length: weeks }, (_, index) =>
    weeklySummary(state, addDays(weekStart, index * 7)),
  );
  const project = (period: CalendarWeek) => {
    const recordedSecondsBySport = sumBySport(
      period.sportBreakdown,
      (value) => value.durationSeconds,
    );
    const plannedBySport = sumBySport(
      period.sportBreakdown,
      (value) => value.durationSeconds,
      'planned',
    );
    const sum = (values: Record<ChartsSport, MetricTotal>) =>
      Object.values(values).reduce(addMetricTotals, { value: 0, knownCount: 0, missingCount: 0 });
    const runs = recordedSessions(period).filter((session) => session.sport === 'running');
    const measuredRuns = runs.filter((run) => run.elevationMeters !== null && !!run.distanceMeters);
    return {
      plannedSeconds: sum(plannedBySport),
      recordedSeconds: sum(recordedSecondsBySport),
      recordedSecondsBySport,
      recordedElevationMetersBySport: sumBySport(
        period.sportBreakdown,
        (value) => value.elevationMeters,
      ),
      recordedElevationLossMeters: sum(
        sumBySport(period.sportBreakdown, (value) => value.elevationLossMeters),
      ),
      runningClimb: {
        sessionCount: runs.length,
        measuredSessionCount: measuredRuns.length,
        elevationMeters: measuredRuns.reduce((sum, run) => sum + run.elevationMeters!, 0),
        distanceMeters: measuredRuns.reduce((sum, run) => sum + run.distanceMeters!, 0),
      },
    };
  };
  return {
    powerProfile: template === 'power-curve' ? powerProfile : null,
    weeks: calendarWeeks.map((week) => ({ weekStart: week.startDate })),
    volume:
      template === 'volume-and-climbing'
        ? {
            buckets: calendarWeeks.map((week) => {
              const targets = weekTargets(state.periods, week.startDate);
              return {
                startDate: week.startDate,
                endDate: week.endDate,
                ...project(week),
                targetSeconds: targets?.weeklyDurationSeconds ?? null,
                targetElevationMeters: targets?.weeklyElevationGainMeters ?? null,
              };
            }),
          }
        : null,
    races: state.events
      .filter((event) => event.kind === 'race' && event.date >= weekStart && event.date <= lastDay)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .map(({ id, date, title }) => ({ id, date, title })),
    ...nightsBetween(state.health, addDays(weekStart, -chartsUsualRangeLookbackNights), lastDay),
    heartRateZoneWeeks:
      template === 'weekly-heart-rate-zones'
        ? calendarWeeks.map((week) => heartRateZoneWeek(state.activities, week))
        : null,
    trainingLoadSessions:
      template === 'estimated-training-load'
        ? [
            ...Array.from({ length: chartsLongLoadAverageDays / 7 }, (_, index) =>
              weeklySummary(state, addDays(weekStart, (index - chartsLongLoadAverageDays / 7) * 7)),
            ),
            ...calendarWeeks,
          ]
            .flatMap(recordedSessions)
            .filter((session) => session.date >= addDays(weekStart, 1 - chartsLongLoadAverageDays))
            .map(({ date, averageHeartRateBpm, durationSeconds }) => ({
              date,
              averageHeartRateBpm,
              durationSeconds,
            }))
        : [],
  };
}
