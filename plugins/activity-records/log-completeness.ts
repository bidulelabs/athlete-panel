import { isRest, type Activity, type Workout, type WorkspaceState } from '@athlete-panel/contracts';
import { effectiveDate, summarizeRange } from '../training/public/shared';

export type LogCompleteness = {
  plannedWithNothingRecorded: Workout[];
  unlinkedImports: Activity[];
  manualSessions: Workout[];
  manualMayMatchImport: boolean;
  nothingInPeriod: boolean;
};

export function logCompleteness(
  state: WorkspaceState,
  range: { startDate: string; endDate: string },
  today: string,
): LogCompleteness {
  const summary = summarizeRange(state, range);
  const inPeriod = (date: string | null) =>
    date !== null && date >= range.startDate && date <= range.endDate;
  const plannedInPeriod = state.workouts.filter(
    (workout) => !isRest(workout) && inPeriod(effectiveDate(workout, state.plans)),
  );
  const linkedActivityIds = new Set(
    state.workouts.map((workout) => workout.completion?.activityId),
  );
  const importsInPeriod = state.activities.filter((activity) => inPeriod(activity.localDate));
  const manualWorkoutIds = new Set(
    summary.recordedSessions.filter((session) => session.kind === 'workout').map(({ id }) => id),
  );
  const manualSessions = state.workouts.filter((workout) => manualWorkoutIds.has(workout.id));
  return {
    plannedWithNothingRecorded: plannedInPeriod
      .filter((workout) => !workout.completion && effectiveDate(workout, state.plans)! < today)
      .sort((a, b) => effectiveDate(a, state.plans)!.localeCompare(effectiveDate(b, state.plans)!)),
    unlinkedImports: importsInPeriod.filter((activity) => !linkedActivityIds.has(activity.id)),
    manualSessions,
    manualMayMatchImport: summary.possibleDuplicateWorkoutIds.length > 0,
    nothingInPeriod:
      plannedInPeriod.length === 0 && importsInPeriod.length === 0 && manualSessions.length === 0,
  };
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function logSentence(log: LogCompleteness) {
  const missingCount = log.plannedWithNothingRecorded.length;
  const unlinkedCount = log.unlinkedImports.length;
  if (log.nothingInPeriod) return { whole: 'Nothing planned or recorded in this period.' };
  if (!missingCount && !unlinkedCount) return { whole: 'Everything planned is logged.' };
  return {
    missing: missingCount
      ? `${missingCount} planned ${plural(missingCount, 'session has', 'sessions have')} nothing recorded`
      : undefined,
    unlinked: unlinkedCount
      ? `${unlinkedCount} imported ${plural(unlinkedCount, 'session is', 'sessions are')} not linked`
      : undefined,
  };
}
