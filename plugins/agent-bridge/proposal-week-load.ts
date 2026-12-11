import type { PlannedLoad, ProposalDetails, WorkspaceState } from '@athlete-panel/contracts';
import type { WeekStartsOn } from '../../packages/ui/src/calendar-dates';
import { addDays, scheduleDate, weeklySummary } from '../training/public/shared';
import { groupChangesByWeek, withPlanScheduleDates } from './proposal-weeks';

function plannedLoadByWeek(state: WorkspaceState, weekStarts: string[]) {
  const weekOfDate = new Map(
    weekStarts.flatMap((weekStart) =>
      Array.from({ length: 7 }, (_, offset) => [addDays(weekStart, offset), weekStart] as const),
    ),
  );
  const workoutsByWeek = new Map<string, WorkspaceState['workouts']>();
  for (const workout of state.workouts) {
    const date = scheduleDate(workout.schedule, state.plans);
    const weekStart = date && weekOfDate.get(date);
    if (!weekStart) continue;
    const sameWeek = workoutsByWeek.get(weekStart) ?? [];
    sameWeek.push(workout);
    workoutsByWeek.set(weekStart, sameWeek);
  }
  return (weekStart: string) =>
    weeklySummary(
      { ...state, workouts: workoutsByWeek.get(weekStart) ?? [], activities: [] },
      weekStart,
    ).planned;
}

export function plannedLoadOfProposal(
  saved: WorkspaceState,
  afterProposal: WorkspaceState,
  changes: ProposalDetails['changes'],
  weekStartsOn: WeekStartsOn,
): PlannedLoad {
  const movedOutWorkouts = changes.flatMap((change) => {
    if (change.entity !== 'workout' || !change.before || !change.after) return [];
    const date = scheduleDate(change.before.schedule, saved.plans);
    return date && date !== scheduleDate(change.after.schedule, afterProposal.plans)
      ? [{ workoutId: change.id, date }]
      : [];
  });
  const weeks = groupChangesByWeek(
    withPlanScheduleDates(changes),
    weekStartsOn,
    movedOutWorkouts.map(({ date }) => date),
  ).flatMap(({ weekStart }) => (weekStart ? [weekStart] : []));
  const nowByWeek = plannedLoadByWeek(saved, weeks);
  const afterProposalByWeek = plannedLoadByWeek(afterProposal, weeks);
  return {
    weeks: weeks.map((weekStart) => ({
      weekStart,
      now: nowByWeek(weekStart),
      afterProposal: afterProposalByWeek(weekStart),
    })),
    movedOutWorkouts,
  };
}
