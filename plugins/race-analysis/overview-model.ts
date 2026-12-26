import type {
  RaceAnalysis,
  RaceHistoryResult,
  RaceHistoryRow,
  RaceOverviewData,
  RacePlan,
  TrainingEvent,
} from '@athlete-panel/contracts';
import { daysFrom } from '../training/public/shared';
import { adjustedEstimate, stationArrivals } from './race-day';
import { raceCardHasContent, strategyNeedsReview } from './plan-status';

type Overview = RaceOverviewData;
type Race = Pick<TrainingEvent, 'id' | 'date' | 'title' | 'raceType'>;
type Planning = { analysis: RaceAnalysis; plan?: RacePlan; adjustments: boolean };

export function overviewTiming(value: RaceAnalysis, plan?: RacePlan, adjustments = true) {
  return stationArrivals(
    adjustedEstimate(
      value.estimate,
      (adjustments && plan) || { weatherPercent: 0, effortPercent: 0 },
    ),
    value.sections,
    plan ?? { stations: [], startTime: null, finishCutoff: null },
  );
}

function trailDetails({ analysis, plan, adjustments }: Planning, stale: boolean) {
  const { course } = analysis;
  const day = stale ? null : overviewTiming(analysis, plan, adjustments);
  const station = day?.stations.find((s) => !s.beyondCourse)?.station;
  const gear = plan?.gear ?? [];
  return {
    raceCard: !!plan && raceCardHasContent(plan),
    course: course
      ? {
          distanceMeters: course.analysis.distanceMeters,
          ascentMeters: course.analysis.ascentMeters,
        }
      : null,
    ...(day?.finish.fromStart && {
      finish: day.finish.fromStart,
      estimateBasis: adjustments ? ('plan' as const) : ('course' as const),
    }),
    ...(station && {
      firstStation: { name: station.name, distanceMeters: station.distanceMeters },
    }),
    ...(gear.length > 0 && {
      gearCount: gear.length,
      packed: gear.filter((item) => item.packed).length,
    }),
  };
}

function preparation(
  race: Race,
  today: string,
  planning: Planning,
): NonNullable<Overview['preparation']> {
  const { analysis, plan } = planning;
  const firstSection = plan?.pacing[0];
  const trail = race.raceType !== 'road';
  const needsReview = !!plan && strategyNeedsReview(plan, analysis.course?.id ?? null);
  return {
    daysToStart: daysFrom(today, race.date),
    target: plan?.target ?? '',
    startTime: plan?.startTime ?? null,
    openingEffort: !needsReview && firstSection?.fromMeters === 0 ? firstSection.effort : null,
    pacingWritten: !!firstSection,
    briefingWritten: !!plan?.briefing,
    needsReview,
    raceCard: false,
    ...(trail && trailDetails(planning, needsReview)),
  };
}

// A watch duration can be moving time. Only an official or owner elapsed
// finish is comparable with the frozen forecast including planned stops.
function comparison({ status, timeSeconds, timeSource, result }: RaceHistoryRow) {
  if (
    status !== 'finished' ||
    result?.snapshot !== 'beforeStart' ||
    result.forecastSeconds == null ||
    timeSeconds == null ||
    (timeSource !== 'official' && timeSource !== 'owner')
  )
    return {};
  return {
    forecastSeconds: result.forecastSeconds,
    forecastDifferenceSeconds: timeSeconds - result.forecastSeconds,
  };
}

function outcome(row: RaceHistoryRow): NonNullable<Overview['result']> {
  const { status, timeSeconds, timeSource, result } = row;
  const details: Pick<NonNullable<Overview['result']>, 'published'> = {};
  if (result?.evidence) {
    const {
      watch: _watch,
      contextDigest: _digest,
      designation: _designation,
      ...published
    } = result;
    details.published = published;
  }
  if (status === 'dns') return { status, ...details };
  const difference = result?.watch?.differenceSeconds;
  return {
    status,
    ...details,
    ...(timeSource && { timeSeconds, timeSource }),
    ...(result?.partialDistanceMeters != null && {
      partialDistanceMeters: result.partialDistanceMeters,
    }),
    ...(result?.snapshot && { snapshot: result.snapshot }),
    ...comparison(row),
    ...(difference != null && { watchDifferenceSeconds: difference }),
  };
}

