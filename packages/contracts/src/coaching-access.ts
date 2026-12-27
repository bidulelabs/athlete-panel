import { comparisonSensorSchema, type ActivityComparisonGrant } from './activity-comparison';
import {
  yearBeforeInclusive,
  historicalScope,
  planningScope,
  type GrantScope,
  type HistoryScope,
  type PlanningScope,
  type RequestedWorkoutLog,
} from './domain';

export const assistantProfiles = {
  Analyse: 'Review my training and answer questions.',
  Plan: 'Analyse my training and propose workouts, programs and goals.',
  'Full coaching':
    'Share private notes, manage training, track injuries, propose injury deletion and remember my preferences.',
};
export type AssistantProfile = keyof typeof assistantProfiles;
export const injuryActions = {
  create: 'Create injuries',
  progress: 'Add progress',
  correct: 'Correct past updates',
  resolve: 'Mark resolved',
  delete: 'Delete injuries',
};
// Every available permission starts on for a new Full coaching approval.
// Only the approved scope authorizes access, including for older connections.
export function recommendedPermissions(
  profile: AssistantProfile,
  publicDemo = false,
  raceAnalysis = true,
  garminMatching = true,
) {
  const planning = profile !== 'Analyse';
  const full = profile === 'Full coaching';
  const shareRaces = full && !publicDemo && raceAnalysis;
  return {
    workoutDates: full && !publicDemo,
    workoutActivityLinks: full && !publicDemo && garminMatching,
    conditions: full && !publicDemo,
    proposeConditions: full && !publicDemo,
    activityComparisons: full && !publicDemo,
    comparePower: full && !publicDemo,
    compareHeartRate: full && !publicDemo,
    compareCadence: full && !publicDemo,
    raceProposalStatus: shareRaces,
    allPastRaces: shareRaces,
    raceLinks: shareRaces,
    recordedRoutes: shareRaces,
    fullRaceHistory: shareRaces,
    managePastRaces: shareRaces,
    benchmarks: full && !publicDemo,
    benchmarkResults: full && !publicDemo,
    benchmarkDefine: full && !publicDemo,
    benchmarkLink: full && !publicDemo,
    benchmarkSchedule: full && !publicDemo,
    performed: true,
    memory: full,
    remember: full,
    preferences: full,
    editPreferences: full,
    equipment: full,
    editEquipment: full,
    events: planning,
    editProfile: full,
    phases: planning,
    objectives: full && !publicDemo,
    outcomes: full && !publicDemo,
    proposeObjectives: full && !publicDemo,
    logs: planning,
    sportCorrections: full && !publicDemo,
    loads: planning,
    historyNotes: full,
    planningNotes: full,
    workoutFiles: full && !publicDemo,
    manageFiles: full && !publicDemo,
    fileLibrary: full && !publicDemo,
    includeRaceLessons: full,
    allowNutritionChanges: full,
    allowRaceScenarios: full,
    followUp: full,
    feedback: full,
    create: full,
    progress: full,
    correct: full,
    resolve: full,
    delete: full,
  };
}
type Range = { from: string; to: string };
export type AccessOptions = {
  profile: AssistantProfile;
  rights: ReturnType<typeof recommendedPermissions>;
  history: Pick<HistoryScope, 'from' | 'to'> | null;
  categories: HistoryScope['categories'];
  weekStartsOn: 0 | 1;
  benchmarkSport?: string;
  benchmarkActivity?: string;
  pastRaceIds?: string[];
  recordings?: ActivityComparisonGrant['recordings'];
  // Omitted uses the preset. An explicit null opts out, including on Full coaching.
  raceHistory?: HistoryScope['raceHistory'] | null;
  planning: Pick<PlanningScope, 'from' | 'to'>;
  workoutDates?: Range;
  today: string;
  injuries?: Range;
  manageFiles?: boolean;
  sharedFiles?: NonNullable<PlanningScope['workoutFiles']>['shared'];
  logOnly?: RequestedWorkoutLog['action'];
  races?: Pick<
    PlanningScope,
    | 'raceIds'
    | 'includeRehearsals'
    | 'includeRaceLessons'
    | 'allowRaceScenarios'
    | 'allowNutritionChanges'
  >;
};
function raceHistoryStart(history: Pick<HistoryScope, 'from' | 'to'>) {
  const january = history.to.slice(0, 4) + '-01-01';
  return history.from && history.from > january ? history.from : january;
}
export function pastRaceRange(range: Range, today: string): Range | undefined {
  if (!range.from || !range.to || !today || range.from >= today || range.from > range.to) return;
  const day = new Date(today + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - 1);
  const to = range.to < today ? range.to : day.toISOString().slice(0, 10);
  return { from: range.from, to };
}
// A read range edit never expands or re-enables a creation permission.
export function intersectPastRaceRange(current: Range | undefined, history: Range, today: string) {
  const bounds = pastRaceRange(history, today);
  if (!bounds || !current?.from || !current.to || current.from > current.to) return;
  const from = current.from > bounds.from ? current.from : bounds.from;
  const to = current.to < bounds.to ? current.to : bounds.to;
  return from <= to ? { from, to } : undefined;
}
// Reading all history must not extend past injury edit permissions.
function injuryStart(history: Pick<HistoryScope, 'from' | 'to'>) {
  return history.from ?? yearBeforeInclusive(history.to);
}
export function assistantAccess({
  profile,
  rights: r,
  history,
  categories,
  weekStartsOn,
  benchmarkSport,
  benchmarkActivity,
  pastRaceIds = [],
  recordings = 'all',
  today,
  raceHistory = history && r.fullRaceHistory
    ? {
        read: true,
        from: raceHistoryStart(history),
        managePastRaces: r.managePastRaces
          ? pastRaceRange({ from: raceHistoryStart(history), to: history.to }, today)
          : undefined,
        to: history.to,
        raceIds: 'all',
        raceIntake: { read: true },
        raceFeedback: { read: true, propose: true },
        raceResults: { read: true, structured: true, published: true, propose: true },
        raceLessons: { propose: true },
        raceAnalysis: { read: true, intervals: true, splits: true },
        raceSensors: { read: true, intervals: true, splits: true },
      }
    : null,
  planning,
  workoutDates,
  injuries,
  sharedFiles,
  manageFiles = r.manageFiles,
  logOnly,
  races,
}: AccessOptions): Extract<GrantScope, { version: 2 }> {
  if (logOnly)
    return {
      version: 2,
      history: null,
      planning: {
        ...planning,
        includeNotes: false,
        logOnly,
        allowWorkoutLogs: logOnly === 'workout.complete',
        allowStrengthLogs: true,
        ...(logOnly === 'workout.complete' && r.workoutFiles && sharedFiles
          ? { workoutFiles: { shared: sharedFiles } }
          : {}),
      },
    };
  const sensors = comparisonSensorSchema.options.filter(
    (k) => ({ power: r.comparePower, heartRate: r.compareHeartRate, cadence: r.compareCadence })[k],
  );
  const activityComparisons: ActivityComparisonGrant | undefined =
    categories.includes('activities') && r.activityComparisons
      ? {
          recordings:
            recordings === 'all'
              ? 'all'
              : recordings.map((v) => ({
                  ...v,
                  sensors: v.sensors.filter((k) => sensors.includes(k)),
                })),
          sensors,
        }
      : undefined;
  const library = r.fileLibrary && !sharedFiles?.length;
  const start = history && injuryStart(history);
  const raceMatching: HistoryScope['raceMatching'] =
    categories.includes('activities') && (r.allPastRaces || pastRaceIds.length)
      ? {
          raceIds: r.allPastRaces ? 'all' : pastRaceIds,
          propose: r.raceLinks,
          importRoutes: r.raceLinks && r.recordedRoutes,
        }
      : undefined;
  if (raceHistory) {
    const { managePastRaces: requested, ...read } = raceHistory;
    const creation = intersectPastRaceRange(requested, read, today);
    // Custom selections opt in explicitly. A restricted list of IDs never includes new events.
    raceHistory = {
      ...read,
      ...(creation && read.raceIds === 'all' && { managePastRaces: creation }),
    };
  }
  if (raceHistory && !categories.includes('activities')) {
    raceHistory = { ...raceHistory };
    delete raceHistory.raceAnalysis;
    delete raceHistory.raceSensors;
  }
  const range =
    injuries ??
    (history && start && start <= today
      ? { from: start, to: history.to > today ? today : history.to }
      : null);
  return {
    version: 2,
    ...(r.raceProposalStatus &&
      ((history &&
        (raceMatching?.propose ||
          raceHistory?.raceFeedback?.propose ||
          raceHistory?.raceResults?.propose ||
          raceHistory?.managePastRaces)) ||
        (profile !== 'Analyse' && races?.raceIds?.length)) && {
        raceProposalStatus: true as const,
      }),
    history: history
      ? {
          ...history,
          ...(raceHistory ? { raceHistory } : {}),
          ...(r.conditions &&
            (categories.includes('activities') ||
              categories.includes('training') ||
              raceHistory?.read) && {
              conditions: { read: true as const, propose: r.proposeConditions },
            }),
          ...(activityComparisons ? { activityComparisons } : {}),
          ...(raceMatching ? { raceMatching } : {}),
          weekStartsOn,
          categories,
          ...(r.benchmarks &&
            categories.includes('training') &&
            (categories.includes('activities') || r.performed) && {
              benchmarks: {
                results: r.benchmarkResults,
                define: r.benchmarkDefine,
                link: r.benchmarkLink && r.benchmarkResults,
                schedule: r.benchmarkSchedule && profile !== 'Analyse',
                ...(benchmarkSport && { sports: [benchmarkSport] }),
                ...(benchmarkActivity && { activityIds: [benchmarkActivity] }),
              },
            }),
          includePerformedExercises: r.performed && categories.includes('training'),
          includeNotes: r.historyNotes,
          includeFollowUp:
            r.followUp && (categories.includes('context') || categories.includes('training')),
        }
      : null,
    planning:
      profile === 'Analyse'
        ? null
        : {
            ...planning,
            ...(profile === 'Full coaching' &&
            r.workoutDates &&
            history?.to === today &&
            planning.from === today &&
            categories.includes('training')
              ? {
                  workoutDates: workoutDates ?? { from: history.from, to: planning.to },
                  ...(r.workoutActivityLinks &&
                    categories.includes('activities') && { allowWorkoutActivityLinks: true }),
                }
              : {}),
            includeCoachingHistory: r.memory,
            allowCoachingDecision: r.remember,
            includeEquipmentPreferences: r.equipment,
            allowEquipmentPreferences: r.equipment && r.editEquipment,
            includeCoachingPreferences: r.preferences,
            allowCoachingPreferences: r.preferences && r.editPreferences,
            includeNotes: r.planningNotes,
            allowEventCreation: r.events,
            allowProfileChanges: r.editProfile,
            allowPhaseChanges: r.phases,
            ...(r.objectives && {
              objectives: {
                read: true as const,
                propose: r.proposeObjectives,
                ...(r.outcomes &&
                  history &&
                  categories.includes('training') && { outcomes: true as const }),
              },
            }),
            allowWorkoutLogs: r.logs,
            ...(r.sportCorrections &&
              history &&
              categories.includes('training') && {
                allowWorkoutSportCorrections: true,
              }),
            allowStrengthLogs: r.loads,
            ...(r.workoutFiles
              ? {
                  workoutFiles: {
                    shared: sharedFiles ?? [],
                    ...(library ? { library: true as const } : {}),
                    ...(manageFiles && (library || sharedFiles?.length)
                      ? { manage: true as const }
                      : {}),
                  },
                }
              : {}),
            includeFollowUp: r.followUp,
            allowFeedback: r.followUp && r.logs && r.feedback,
            ...(r.followUp && range
              ? {
                  injuryManagement: {
                    ...range,
                    create: r.create,
                    progress: r.progress,
                    correct: r.correct,
                    resolve: r.resolve,
                    delete: r.delete,
                  },
                }
              : {}),
            ...(races?.raceIds?.length
              ? {
                  includeRehearsals: true,
                  ...(r.includeRaceLessons ? { includeRaceLessons: true } : {}),
                  ...(r.allowNutritionChanges ? { allowNutritionChanges: true } : {}),
                  ...(r.allowRaceScenarios ? { allowRaceScenarios: true } : {}),
                  ...races,
                }
              : {}),
          },
  };
}
export function effectiveProfile(
  scope: GrantScope,
  publicDemo = false,
  raceAnalysis = true,
  garminMatching = true,
) {
  const h = historicalScope(scope),
    p = planningScope(scope);
  if (p?.logOnly) return 'Workout logging';
  if (!h || !h.includePerformedExercises || h.categories.length !== 4) return 'Customized';
  if (!p)
    return h.conditions ||
      h.benchmarks ||
      h.activityComparisons ||
      h.raceHistory ||
      h.raceMatching ||
      h.includeFollowUp ||
      h.includeNotes
      ? 'Customized'
      : 'Analyse';
  if (!p.allowEventCreation || !p.allowPhaseChanges || !p.allowWorkoutLogs || !p.allowStrengthLogs)
    return 'Customized';
  if (
    !h.conditions &&
    !h.activityComparisons &&
    !h.benchmarks &&
    !h.raceHistory &&
    !h.raceMatching &&
    !h.includeNotes &&
    !p.objectives &&
    !p.includeNotes &&
    !p.allowWorkoutSportCorrections &&
    !p.workoutFiles &&
    !p.raceIds &&
    !p.includeCoachingHistory &&
    !p.allowCoachingDecision &&
    !p.allowProfileChanges &&
    !p.includeEquipmentPreferences &&
    !p.includeCoachingPreferences &&
    !p.includeFollowUp &&
    !h.includeFollowUp
  )
    return 'Plan';
  const range = p.injuryManagement;
  const matching = h.raceMatching;
  const raceHistory = h.raceHistory;
  const expectedRange = raceHistory && pastRaceRange(raceHistory, h.to);
  const fullRaceAccess =
    publicDemo || !raceAnalysis
      ? !matching && !raceHistory
      : 'version' in scope &&
        scope.raceProposalStatus &&
        matching?.raceIds === 'all' &&
        matching.propose &&
        matching.importRoutes &&
        raceHistory?.raceIds === 'all' &&
        raceHistory.from === raceHistoryStart(h) &&
        raceHistory.to === h.to &&
        raceHistory.read &&
        raceHistory.managePastRaces?.from === expectedRange?.from &&
        raceHistory.managePastRaces?.to === expectedRange?.to &&
        raceHistory.raceIntake?.read &&
        raceHistory.raceFeedback?.read &&
        raceHistory.raceFeedback.propose &&
        raceHistory.raceResults?.read &&
        raceHistory.raceResults.structured &&
        raceHistory.raceResults.published &&
        raceHistory.raceResults.propose &&
        raceHistory.raceLessons?.propose &&
        raceHistory.raceAnalysis?.intervals &&
        raceHistory.raceSensors?.intervals &&
        raceHistory.raceAnalysis.splits &&
        raceHistory.raceSensors.splits;
  const b = h.benchmarks;
  return (publicDemo ? !h.conditions : h.conditions?.propose) &&
    (publicDemo
      ? !h.activityComparisons
      : h.activityComparisons?.recordings === 'all' &&
        h.activityComparisons.sensors.length === 3) &&
    (publicDemo
      ? !b
      : b?.define && b.link && b.schedule && b.results && !b.activityIds && !b.sports) &&
    (publicDemo ? !p.objectives : p.objectives?.propose && p.objectives.outcomes) &&
    (publicDemo ? !p.allowWorkoutSportCorrections : p.allowWorkoutSportCorrections) &&
    fullRaceAccess &&
    (!p.workoutDates || !garminMatching || !!p.allowWorkoutActivityLinks) &&
    h.includeNotes &&
    p.includeNotes &&
    (publicDemo ? !p.workoutFiles : p.workoutFiles?.library && p.workoutFiles.manage) &&
    (!p.raceIds ||
      (p.includeRehearsals &&
        p.includeRaceLessons &&
        p.allowNutritionChanges &&
        p.allowRaceScenarios)) &&
    p.includeCoachingHistory &&
    p.allowCoachingDecision &&
    p.includeCoachingPreferences &&
    p.includeEquipmentPreferences &&
    p.allowEquipmentPreferences &&
    p.allowCoachingPreferences &&
    p.allowProfileChanges &&
    h.includeFollowUp &&
    p.includeFollowUp &&
    p.allowFeedback &&
    range &&
    range.from === injuryStart(h) &&
    range.to === h.to &&
    Object.keys(injuryActions).every((key) => range[key as keyof typeof injuryActions])
    ? 'Full coaching'
    : 'Customized';
}
