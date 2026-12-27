import {
  includesAgentDate,
  type HistoryScope,
  type PlanningScope,
  type WorkspaceState,
} from '@athlete-panel/contracts';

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
    const c = workouts.get(log.workoutId)?.completion;
    if (!c || c.status === 'skipped') return [];
    const planned = includesAgentDate(planning, c.performedDate);
    const historical = history && includesAgentDate(history, c.performedDate);
    if (!planned && !historical) return [];
    const feedback = planned
      ? planning.includeFollowUp
      : historical && history.categories.includes('training') && history.includeFollowUp;
    const notes = planned
      ? planning.includeNotes
      : historical && history.categories.includes('training') && history.includeNotes;
    return [
      {
        ...log,
        conditions: '',
        lesson: notes ? log.lesson : '',
        stomach: feedback ? log.stomach : null,
      },
    ];
  });
}
