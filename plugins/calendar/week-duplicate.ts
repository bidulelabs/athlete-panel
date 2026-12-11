import type { CommandInput, WorkspaceState } from '@athlete-panel/contracts';
import { isCalendarAnchor, startOfWeek, type WeekStartsOn } from '@athlete-panel/ui/calendar-dates';
import { addDays, daysFrom, effectiveDate } from '../training/public/shared';
import { scheduleOnDate } from './workout-move';

export type WeekDuplicate = {
  commands: CommandInput[];
  notPlaced: { id: string; title: string; date: string; reason: string }[];
};

export function weekContaining(date: string, weekStartsOn: WeekStartsOn) {
  if (!isCalendarAnchor(date)) return null;
  const start = startOfWeek(date, weekStartsOn);
  return { start, end: addDays(start, 6) };
}

export function weekDuplicateCommands(
  data: Pick<WorkspaceState, 'workouts' | 'plans'>,
  sourceStart: string,
  targetStart: string,
): WeekDuplicate {
  const sourceEnd = addDays(sourceStart, 6);
  const shiftDays = daysFrom(sourceStart, targetStart);
  const duplicate: WeekDuplicate = { commands: [], notPlaced: [] };
  const sourceWorkouts = data.workouts
    .map((workout) => ({ workout, date: effectiveDate(workout, data.plans) }))
    .filter(
      (entry): entry is { workout: typeof entry.workout; date: string } =>
        entry.date !== null && entry.date >= sourceStart && entry.date <= sourceEnd,
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.workout.order - b.workout.order ||
        a.workout.id.localeCompare(b.workout.id),
    );
  for (const { workout, date } of sourceWorkouts) {
    const schedule = scheduleOnDate(workout, data.plans, addDays(date, shiftDays));
    if (typeof schedule === 'string')
      duplicate.notPlaced.push({ id: workout.id, title: workout.title, date, reason: schedule });
    else
      duplicate.commands.push({
        action: 'workout.duplicate',
        id: workout.id,
        expectedRevision: workout.revision,
        values: { schedule, title: workout.title },
      });
  }
  return duplicate;
}
