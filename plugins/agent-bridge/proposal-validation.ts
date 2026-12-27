import {
  includesAgentDate,
  defaultCoachingPreferences,
  canLinkSport,
  strengthExerciseId,
  type Activity,
  type AgentCommand,
  type Command,
  type StoredAgentCommand,
  type EntityChange,
  type WorkspaceState,
  type WorkoutStep,
  type Period,
  type RacePlan,
  type HistoryScope,
  type PlanningScope,
  type PlanningWindow,
  type RaceLesson,
  type Profile,
  type RaceCourseBaseline,
  type TrainingEvent,
} from '../../packages/contracts/src';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { isDeployedPluginEnabled } from '../../packages/host/src/plugins';
import { effectiveDate, sharedRehearsals, workoutInWindow } from '../training/public/shared';
import { assertRaceScenarioChange, assertRaceScenarioDrafts } from './race-scenario-drafts';
type Scope = PlanningScope;

// Skipping also removes any previously saved report.
export const editsWorkoutFeedback = (commands: readonly (Command | AgentCommand)[]) =>
  commands.some(
    (c) =>
      c.action === 'workout.complete' &&
      (c.values.feedback !== undefined || c.values.status === 'skipped'),
  );

export const hasExerciseInstructions = (
  exercises: WorkspaceState['workouts'][number]['exercises'],
) => exercises?.some((exercise) => Boolean(exercise.instructions)) ?? false;
export const hasStepNotes = (steps: WorkoutStep[]) =>
  steps.some((step) =>
    step.kind === 'repeat' ? step.steps.some((child) => Boolean(child.notes)) : Boolean(step.notes),
  );
export const withoutStepNotes = (steps: WorkoutStep[]): WorkoutStep[] =>
  steps.map((step) =>
    step.kind === 'repeat'
      ? { ...step, steps: step.steps.map((child) => ({ ...child, notes: '' })) }
      : { ...step, notes: '' },
  );
export const withoutNutrition = ({ nutrition: _nutrition, ...profile }: Profile): Profile =>
  profile;
export function planningActivity({
  importedSport: _importedSport,
  ...activity
}: Activity): Activity {
  if (activity.provider !== 'apple-health') return activity;
  const { appleHealth: _ownerMetadata, ...facts } = activity;
  return { ...facts, externalId: activity.id };
}
// Use local IDs in the required identifier fields. Device, route and provider
// metadata are not needed to compare a workout with a normalized recording.
export function planningRecords(
  { activities, health }: Pick<WorkspaceState, 'activities' | 'health'>,
  dated: boolean,
) {
  if (!dated) return { activities: activities.map(planningActivity), health };
  return {
    activities: activities.map(
      ({
        importedSport: _imported,
        appleHealth: _owner,
        provenance: _source,
        garminActivityType: _classification,
        garminRouteAvailable: _route,
        igpsport: _device,
        ...facts
      }) => ({ ...facts, externalId: facts.id }),
    ),
    health: health.map(({ provenance: _source, ...facts }) => ({ ...facts, externalId: facts.id })),
  };
}
export type RacePlanWithoutEffortAndWeather = Omit<
  RacePlan,
  'effortPercent' | 'weatherPercent' | 'weatherNote'
