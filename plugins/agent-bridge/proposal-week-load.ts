import type { ProposalDetails, ProposalReview, WorkspaceState } from '@athlete-panel/contracts';
import { scheduleDate, weeklySummary, type VolumeSummary } from '../training/public/shared';

export type WeekLoad = { now: VolumeSummary; afterProposal: VolumeSummary };
export type PlannedWeekLoad = {
  loadOf: (weekStart: string) => WeekLoad;
  datesLeftBy: (changes: ProposalDetails['changes']) => string[];
};

function applyWorkoutAndPlanChanges(
  data: WorkspaceState,
  changes: ProposalDetails['changes'] | ProposalReview['contextChanges'],
): WorkspaceState {
  const workouts = new Map(data.workouts.map((workout) => [workout.id, workout]));
  const plans = new Map(data.plans.map((plan) => [plan.id, plan]));
  for (const change of changes) {
    if (change.entity === 'workout') {
      if (change.after) workouts.set(change.id, change.after as WorkspaceState['workouts'][number]);
      else workouts.delete(change.id);
    }
    if (change.entity === 'plan') {
      if (change.after) plans.set(change.id, change.after);
      else plans.delete(change.id);
    }
  }
  return { ...data, workouts: [...workouts.values()], plans: [...plans.values()] };
}

export function plannedWeekLoad(
  data: WorkspaceState,
  changes: ProposalDetails['changes'],
  savedSinceAgentRead: ProposalReview['contextChanges'],
): PlannedWeekLoad {
  const saved = applyWorkoutAndPlanChanges({ ...data, activities: [] }, savedSinceAgentRead);
  const afterProposal = applyWorkoutAndPlanChanges(saved, changes);
  const savedWorkouts = new Map(saved.workouts.map((workout) => [workout.id, workout]));
  return {
    loadOf: (weekStart) => ({
      now: weeklySummary(saved, weekStart).planned,
      afterProposal: weeklySummary(afterProposal, weekStart).planned,
    }),
    datesLeftBy: (reviewed) => {
      const dates = new Set<string>();
      for (const change of reviewed) {
        if (change.entity !== 'workout' || !change.after) continue;
        const savedWorkout = savedWorkouts.get(change.id);
        if (!savedWorkout) continue;
        const dateNow = scheduleDate(savedWorkout.schedule, saved.plans);
        if (dateNow && dateNow !== scheduleDate(change.after.schedule, afterProposal.plans))
          dates.add(dateNow);
      }
      return [...dates].sort();
    },
  };
}