export function nextPreparationAction(
  p: NonNullable<Overview['preparation']>,
  state: Overview['state'],
) {
  if (p.needsReview) return { label: 'Check plan', tab: 'preparation' } as const;
  if (state === 'raceDay' && p.raceCard) return { label: 'Race card', tab: 'race-card' } as const;
  if (state === 'raceDay') return { label: 'Open preparation', tab: 'preparation' } as const;
  if (!p.target) return { label: 'Set a goal', tab: 'preparation' } as const;
  if (p.course === null) return { label: 'Add course', tab: 'course' } as const;
  return {
    label: p.briefingWritten ? 'Open preparation' : 'Add briefing',
    tab: 'preparation',
  } as const;
}

export function recordingFacts(row: RaceHistoryRow, source: string) {
  const watch = row.result?.watch;
  return {
    source,
    durationSeconds: watch
      ? watch.durationSeconds
      : row.timeSource === 'watch' || row.timeSource === 'manual'
        ? row.timeSeconds
        : null,
    distanceMeters: row.recordedDistanceMeters ?? null,
    ascentMeters: row.ascentMeters,
    paceSecondsPerKm: watch?.paceSecondsPerKm ?? row.paceSecondsPerKm,
    hasRoute: !!row.hasRoute,
  };
}

function addRecording(view: Overview, row: RaceHistoryRow, history: RaceHistoryResult) {
  if (!history.access.activities || row.status === 'dns') return;
  if (row.provider && row.hasActivity) view.recording = recordingFacts(row, row.provider);
  // Only a legacy review snapshot uses the generic watch source. It can
  // preserve measurements even though the original can no longer be opened.
  if (row.provider === 'watch' || row.hasActivity === false)
    view.actions.push({ label: 'Find activity', path: view.ownerPath + '&match=1' });
  else if (row.activityId)
    view.actions.push({ label: 'View activity', path: view.ownerPath + '&activity=1' });
  if (row.hasRoute)
    view.actions.push({ label: 'View recorded route', path: view.ownerPath + '&route=1' });
  if (history.proposals?.linkRaceIds.includes(row.id)) view.proposals.push('raceLink');
}

function addResultActions(
  view: Overview,
  path: string,
  permissions: RaceHistoryResult['proposals'],
) {
  view.actions.push(
    view.state === 'reviewed'
      ? { label: 'Open review', path: path + 'review' }
      : { label: 'Record result', path: path + 'review&record=1' },
  );
  if (permissions?.results) view.proposals.push('raceResult');
  if (permissions?.feedback) view.proposals.push('raceFeedback');
  if (permissions?.lessons) view.proposals.push('raceLessons');
}

function initialState(race: Race, today: string, history?: RaceHistoryResult) {
  const row = history?.rows.find((r) => r.id === race.id && r.date === race.date);
  const result = row && history?.access.raceResults && !row.dateConflict ? outcome(row) : undefined;
  const state: Overview['state'] =
    result && result.status !== 'unknown'
      ? 'reviewed'
      : race.date > today
        ? 'upcoming'
        : race.date === today
          ? 'raceDay'
          : 'past';
  return { row, result, state };
}

export function raceOverview({
  race,
  today,
  planning,
  history,
  conflict,
}: {
  race: Race;
  today: string;
  planning?: Planning;
  history?: RaceHistoryResult;
  conflict?: boolean;
}): Overview {
  const { row, result, state } = initialState(race, today, conflict ? undefined : history);
  const path = '/races?race=' + race.id + '&tab=';
  const dateConflict = conflict || row?.dateConflict;
  const view: Overview = {
    raceId: race.id,
    date: race.date,
    title: race.title,
    type: race.raceType ?? 'trail',
    state,
    ownerPath: path + 'overview',
    actions: [],
    proposals: [],
    ...(dateConflict && { dateConflict: true }),
    ...(result && { result }),
  };
  if (dateConflict) {
    view.actions.push({ label: 'Check saved review', path: path + 'review' });
    return view;
  }
  if (planning && (state === 'raceDay' || state === 'upcoming')) {
    view.preparation = preparation(race, today, planning);
    const { label, tab } = nextPreparationAction(view.preparation, state);
    view.actions.push({ label, path: path + tab });
    view.proposals.push('racePlan');
  }
  if (result) addResultActions(view, path, history?.proposals);
  if (row && history) addRecording(view, row, history);
  return view;
}