>;
export const withoutEffortAndWeather = ({
  effortPercent: _effortPercent,
  weatherPercent: _weatherPercent,
  weatherNote: _weatherNote,
  ...racePlan
}: RacePlan): RacePlanWithoutEffortAndWeather => racePlan;
export const withoutEmptyGear = <Plan extends { gear: unknown[] }>(racePlan: Plan) => {
  if (racePlan.gear.length > 0) return racePlan;
  const { gear: _gear, ...planWithoutGear } = racePlan;
  return planWithoutGear;
};
const RACE_LESSON_RACE_LIMIT = 10;
function raceLessonsOf(state: WorkspaceState, grantedRaceIds: readonly string[]): RaceLesson[] {
  return [...state.raceReviews]
    .filter((review) => !grantedRaceIds.includes(review.eventId) && review.lessons.length > 0)
    .sort((first, second) => second.raceDate.localeCompare(first.raceDate))
    .slice(0, RACE_LESSON_RACE_LIMIT)
    .flatMap((review) => {
      const raceTitle = state.events.find((event) => event.id === review.eventId)!.title;
      return review.lessons.map((lesson) => ({
        id: lesson.id,
        eventId: review.eventId,
        raceTitle,
        raceDate: review.raceDate,
        kind: lesson.kind,
        text: lesson.text,
      }));
    });
}
function sharedProfile(profile: Profile, scope: Scope): Profile {
  const { coachingPreferences, equipmentPreferences, ...shared } = scope.raceIds
    ? profile
    : withoutNutrition(profile);
  return {
    ...shared,
    ...(scope.includeEquipmentPreferences && equipmentPreferences ? { equipmentPreferences } : {}),
    ...(scope.includeCoachingPreferences
      ? { coachingPreferences: coachingPreferences ?? defaultCoachingPreferences }
      : {}),
  };
}
export function sharedWorkoutSources(
  state: WorkspaceState,
  scope: Scope,
  history?: HistoryScope | null,
) {
  const within = (date: string | null) => includesAgentDate(scope, date);
  const workoutWithin = (date: string | null) =>
    includesAgentDate(scope.workoutDates ?? scope, date);
  const sharedDay = (category: 'activities' | 'health' | 'training', date: string) =>
    scope.workoutDates
      ? workoutWithin(date) &&
        history?.categories.includes(category) &&
        includesAgentDate(history, date)
      : within(date);
  const activities = state.activities.filter((a) => sharedDay('activities', a.localDate));
  const recordings = new Map(activities.map((a) => [a.id, a]));
  const workouts = state.workouts.filter((w) => {
    const c = w.completion;
    if (!scope.workoutDates)
      return within(effectiveDate(w, state.plans)) || (c && within(c.performedDate));
    // Linked dependencies loaded for validation can be outside the requested
    // window. A whole workout needs the actual recording on the recorded day.
    return (
      workoutInWindow(w, state.plans, scope.workoutDates) &&
      (!c ||
        c.status === 'skipped' ||
        (sharedDay('training', c.performedDate) &&
          (!c.activityId || recordings.get(c.activityId)?.localDate === c.performedDate)))
    );
  });
  return {
    workouts,
    activities,
    health: state.health.filter((h) => sharedDay('health', h.localDate)),
  };
}
export function boundedContext(state: WorkspaceState, scope: Scope, history?: HistoryScope | null) {
  const within = (date: string | null) => includesAgentDate(scope, date);
  const workoutWithin = (date: string | null) =>
    includesAgentDate(scope.workoutDates ?? scope, date);
  const { workouts, activities, health } = sharedWorkoutSources(state, scope, history);
  const planIds = new Set(
    workouts.flatMap((w) => (w.schedule.kind === 'plan' ? [w.schedule.planId] : [])),
  );
  const notes = scope.includeNotes
    ? state.notes.filter((n) => within(effectiveDate(n, state.plans)))
    : [];
  for (const note of notes) if (note.schedule.kind === 'plan') planIds.add(note.schedule.planId);
  return {
    profile: state.profile ? sharedProfile(state.profile, scope) : null,
    plans: state.plans
      .filter((p) => planIds.has(p.id) || within(p.startDate))
      .map((p) => (scope.includeNotes ? p : { ...p, description: '' })),
    workouts: workouts.map((w) => {
      let completion = w.completion;
      const performedInScope = completion !== null && workoutWithin(completion.performedDate);
      const canLog =
        (scope.allowWorkoutLogs === true || scope.allowStrengthLogs === true) &&
        performedInScope &&
        completion?.status !== 'skipped';
      const canIdentifyExercises =
        canLog || (scope.allowWorkoutLogs === true && (!completion || performedInScope));
      const shareFeedback =
        scope.includeFollowUp &&
        performedInScope &&
        (!scope.workoutDates || history?.includeFollowUp);
      if (completion && !shareFeedback) {
        const { feedback: _feedback, ...visible } = completion;
        completion = scope.workoutDates ? { ...visible, rpe: null } : visible;
      }
      if (completion?.feedback) {
        const feedback = { ...completion.feedback };
        if (!scope.includeNotes) delete feedback.limiterNote;
        if (scope.workoutDates && !history?.categories.includes('context'))
          delete feedback.injuryId;
        const { feedback: _original, ...visible } = completion;
        completion = Object.keys(feedback).length ? { ...visible, feedback } : visible;
      }
      const shareStrength =
        !!history?.includePerformedExercises &&
        history.categories.includes('training') &&
        !!completion &&
        includesAgentDate(history, completion.performedDate);
      if (completion?.strengthLoads && !(canLog && shareStrength)) {
        const { strengthLoads: _loads, ...visible } = completion;
        completion = visible;
      }
      if (completion?.strengthSets && !(scope.allowWorkoutLogs && canLog && shareStrength)) {
        const { strengthSets: _sets, ...visible } = completion;
        completion = visible;
      }
      if (completion && !scope.includeNotes)
        completion = {
          ...completion,
          reason: '',
          ...(completion.notes !== undefined ? { notes: '' } : {}),
        };
      const { trainingLocationId, ...visibleWorkout } = w;
      return {
        ...visibleWorkout,
        ...(scope.includeEquipmentPreferences || trainingLocationId === 'bodyweight'
          ? { trainingLocationId }
          : {}),
        completion,
        ...(!scope.includeNotes ? { notes: '', steps: withoutStepNotes(w.steps) } : {}),
        ...(w.exercises
          ? {
              exercises: w.exercises.map((exercise, index) => {
                const row = { ...exercise };
                if (canIdentifyExercises) row.id = strengthExerciseId(exercise, index);
                else if (w.completion) delete row.id;
                if (!scope.includeNotes && row.instructions !== undefined) row.instructions = '';
                return row;
              }),
            }
          : {}),
      };
    }),
    notes,
    events: state.events
      .filter((e) => within(e.date))
      .map(
        ({
          raceEdition: _edition,
          pastRace: _pastRace,
          resultDesignation: _resultDesignation,
          ...e
        }) => (scope.includeNotes ? e : { ...e, notes: '' }),
      ),
    periods: state.periods.filter(
      (p) => (scope.to === null || p.startDate <= scope.to) && p.endDate >= scope.from,
    ),
    ...(scope.raceIds
      ? {
          racePlans: state.racePlans
            .filter((racePlan) => scope.raceIds!.includes(racePlan.eventId))
            .map((racePlan) =>
              withoutEmptyGear(
                scope.allowRaceScenarios ? racePlan : withoutEffortAndWeather(racePlan),
              ),
            ),
        }
      : {}),
    ...(scope.raceIds && scope.allowRaceScenarios
      ? {
          raceScenarios: state.raceScenarios.filter((scenario) =>
            scope.raceIds!.includes(scenario.eventId),
          ),
        }
      : {}),
    ...(scope.raceIds && scope.includeRehearsals && isDeployedPluginEnabled('race-analysis')
      ? {
          rehearsals: sharedRehearsals(
            scope.workoutDates ? { ...state, workouts } : state,
            scope,
            history,
          ),
        }
      : {}),
    ...(scope.raceIds && scope.includeRaceLessons
      ? { raceLessons: raceLessonsOf(state, scope.raceIds) }
      : {}),
    injuries: state.injuries
      .filter((i) =>
        [scope, scope.injuryManagement].some(
          (r) => r && (r.to === null || i.startDate <= r.to) && (!i.endDate || i.endDate >= r.from),
        ),
      )
      .map(({ progress, progressEntryOrder: _entryOrder, ...i }) => {
        const range = scope.injuryManagement;
        const visible = scope.includeFollowUp
          ? progress?.flatMap((point, index) => {
              const inRange =
                within(point.date) ||
                !!(range && point.date >= range.from && point.date <= range.to);
              if (
                !inRange &&
                (i.endDate ||
                  index !== progress.length - 1 ||
                  (scope.to !== null && point.date > scope.to))
              )
                return [];
              const { notes: _notes, ...shared } = point;
              return [scope.includeNotes && inRange ? point : shared];
            })
          : undefined;
        return {
          ...i,
          notes: scope.includeNotes ? i.notes : '',
          ...(visible?.length ? { progress: visible } : {}),
        };
      }),
    ...planningRecords({ activities, health }, !!scope.workoutDates),
  };
}
export type BoundedContext = ReturnType<typeof boundedContext> & {
  workoutWindow?: PlanningWindow;
  accessDigest?: string;
  coachingHistoryDigest?: string;
  raceCourseBaselines?: RaceCourseBaseline[];
};
function assertSeparateNutrition(commands: readonly (Command | AgentCommand)[]) {
  if (commands.some((c) => c.action === 'nutrition.update')) {
    assert(
      commands.every((c) => c.action === 'nutrition.update'),
      'forbidden',
      'Propose nutrition settings separately from training or race plans.',
      403,
    );
  }
}
export function assertKnownProducts(commands: Command[], state: WorkspaceState) {
  assertSeparateNutrition(commands);
  const savedProductIds = new Set(
    (state.profile?.nutrition?.products ?? []).map((product) => product.id),
  );
  for (const command of commands) {
    if (command.action !== 'racePlan.create' && command.action !== 'racePlan.update') continue;
    const saved =
      command.action === 'racePlan.update'
        ? state.racePlans.find((racePlan) => racePlan.id === command.id)
        : undefined;
    const keptProductIds = new Set([
      ...(saved?.stations ?? []).flatMap((station) =>
        station.dropBag.map((item) => item.productId),
      ),
      ...(saved?.nutrition.schedule ?? []).map((row) => row.productId),
    ]);
    const known = (productId: string) =>
      savedProductIds.has(productId) || keptProductIds.has(productId);
    const { stations, nutrition } = command.values;
    for (const station of stations ?? [])
      assert(
        station.dropBag.every((item) => known(item.productId)),
        'unknown_product',
        `The drop bag of aid station "${station.name}" names a product that is not in the nutrition profile. Use a product id the context lists, or request separate approval for nutrition.update first.`,
        400,
      );
    (nutrition?.schedule ?? []).forEach((row, index) =>
      assert(
        known(row.productId),
        'unknown_product',
        `Food schedule row ${index + 1} names a product that is not in the nutrition profile. Use a product id the context lists, or request separate approval for nutrition.update first.`,
        400,
      ),
    );
  }
}
/** Compare a new workout with the sessions and recordings that will exist if the whole proposal is applied. */
function checkUnplannedMatches(
  workout: WorkspaceState['workouts'][number],
  log: Extract<Command, { action: 'workout.complete' }>,
  after: WorkspaceState,
) {
  const day = log.values.performedDate;
  const matches = new Set<string>();
  for (const session of after.workouts) {
    // A recorded session still counts as a possible duplicate if its plan has no start.
    const date = session.completion?.performedDate ?? effectiveDate(session, after.plans);
    if (
      session.id !== workout.id &&
      date === day &&
      (canLinkSport(workout, session) || canLinkSport(session, workout))
    )
      matches.add(session.id);
  }
  for (const activity of after.activities) {
    // A generic recording may be the reported subtype. Keep the provider's resolution checks.
    const prescription = activity.sportSubgroup ? workout : { sport: workout.sport };
    if (activity.localDate === day && canLinkSport(prescription, activity))
      matches.add(activity.id);
  }
  const reviewed = new Set(log.distinctFrom);
  assert(
    matches.size === reviewed.size && [...matches].every((id) => reviewed.has(id)),
    'workout_match',
    'A session or recording could match this workout. Read the context and ask the athlete which session they mean. For a separate workout, identify the confirmed matches in distinctFrom.',
    409,
  );
}

