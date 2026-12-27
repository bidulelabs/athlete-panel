import type { PlannedLoad, ProposalDetails, WorkspaceState } from '@athlete-panel/contracts';
import type { WeekStartsOn } from '../../packages/ui/src/calendar-dates';
import { addDays, scheduleDate, summarizeRange } from '../training/public/shared';
import { groupChangesByWeek, withPlanScheduleDates } from './proposal-weeks';

const lastSupportedDate = '9999-12-31';
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
export const lastDateOfWeek = (weekStart: string) =>
  addDays(weekStart, Math.min(6, daysBetween(weekStart, lastSupportedDate)));

function plannedLoadByWeek(state: WorkspaceState, weekStarts: string[]) {
  const weeks = weekStarts.map((weekStart) => ({ weekStart, endDate: lastDateOfWeek(weekStart) }));
  const workoutsByWeek = new Map<string, WorkspaceState['workouts']>();
  for (const workout of state.workouts) {
    const date = scheduleDate(workout.schedule, state.plans);
    const week =
      date && weeks.find(({ weekStart, endDate }) => weekStart <= date && date <= endDate);
    if (!week) continue;
    const sameWeek = workoutsByWeek.get(week.weekStart) ?? [];
    sameWeek.push(workout);
    workoutsByWeek.set(week.weekStart, sameWeek);
  }
  return (weekStart: string) =>
    summarizeRange(
      { ...state, workouts: workoutsByWeek.get(weekStart) ?? [], activities: [] },
      { startDate: weekStart, endDate: lastDateOfWeek(weekStart) },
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
