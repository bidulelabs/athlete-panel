import { comparisonSensorSchema, type ActivityComparisonGrant } from './activity-comparison';
import {
  yearBeforeInclusive,
  type GrantScope,
  type HistoryScope,
  type PlanningScope,
} from './domain';

import type { AgentRole } from './agent-roles';

// Resolve the approved role to the compatible v2 access representation.
// Only the server chooses these flags. Approval payloads cannot override them.
export function recommendedPermissions(
  profile: AgentRole,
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
    heartRateReadings: full && !publicDemo,
    gpsCoordinates: full && !publicDemo,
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
    logs: full,
    sportCorrections: full && !publicDemo,
    loads: full,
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
  profile: AgentRole;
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
  workoutDates?: PlanningScope['workoutDates'];
  today: string;
  injuries?: Range;
  manageFiles?: boolean;
  sharedFiles?: NonNullable<PlanningScope['workoutFiles']>['shared'];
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
  races,
}: AccessOptions): Extract<GrantScope, { version: 2 }> {
  const sensors = comparisonSensorSchema.options.filter(
    (k) => ({ power: r.comparePower, heartRate: r.compareHeartRate, cadence: r.compareCadence })[k],
  );
  const activityComparisons: ActivityComparisonGrant | undefined =
    categories.includes('activities') && r.activityComparisons
      ? {
          ...(r.heartRateReadings &&
            r.compareHeartRate &&
            (recordings === 'all' || recordings.some((v) => v.sensors.includes('heartRate'))) && {
              heartRateReadings: true as const,
            }),
          ...(r.gpsCoordinates && { gpsCoordinates: true as const }),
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
  const scope: Extract<GrantScope, { version: 2 }> = {
    version: 2,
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
  if (r.raceProposalStatus && canShareRaceProposalStatus(scope.history, scope.planning))
    scope.raceProposalStatus = true;
  return scope;
}

export function canShareRaceProposalStatus(h: HistoryScope | null, p: PlanningScope | null) {
  const race = h?.raceHistory;
  return Boolean(
    h?.raceMatching?.propose ||
    race?.raceFeedback?.propose ||
    race?.raceResults?.propose ||
    race?.managePastRaces ||
    p?.raceIds?.length,
  );
}