export function assertEditableNotes(
  commands: readonly (Command | StoredAgentCommand)[],
  before: WorkspaceState,
  scope: Scope,
) {
  if (!scope.includeNotes)
    for (const command of commands) {
      assert(
        !(
          'values' in command &&
          'notes' in command.values &&
          (command.action.endsWith('.update') || command.values.notes !== '')
        ),
        'forbidden',
        'This grant does not allow reading or editing notes.',
        403,
      );
      if (command.action === 'plan.update')
        assert(
          !('description' in command.values),
          'forbidden',
          'Editing plan notes requires notes access.',
          403,
        );
      if (command.action === 'plan.create')
        assert(
          !command.values.description,
          'forbidden',
          'Creating plan notes requires notes access.',
          403,
        );
      if (
        (command.action === 'workout.create' || command.action === 'workout.update') &&
        command.values.exercises
      ) {
        const source =
          command.action === 'workout.update'
            ? before.workouts.find((w) => w.id === command.id)
            : undefined;
        assert(
          !hasExerciseInstructions(command.values.exercises) &&
            !hasExerciseInstructions(source?.exercises),
          'forbidden',
          'Editing exercises with private instructions requires notes access.',
          403,
        );
      }
      if (
        (command.action === 'workout.create' || command.action === 'workout.update') &&
        command.values.steps
      ) {
        const source =
          command.action === 'workout.update'
            ? before.workouts.find((w) => w.id === command.id)
            : undefined;
        assert(
          !hasStepNotes(command.values.steps) && (!source || !hasStepNotes(source.steps)),
          'forbidden',
          'Editing intervals with private notes requires notes access.',
          403,
        );
      }
    }
}

