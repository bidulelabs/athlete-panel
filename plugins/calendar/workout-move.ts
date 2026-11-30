import {
  scheduleSchema,
  type CommandInput,
  type Plan,
  type Schedule,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { daysFrom, effectiveDate } from '../training/public/shared';

export type DropTarget = {
  date: string;
  anchorId: string | null;
  edge: 'before' | 'after';
};

export function scheduledWorkouts(data: WorkspaceState, date: string) {
  return data.workouts
    .filter((workout) => effectiveDate(workout, data.plans) === date)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** Return the original kind of schedule, or the reason this day is unavailable. */
export function scheduleOnDate(workout: Workout, plans: Plan[], date: string): Schedule | string {
  const { schedule } = workout;
  if (schedule.kind === 'independent') return { kind: 'independent', date };
  const start = plans.find((plan) => plan.id === schedule.planId)?.startDate;
  if (!start) return 'This plan needs a start date.';
  const day = daysFrom(start, date) + 1;
  if (day < 1) return `This plan starts on ${start}.`;
  const result = scheduleSchema.safeParse({ ...schedule, day });
  return result.success ? result.data : 'This date exceeds the supported day range for the plan.';
}

/** Use the workspace as it was at pickup, including the revisions of the destination siblings. */
export function workoutMoveCommands(
  snapshot: WorkspaceState,
  workout: Workout,
  target: DropTarget,
): CommandInput[] {
  if (workout.completion || target.anchorId === workout.id) return [];
  const schedule = scheduleOnDate(workout, snapshot.plans, target.date);
  if (typeof schedule === 'string') return [];
  const sameDay = effectiveDate(workout, snapshot.plans) === target.date;
  const day = scheduledWorkouts(snapshot, target.date);
  const siblings = day.filter((item) => item.id !== workout.id);
  let index = siblings.length;
  if (target.anchorId !== null) {
    index = siblings.findIndex((item) => item.id === target.anchorId);
    if (index < 0) throw new Error('The workouts on this day changed during the drag.');
    if (target.edge === 'after') index++;
  }
  if (sameDay && day[index]?.id === workout.id) return [];
  siblings.splice(index, 0, workout);
  const commands: CommandInput[] = [];
  if (!sameDay) {
    commands.push({
      action: 'workout.update',
      id: workout.id,
      expectedRevision: workout.revision,
      values: { schedule },
    });
  }
  commands.push({
    action: 'workout.reorder',
    date: target.date,
    workouts: siblings.map(({ id, revision }) => ({ id, expectedRevision: revision })),
  });
  return commands;
}
