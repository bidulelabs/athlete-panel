import type { ProposalDetails, WorkspaceState } from '@athlete-panel/contracts';
import { weeklySummary, type VolumeSummary } from '../training/public/shared';

export type WeekLoad = { now: VolumeSummary; afterProposal: VolumeSummary };

function applyWorkoutAndPlanChanges(
  data: WorkspaceState,
  changes: ProposalDetails['changes'],
): WorkspaceState {
  const workouts = new Map(data.workouts.map((workout) => [workout.id, workout]));
  const plans = new Map(data.plans.map((plan) => [plan.id, plan]));
  for (const change of changes) {
    if (change.entity === 'workout') {
      if (change.after) workouts.set(change.id, change.after);
      else workouts.delete(change.id);
    }
    if (change.entity === 'plan') {
      if (change.after) plans.set(change.id, change.after);
      else plans.delete(change.id);
    }
  }
  return { ...data, workouts: [...workouts.values()], plans: [...plans.values()] };
}

export function plannedWeekLoad(data: WorkspaceState, changes: ProposalDetails['changes']) {
  const withoutActivities = { ...data, activities: [] };
  const afterProposal = applyWorkoutAndPlanChanges(withoutActivities, changes);
  return (weekStart: string): WeekLoad => ({
    now: weeklySummary(withoutActivities, weekStart).planned,
    afterProposal: weeklySummary(afterProposal, weekStart).planned,
  });
}
