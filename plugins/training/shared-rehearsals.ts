import {
  includesAgentDate,
  type HistoryScope,
  type PlanningScope,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { workoutInWindow } from './dates';

/** Sharing the serving log does not necessarily share the surrounding workout.
 * The planning and fueling readers must apply the same field permissions. */
export function rehearsalFields(
  planning: PlanningScope,
  history: HistoryScope | null | undefined,
  day: string,
) {
  const historical = history && includesAgentDate(history, day);
  if (planning.workoutDates) {
    if (!historical || !history.categories.includes('training')) return null;
    return {
      training: true,
      feedback: planning.includeFollowUp && history.includeFollowUp,
      notes: planning.includeNotes && history.includeNotes,
    };
  }
  const planned = includesAgentDate(planning, day);
  if (!planned && !historical) return null;
  const source = planned ? planning : history?.categories.includes('training') ? history : null;
  return { training: !!source, feedback: source?.includeFollowUp, notes: source?.includeNotes };
}

// A race selection covers the serving log. The surrounding workout, feedback,
// observation and notes are separate grants. Never export free-text weather as
// an observation. Resolve it through the scoped effort service instead.
export function sharedRehearsals(
  state: WorkspaceState,
  planning: PlanningScope,
  history?: HistoryScope | null,
) {
  if (!planning.includeRehearsals || planning.logOnly) return [];
  const races = new Set(
    state.events
      .filter(
        (e) =>
          e.kind === 'race' &&
          planning.raceIds?.includes(e.id) &&
          includesAgentDate(planning, e.date),
      )
      .map((e) => e.id),
  );
  const workouts = new Map(state.workouts.map((w) => [w.id, w]));
  return state.rehearsals.flatMap((log) => {
    if (!races.has(log.eventId)) return [];
    const workout = workouts.get(log.workoutId);
    const c = workout?.completion;
    if (!c || c.status === 'skipped') return [];
    const fields = rehearsalFields(planning, history, c.performedDate);
    if (
      !fields ||
      (planning.workoutDates && !workoutInWindow(workout, state.plans, planning.workoutDates))
    )
      return [];
    return [
      {
        ...log,
        conditions: '',
        lesson: fields.notes ? log.lesson : '',
        stomach: fields.feedback ? log.stomach : null,
      },
    ];
  });
}