export function assertReadableSources(
  commands: readonly (Command | AgentCommand)[],
  state: WorkspaceState,
  scope: Scope,
  athleteReported?: boolean,
  history?: HistoryScope | null,
) {
  const corrections = commands.filter(
    (c) =>
      c.action === 'workout.logStrengthLoads' ||
      (c.action === 'workout.complete' && (c.exerciseSets || c.values.status === 'skipped')),
  );
  if (athleteReported)
    assert(
      corrections.length === commands.length,
      'invalid_strength_target',
      'Submit reported sets and weights separately from programming.',
      400,
    );
  const context = boundedContext(state, scope, history);
  assertRaceScenarioDrafts(commands, state, scope);
  const created = new Set<string>();
  const createdInjuries = new Set<string>();
  const performed = new Map<string, string>();
  const within = (date: string | null | undefined) =>
    includesAgentDate(scope.workoutDates ?? scope, date);
  for (const command of commands) {
    if (
      (command.action === 'workout.create' || command.action === 'workout.update') &&
      !scope.includeEquipmentPreferences &&
      command.values.trainingLocationId !== undefined &&
      command.values.trainingLocationId !== 'bodyweight'
    )
      assert(false, 'forbidden', 'Training locations are private.', 403);
    if (scope.logOnly)
      assert(
        command.action === scope.logOnly || command.action === 'workout.logStrengthLoads',
        'forbidden',
        'This is a workout logging connection.',
        403,
      );
    if (
      command.action === 'injury.create' ||
      command.action === 'injury.addProgress' ||
      command.action === 'injury.updateProgress' ||
      command.action === 'injury.resolve' ||
      command.action === 'injury.delete'
    ) {
      const range = scope.injuryManagement;
      assert(range && scope.includeFollowUp, 'forbidden', 'Injury management is disabled.', 403);
      const checkDate = (date: string) =>
        assert(
          date >= range.from && date <= range.to,
          'out_of_scope',
          'Injury date outside the approved period.',
          403,
        );
      if (command.action === 'injury.create') {
        assert(
          range.create && !command.values.endDate,
          'forbidden',
          'Creating an open injury requires permission.',
          403,
        );
        assert(
          scope.includeNotes || !command.values.notes,
          'forbidden',
          'Private notes are excluded.',
          403,
        );
        checkDate(command.values.startDate);
        if (command.values.id) createdInjuries.add(command.values.id);
        continue;
      }
      const source = state.injuries.find((i) => i.id === command.id);
      assert(
        (source && context.injuries.some((i) => i.id === command.id)) ||
          createdInjuries.has(command.id),
        'out_of_scope',
        'Injury outside the approved period.',
        403,
      );
      if (command.action === 'injury.delete') {
        assert(
          range.delete && source,
          'forbidden',
          'Injury deletion requires permission and a saved injury.',
          403,
        );
        checkDate(source.startDate);
        if (source.endDate) checkDate(source.endDate);
        for (const point of source.progress ?? []) checkDate(point.date);
      } else {
        assert(
          scope.includeNotes || command.values.notes === undefined,
          'forbidden',
          'Private notes are excluded.',
          403,
        );
        if (command.action === 'injury.updateProgress') {
          const point = source?.progress?.find((p) => p.id === command.progressId);
          assert(range.correct && point, 'forbidden', 'This update cannot be edited.', 403);
          checkDate(point.date);
          checkDate(command.values.date ?? point.date);
        } else {
          assert(
            command.action === 'injury.resolve' ? range.resolve : range.progress,
            'forbidden',
            'This injury operation is disabled.',
            403,
          );
          checkDate(command.values.date);
        }
      }
      continue;
    }
    if (command.action === 'workout.create' && command.values.id) created.add(command.values.id);
    if (command.action === 'workout.reorder') {
      assert(
        command.workouts.every((w) => context.workouts.some((c) => c.id === w.id)),
        'out_of_scope',
        'Reordering references a workout outside the grant.',
        403,
      );
      continue;
    }
    if (command.action === 'racePlan.create')
      assert(
        scope.raceIds?.includes(command.values.eventId) === true,
        'forbidden',
        'This grant does not allow race plan changes for this race. Approve a new connection with this race selected.',
        403,
      );
    if (command.action === 'equipmentPreferences.update')
      assert(
        scope.allowEquipmentPreferences && scope.includeEquipmentPreferences,
        'forbidden',
        'Equipment updates require permission.',
        403,
      );
    if (command.action === 'coachingPreferences.update')
      assert(
        scope.allowCoachingPreferences && scope.includeCoachingPreferences,
        'forbidden',
        'Coaching preference updates require permission.',
        403,
      );
    if (command.action === 'nutrition.update') assertNutritionChange(scope);
    if (command.action === 'profile.set') assertProfileChange(scope);
    if (!('id' in command)) continue;
    if (command.action === 'workout.correctSport') {
      assert(
        !isPublicDemo() &&
          scope.allowWorkoutSportCorrections === true &&
          history &&
          history.categories.includes('training'),
        'forbidden',
        'This connection cannot correct recorded workout sports.',
        403,
      );
      const workout = context.workouts.find((w) => w.id === command.id);
      const completion = workout?.completion;
      assert(
        workout &&
          completion &&
          within(effectiveDate(workout, state.plans)) &&
          within(completion.performedDate) &&
          includesAgentDate(history, completion.performedDate),
        'out_of_scope',
        'The workout and its result must both be shared within the approved dates.',
        403,
      );
      if (completion.activityId) {
        const recording = context.activities.find((a) => a.id === completion.activityId);
        assert(
          recording &&
            history.categories.includes('activities') &&
            within(recording.localDate) &&
            includesAgentDate(history, recording.localDate),
          'out_of_scope',
          'A linked workout requires shared access to its recording.',
          403,
        );
      }
      assert(
        !commands.some(
          (c) =>
            'id' in c &&
            c.id === command.id &&
            (c.action === 'workout.complete' || c.action === 'workout.logStrengthLoads'),
        ),
        'forbidden',
        'Keep recorded results intact when correcting a workout sport.',
        403,
      );
      continue;
    }
    if (command.action === 'workout.logStrengthLoads' || command.action === 'workout.complete') {
      const weightsOnly = command.action === 'workout.logStrengthLoads';
      assert(
        scope.allowWorkoutLogs === true || (weightsOnly && scope.allowStrengthLogs === true),
        'forbidden',
        'This connection does not have permission for the requested workout log.',
        403,
      );
      const workout = context.workouts.find((item) => item.id === command.id);
      const newWorkout = created.has(command.id);
      const oldDate = performed.get(command.id) ?? workout?.completion?.performedDate;
      const date = weightsOnly ? oldDate : command.values.performedDate;
      assert(
        (workout || newWorkout) && within(date) && (!oldDate || within(oldDate)),
        'out_of_scope',
        'The workout must have been performed within the proposal dates.',
        403,
      );
      const saved = state.workouts.find((w) => w.id === command.id)?.completion;
      const correcting = weightsOnly
        ? command.loads.some(
            (l) =>
              saved?.strengthLoads?.[l.exerciseId] || saved?.strengthSets?.[l.exerciseId]?.details,
          )
        : (command.values.status === 'skipped' && (saved?.strengthSets || saved?.strengthLoads)) ||
          command.exerciseSets?.some(
            (s) =>
              saved?.strengthSets?.[s.exerciseId] ||
              (s.sets?.details && saved?.strengthLoads?.[s.exerciseId]),
          );
      if (workout)
        assert(
          workout.revision === command.expectedRevision,
          'STALE_REVISION',
          'The workout changed. Read the log again.',
          409,
        );
      if (correcting) {
        assert(
          scope.allowStrengthLogs,
          'forbidden',
          'Enable strength logging to correct recorded sets or weights.',
          403,
        );
        assert(
          athleteReported,
          'report_required',
          'Confirm the corrected facts with the athlete and set athleteReported.',
          400,
        );
      }
      if (command.action === 'workout.complete') {
        const feedback = command.values.feedback;
        const savedFeedback = state.workouts.find((w) => w.id === command.id)?.completion?.feedback;
        if (scope.workoutDates && command.distinctFrom)
          assert(
            command.distinctFrom.every(
              (id) =>
                created.has(id) ||
                context.workouts.some((w) => w.id === id) ||
                context.activities.some((a) => a.id === id),
            ),
            'out_of_scope',
            'Only identify matches in the shared workout read.',
            403,
          );
        if (feedback !== undefined || (savedFeedback && command.values.status === 'skipped')) {
          assert(
            scope.includeFollowUp &&
              scope.allowFeedback &&
              (!scope.workoutDates || history?.includeFollowUp),
            'forbidden',
            'Workout feedback is disabled.',
            403,
          );
          assert(
            scope.includeNotes ||
              (feedback?.limiterNote === undefined &&
                !(
                  (feedback === null || command.values.status === 'skipped') &&
                  savedFeedback?.limiterNote
                )),
            'forbidden',
            'Changing a private explanation requires notes access.',
            403,
          );
          assert(
            !feedback?.injuryId ||
              context.injuries.some((i) => i.id === feedback.injuryId) ||
              createdInjuries.has(feedback.injuryId),
            'out_of_scope',
            'Choose a shared injury.',
            403,
          );
        }
        assert(
          scope.includeNotes || command.values.notes === undefined,
          'forbidden',
          'Editing private completion notes requires notes access.',
          403,
        );
        const storedReason = state.workouts.find((item) => item.id === command.id)?.completion
          ?.reason;
        assert(
          scope.includeNotes || !storedReason || command.values.reason === undefined,
          'forbidden',
          'Replacing a saved completion reason requires notes access.',
          403,
        );
        performed.set(command.id, command.values.performedDate);
      }
      continue;
    }
    const kind = command.action.split('.')[0],
      items =
        kind === 'plan'
          ? context.plans
          : kind === 'workout'
            ? context.workouts
            : kind === 'note'
              ? context.notes
              : kind === 'period'
                ? context.periods
                : kind === 'racePlan'
                  ? (context.racePlans ?? [])
                  : kind === 'event'
                    ? context.events
                    : [];
    assert(
      items.some((i) => i.id === command.id),
      'out_of_scope',
      'The command references a source outside the granted context.',
      403,
    );
    if (command.action === 'workout.duplicate') {
      const source = state.workouts.find((w) => w.id === command.id)!;
      assert(
        scope.includeNotes ||
          (!source.notes &&
            !hasStepNotes(source.steps) &&
            !hasExerciseInstructions(source.exercises)),
        'forbidden',
        'Duplicating this workout requires access to its notes.',
        403,
      );
    }
    if (command.action === 'plan.duplicate') {
      const workouts = state.workouts.filter(
        (w) => w.schedule.kind === 'plan' && w.schedule.planId === command.id,
      );
      const notes = state.notes.filter(
        (w) => w.schedule.kind === 'plan' && w.schedule.planId === command.id,
      );
      assert(
        workouts.every((w) => context.workouts.some((c) => c.id === w.id)) &&
          notes.every((w) => context.notes.some((c) => c.id === w.id)),
        'out_of_scope',
        'Duplicating this plan requires access to every source record.',
        403,
      );
      assert(
        scope.includeNotes ||
          (!state.plans.find((p) => p.id === command.id)?.description &&
            workouts.every(
              (w) => !w.notes && !hasStepNotes(w.steps) && !hasExerciseInstructions(w.exercises),
            )),
        'forbidden',
        'Duplicating this plan requires access to its notes.',
        403,
      );
    }
  }
}
function assertEventChange(change: EntityChange, after: WorkspaceState, scope: Scope) {
  assert(
    scope.allowEventCreation === true,
    'forbidden',
    'This grant does not allow creating or changing races or goals. Approve a new connection with event creation enabled.',
    403,
  );
  const event = change.after as TrainingEvent;
  const previous = change.before as TrainingEvent | null;
  for (const state of [previous, event])
    assert(
      state === null || state.kind === 'race' || state.kind === 'goal',
      'forbidden',
      'Agents may only create or change races and dated goals.',
      403,
    );
  assert(
    includesAgentDate(scope, event.date),
    'out_of_scope',
    'Event dates must stay within the proposal dates.',
    403,
  );
  assert(
    scope.includeNotes || event.notes === (previous?.notes ?? ''),
    'forbidden',
    'Creating or changing event notes requires notes access.',
    403,
  );
  const title = (value: string) =>
    value.trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC');
  const dateAndTitle = (value: TrainingEvent) => `${value.date} ${title(value.title)}`;
  assert(
    (previous !== null && dateAndTitle(previous) === dateAndTitle(event)) ||
      !after.events.some(
        (other) => other.id !== event.id && dateAndTitle(other) === dateAndTitle(event),
      ),
    'duplicate_event',
    'An event with this title and date already exists. Use the existing event and submit a replacement proposal.',
    409,
  );
}

