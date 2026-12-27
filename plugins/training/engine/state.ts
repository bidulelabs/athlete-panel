import { assertObjectivePhases } from './handlers/objective';
import {
  workspaceStateSchema,
  RACE_SCENARIO_LIMIT,
  canLinkSport,
  type Entity,
  type EntityKind,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { effectiveDate } from '../dates';
import { fail } from './errors';
import { assertRaceReviewReferences } from './race-review-references';
export const equal = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);
export const collections = {
  plan: 'plans',
  workout: 'workouts',
  note: 'notes',
  event: 'events',
  period: 'periods',
  racePlan: 'racePlans',
  rehearsal: 'rehearsals',
  raceScenario: 'raceScenarios',
  condition: 'conditions',
  objectiveReport: 'objectiveReports',
  objective: 'objectives',
  benchmark: 'benchmarks',
  raceLink: 'raceLinks',
  raceReview: 'raceReviews',
  injury: 'injuries',
  activity: 'activities',
  health: 'health',
} as const;
export function allEntities(state: WorkspaceState): Array<{ entity: EntityKind; value: Entity }> {
  const entries: Array<{ entity: EntityKind; value: Entity }> = state.profile
    ? [{ entity: 'profile', value: state.profile }]
    : [];
  for (const [entity, collection] of Object.entries(collections)) {
    for (const value of state[collection as keyof typeof state] as Entity[])
      entries.push({ entity: entity as EntityKind, value });
  }
  return entries;
}
function assertRehearsalReferences(state: WorkspaceState): void {
  const seenEventAndWorkoutKeys = new Set<string>();
  for (const rehearsal of state.rehearsals) {
    if (!state.events.some((event) => event.id === rehearsal.eventId && event.kind === 'race'))
      fail('NOT_FOUND', 'A fueling rehearsal needs a race.', { id: rehearsal.id });
    if (!state.workouts.some((workout) => workout.id === rehearsal.workoutId))
      fail('NOT_FOUND', 'A fueling rehearsal needs its session.', { id: rehearsal.id });
    const eventAndWorkoutKey = `${rehearsal.eventId}:${rehearsal.workoutId}`;
    if (seenEventAndWorkoutKeys.has(eventAndWorkoutKey))
      fail('REHEARSAL_EXISTS', 'This session already has a fueling rehearsal for this race.', {
        id: rehearsal.id,
      });
    seenEventAndWorkoutKeys.add(eventAndWorkoutKey);
  }
}
function assertRaceRecordingReferences(state: WorkspaceState, previous?: WorkspaceState): void {
  const linkedRaces = new Set<string>(),
    raceActivities = new Set<string>();
  for (const link of state.raceLinks) {
    if (!state.events.some((e) => e.id === link.eventId && e.kind === 'race'))
      fail('NOT_FOUND', 'A recording needs its race.');
    if (linkedRaces.has(link.eventId) || (link.activityId && raceActivities.has(link.activityId)))
      fail('ALREADY_LINKED', 'Each recording can belong to only one race.');
    linkedRaces.add(link.eventId);
    if (link.activityId) raceActivities.add(link.activityId);
  }
  // Explicit decisions (including unlink) override the review snapshot. Preserve
  // legacy duplicates only while every effective claim remains unchanged.
  const prior = new Map(previous?.raceReviews.map((r) => [r.eventId, r.activity?.id]));
  for (const link of previous?.raceLinks ?? []) prior.delete(link.eventId);
  const reviewClaims = new Map<string, boolean>();
  for (const { eventId, activity } of state.raceReviews) {
    if (!activity || linkedRaces.has(eventId)) continue;
    const unchanged = !previous || prior.get(eventId) === activity.id;
    const existing = reviewClaims.get(activity.id);
    if (raceActivities.has(activity.id) || (existing !== undefined && !(existing && unchanged)))
      fail('ALREADY_LINKED', 'The recording is already linked to another race.');
    reviewClaims.set(activity.id, unchanged);
  }
}
export function assertReferences(state: WorkspaceState, previous?: WorkspaceState): void {
  const ids = new Set<string>();
  for (const { value } of allEntities(state)) {
    if (ids.has(value.id)) fail('INVALID_STATE', 'Entity IDs must be unique.', { id: value.id });
    ids.add(value.id);
  }
  const importedKeys = new Set<string>();
  for (const activity of state.activities) {
    const key = `${activity.provider}:${activity.externalId}`;
    if (importedKeys.has(key)) fail('INVALID_STATE', 'Duplicate provider activity identity.');
    importedKeys.add(key);
  }
  for (const item of [...state.workouts, ...state.notes]) {
    const schedule = item.schedule;
    if (schedule.kind === 'plan' && !state.plans.some((plan) => plan.id === schedule.planId))
      fail('NOT_FOUND', 'Scheduled plan does not exist.');
    // Also checks date arithmetic overflow for plan-relative dates.
    effectiveDate(item, state.plans);
  }
  const periodsByStartDate = [...state.periods].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
  periodsByStartDate.forEach((period, index) => {
    const earlierPeriod = periodsByStartDate[index - 1];
    if (earlierPeriod && period.startDate <= earlierPeriod.endDate)
      fail(
        'PERIOD_OVERLAP',
        `Phases cannot overlap. "${earlierPeriod.name}" runs ${earlierPeriod.startDate} to ${earlierPeriod.endDate} and "${period.name}" runs ${period.startDate} to ${period.endDate}.`,
        { id: period.id },
      );
  });
  assertObjectivePhases(state);
  const reportDays = new Set<string>();
  for (const report of state.objectiveReports) {
    const key = [report.objectiveId, report.objectiveRevision, report.date].join('/');
    if (
      !state.objectives.some((o) => o.id === report.objectiveId && o.phaseId === report.phaseId) ||
      reportDays.has(key)
    )
      fail('INVALID_STATE', 'A later test depends on this objective or already uses this day.');
    reportDays.add(key);
  }
  const raceIdsWithPlan = new Set<string>();
  for (const racePlan of state.racePlans) {
    if (!state.events.some((event) => event.id === racePlan.eventId && event.kind === 'race'))
      fail('NOT_FOUND', 'A race plan needs a race.', { id: racePlan.id });
    if (raceIdsWithPlan.has(racePlan.eventId))
      fail('RACE_PLAN_EXISTS', 'This race already has a plan.', { id: racePlan.id });
    raceIdsWithPlan.add(racePlan.eventId);
  }
  assertRehearsalReferences(state);
  const scenarioCountByRace = new Map<string, number>();
  for (const scenario of state.raceScenarios) {
    if (!raceIdsWithPlan.has(scenario.eventId))
      fail('NOT_FOUND', 'A race scenario needs a race with a plan.', { id: scenario.id });
    const scenarioCount = (scenarioCountByRace.get(scenario.eventId) ?? 0) + 1;
    if (scenarioCount > RACE_SCENARIO_LIMIT)
      fail('RACE_SCENARIO_LIMIT', `A race holds at most ${RACE_SCENARIO_LIMIT} scenarios.`, {
        id: scenario.id,
      });
    scenarioCountByRace.set(scenario.eventId, scenarioCount);
  }
  assertRaceReviewReferences(state);
  assertRaceRecordingReferences(state, previous);
  const linkedActivities = new Set<string>();
  for (const workout of state.workouts) {
    const activityId = workout.completion?.activityId;
    if (!activityId) continue;
    const activity = state.activities.find((candidate) => candidate.id === activityId);
    if (!activity) fail('INVALID_STATE', 'Linked activity does not exist.');
    if (activity.provider !== workout.completion?.source)
      fail('INVALID_STATE', 'Linked activity and completion sources differ.');
    if (linkedActivities.has(activityId))
      fail('ALREADY_LINKED', 'An activity may be linked to only one workout.');
    if (!canLinkSport(workout, activity))
      fail('INVALID_STATE', 'Linked workout and activity sports differ.');
    linkedActivities.add(activityId);
  }
}
export function validateWorkspace(state: unknown, previous?: WorkspaceState): WorkspaceState {
  const parsed = workspaceStateSchema.parse(state);
  assertReferences(parsed, previous);
  return parsed;
}
export function bucket(workout: Workout, state: WorkspaceState): string {
  const date = effectiveDate(workout, state.plans);
  if (date) return `date:${date}`;
  return workout.schedule.kind === 'plan'
    ? `plan:${workout.schedule.planId}:${workout.schedule.day}`
    : `date:${workout.schedule.date}`;
}
export function normalizeOrders(state: WorkspaceState): void {
  const buckets = new Map<string, Workout[]>();
  for (const workout of state.workouts) {
    const key = bucket(workout, state);
    const items = buckets.get(key) ?? [];
    items.push(workout);
    buckets.set(key, items);
  }
  for (const items of buckets.values()) {
    items.sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
    items.forEach((item, index) => {
      item.order = index + 1;
    });
  }
}
export function historyInPlan(state: WorkspaceState, planId: string): boolean {
  return state.workouts.some(
    (workout) =>
      workout.schedule.kind === 'plan' &&
      workout.schedule.planId === planId &&
      workout.completion !== null,
  );
}
