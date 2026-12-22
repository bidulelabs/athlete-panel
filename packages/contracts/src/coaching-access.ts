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
export function recommendedPermissions(
  profile: AssistantProfile,
  publicDemo = false,
  raceAnalysis = true,
) {
  const planning = profile !== 'Analyse';
  const full = profile === 'Full coaching';
  const matchRaces = full && !publicDemo && raceAnalysis;
  return {
    allPastRaces: matchRaces,
    raceLinks: matchRaces,
    recordedRoutes: matchRaces,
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
    logs: planning,
    loads: planning,
    historyNotes: full,
    planningNotes: full,
    workoutFiles: full && !publicDemo,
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
  pastRaceIds?: string[];
  planning: Pick<PlanningScope, 'from' | 'to'>;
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
  pastRaceIds = [],
  planning,
  today,
  injuries,
  sharedFiles,
  manageFiles,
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
  const start = history && injuryStart(history);
  const raceMatching: HistoryScope['raceMatching'] =
    categories.includes('activities') && (r.allPastRaces || pastRaceIds.length)
      ? {
          raceIds: r.allPastRaces ? 'all' : pastRaceIds,
          propose: r.raceLinks,
          importRoutes: r.raceLinks && r.recordedRoutes,
        }
      : undefined;
  const range =
    injuries ??
    (history && start && start <= today
      ? { from: start, to: history.to > today ? today : history.to }
      : null);
  return {
    version: 2,
    history: history
      ? {
          ...history,
          ...(raceMatching ? { raceMatching } : {}),
          weekStartsOn,
          categories,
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
            allowWorkoutLogs: r.logs,
            allowStrengthLogs: r.logs || r.loads,
            ...(r.workoutFiles
              ? {
                  workoutFiles: {
                    shared: sharedFiles ?? [],
                    ...(manageFiles && sharedFiles?.length ? { manage: true as const } : {}),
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
export function effectiveProfile(scope: GrantScope, publicDemo = false, raceAnalysis = true) {
  const h = historicalScope(scope),
    p = planningScope(scope);
  if (p?.logOnly) return 'Workout logging';
  if (h?.raceHistory) return 'Customized';
  if (!h || !h.includePerformedExercises || h.categories.length !== 4) return 'Customized';
  if (!p) return h.raceMatching || h.includeFollowUp || h.includeNotes ? 'Customized' : 'Analyse';
  if (!p.allowEventCreation || !p.allowPhaseChanges || !p.allowWorkoutLogs || !p.allowStrengthLogs)
    return 'Customized';
  if (
    !h.raceMatching &&
    !h.includeNotes &&
    !p.includeNotes &&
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
  const fullMatching =
    publicDemo || !raceAnalysis
      ? !matching
      : matching?.raceIds === 'all' && matching.propose && matching.importRoutes;
  return fullMatching &&
    h.includeNotes &&
    p.includeNotes &&
    (publicDemo ? !p.workoutFiles : p.workoutFiles?.shared.length === 0) &&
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