function assertPeriodChange(change: EntityChange, scope: Scope) {
  assert(
    scope.allowPhaseChanges === true,
    'forbidden',
    'This grant does not allow phase changes. Approve a new connection with phase changes enabled.',
    403,
  );
  for (const period of [change.before, change.after] as (Period | null)[])
    assert(
      !period ||
        (includesAgentDate(scope, period.startDate) && includesAgentDate(scope, period.endDate)),
      'out_of_scope',
      'Phases must stay within the proposal dates.',
      403,
    );
}

function assertProfileChange(scope: Scope) {
  assert(
    scope.allowProfileChanges === true,
    'forbidden',
    'This grant does not allow changing goals or heart rate settings. Approve a new connection with Full coaching.',
    403,
  );
}

function assertNutritionChange(scope: Scope) {
  assert(
    scope.allowNutritionChanges === true,
    'forbidden',
    'This grant does not allow nutrition changes. Approve a new connection with nutrition changes enabled.',
    403,
  );
}

function assertRacePlanChange(change: EntityChange, after: WorkspaceState, scope: Scope) {
  const racePlan = change.after as RacePlan;
  const race = after.events.find((event) => event.id === racePlan.eventId)!;
  assert(
    includesAgentDate(scope, race.date),
    'out_of_scope',
    'The race must be within the proposal dates.',
    403,
  );
}

