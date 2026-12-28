import {
  canLinkSport,
  isRest,
  scheduleSchema,
  type Activity,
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

/** The same slot can be hit on the source, on either neighbor, or after the last card. */
export function isCurrentSlot(day: Workout[], id: string, target: DropTarget) {
  if (target.anchorId === id) return true;
  const source = day.findIndex((item) => item.id === id);
  if (source < 0) return false;
  if (target.anchorId === null) return source === day.length - 1;
  const neighbor = day[source + (target.edge === 'before' ? 1 : -1)];
  return neighbor?.id === target.anchorId;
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
  if (workout.completion) return [];
  const schedule = scheduleOnDate(workout, snapshot.plans, target.date);
  if (typeof schedule === 'string') return [];
  const sameDay = effectiveDate(workout, snapshot.plans) === target.date;
  const day = scheduledWorkouts(snapshot, target.date);
  if (isCurrentSlot(day, workout.id, target)) return [];
  const siblings = day.filter((item) => item.id !== workout.id);
  let index = siblings.length;
  if (target.anchorId !== null) {
    index = siblings.findIndex((item) => item.id === target.anchorId);
    if (index < 0) throw new Error('The workouts on this day changed during the drag.');
    if (target.edge === 'after') index++;
  }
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

/**
 * Dropping a workout on an activity also moves the workout to the recorded day, so the linked pair
 * keeps one card. Dropping an activity on a workout links only and leaves the planned day in place.
 */
export function linkActivityCommands(
  snapshot: WorkspaceState,
  workout: Workout,
  activity: Activity,
  moveToRecordedDay: boolean,
): CommandInput[] | string {
  if (isRest(workout)) return 'Rest days cannot have recorded completion.';
  if (workout.completion?.activityId) return 'Unlink the current activity before linking another.';
  if (workout.completion?.status === 'skipped')
    return 'Clear skipped completion before linking an actual activity.';
  if (!canLinkSport(workout, activity))
    return 'Link an activity with the same sport group and the prescribed subgroup.';
  const link: CommandInput = {
    action: 'workout.link',
    id: workout.id,
    expectedRevision: workout.revision,
    activityId: activity.id,
  };
  if (
    !moveToRecordedDay ||
    workout.completion ||
    effectiveDate(workout, snapshot.plans) === activity.localDate
  )
    return [link];
  const schedule = scheduleOnDate(workout, snapshot.plans, activity.localDate);
  if (typeof schedule === 'string') return schedule;
  // The move precedes the link: every command checks the revision of the same pickup snapshot.
  return [
    ...workoutMoveCommands(snapshot, workout, {
      date: activity.localDate,
      anchorId: null,
      edge: 'after',
    }),
    link,
  ];
}