function onlyChangesPlanText(change: EntityChange, commands: readonly (Command | AgentCommand)[]) {
  const planCommands = commands.filter(
    (command) => command.action.startsWith('plan.') && 'id' in command && command.id === change.id,
  );
  return (
    change.before !== null &&
    change.after !== null &&
    planCommands.length > 0 &&
    planCommands.every(
      (command) => command.action === 'plan.update' && !('startDate' in command.values),
    )
  );
}

export function assertBounded(
  changes: EntityChange[],
  before: WorkspaceState,
  after: WorkspaceState,
  scope: Scope,
  commands: readonly (Command | AgentCommand)[],
) {
  assertSeparateNutrition(commands);
  for (const change of changes) {
    if (change.entity === 'injury') {
      const range = scope.injuryManagement;
      assert(range, 'forbidden', 'No injury management permission.', 403);
      if (change.after && 'endDate' in change.after) {
        const previous = change.before && 'endDate' in change.before ? change.before.endDate : null;
        const next = change.after.endDate;
        if (previous && !next)
          assert(
            range.correct && previous >= range.from && previous <= range.to,
            'forbidden',
            'Reopening an injury requires correction permission for the original resolution date.',
            403,
          );
        if (next && previous !== next)
          assert(
            range.resolve && next >= range.from && next <= range.to,
            'forbidden',
            'Closing an injury requires permission for the resolution date.',
            403,
          );
      }
      continue;
    }
    if (change.entity === 'event') {
      assertEventChange(change, after, scope);
      continue;
    }
    if (change.entity === 'period') {
      assertPeriodChange(change, scope);
      continue;
    }
    if (change.entity === 'racePlan') {
      assertRacePlanChange(change, after, scope);
      continue;
    }
    if (change.entity === 'raceScenario') {
      assertRaceScenarioChange(change, after, scope);
      continue;
    }
    if (change.entity === 'profile') {
      const setsProfileFields = commands.some((c) => c.action === 'profile.set');
      if (
        (!setsProfileFields &&
          !commands.some(
            (c) =>
              c.action === 'coachingPreferences.update' ||
              c.action === 'equipmentPreferences.update',
          )) ||
        commands.some((c) => c.action === 'nutrition.update')
      )
        assertNutritionChange(scope);
      if (commands.some((c) => c.action === 'equipmentPreferences.update'))
        assert(
          scope.allowEquipmentPreferences && scope.includeEquipmentPreferences,
          'forbidden',
          'Equipment updates require permission.',
          403,
        );
      if (commands.some((c) => c.action === 'coachingPreferences.update'))
        assert(
          scope.allowCoachingPreferences,
          'forbidden',
          'Coaching preference updates require permission.',
          403,
        );
      continue;
    }
    assert(
      change.entity !== 'rehearsal',
      'forbidden',
      'This change would delete fueling rehearsals. Only the owner can delete them.',
      403,
    );
    assert(
      ['plan', 'workout', 'note'].includes(change.entity),
      'forbidden',
      'This record type is outside the training proposal permissions.',
      403,
    );
    if (change.entity === 'note')
      assert(scope.includeNotes, 'forbidden', 'This grant does not include notes.', 403);
    if (change.entity === 'plan' && onlyChangesPlanText(change, commands)) continue;
    for (const [value, state] of [
      [change.before, before],
      [change.after, after],
    ] as const) {
      if (!value) continue;
      if (change.entity === 'plan') {
        const plan = value as WorkspaceState['plans'][number];
        assert(
          includesAgentDate(scope, plan.startDate),
          'out_of_scope',
          'Plan dates must stay within the grant bounds.',
          403,
        );
        // A plan update can affect every child, including records omitted by the context.
        for (const item of [...state.workouts, ...state.notes].filter(
          (w) => w.schedule.kind === 'plan' && w.schedule.planId === value.id,
        )) {
          assert(
            'completion' in item && scope.workoutDates
              ? workoutInWindow(item, state.plans, scope.workoutDates)
              : includesAgentDate(scope, effectiveDate(item, state.plans)),
            'out_of_scope',
            'This plan includes records outside the grant bounds.',
            403,
          );
        }
      } else {
        // The engine supplies performed days for workout logs and scheduled days for plan edits.
        const date =
          value === change.before ? change.beforeEffectiveDate : change.afterEffectiveDate;
        assert(
          (change.entity !== 'workout' ||
            !scope.workoutDates ||
            ('completion' in value && workoutInWindow(value, state.plans, scope.workoutDates))) &&
            includesAgentDate(
              change.entity === 'workout' ? (scope.workoutDates ?? scope) : scope,
              date,
            ),
          'out_of_scope',
          'All affected records must remain within the grant dates.',
          403,
        );
      }
    }
  }
  const logs = new Map(
    commands.filter((command) => command.action === 'workout.complete').map((log) => [log.id, log]),
  );
  for (const change of changes) {
    const log = logs.get(change.id);
    if (
      log &&
      change.entity === 'workout' &&
      !change.before &&
      change.after &&
      'completion' in change.after
    )
      checkUnplannedMatches(change.after, log, after);
  }
}
