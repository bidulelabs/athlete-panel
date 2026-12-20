import type { Plan, Workout, Period } from '@athlete-panel/contracts';
import { addDays } from './dates';
import { daysFrom } from './phase-targets';
import { planWeeks, plannedDuration } from './plan-workouts';
import { nextPlanStart } from './plan-phases';

export function planWeekNumber(start: string, date: string) {
  return Math.floor(daysFrom(start, date) / 7) + 1;
}

// A plan week is relative to day one. Performed time belongs to the day it was
// logged, even when the session was originally prescribed for another week.
export function planVolume(plan: Plan, plans: Plan[], phases: Period[], workouts: Workout[]) {
  const weeks = planWeeks(workouts);
  const written = new Map(weeks.map(({ week, days }) => [week, new Map(days)]));
  const recorded = new Map<number, { seconds: number | null; missing: number }>();
  const start = plan.startDate;
  let length = weeks.at(-1)?.week ?? 1;
  if (start) {
    const next = nextPlanStart(plan, plans);
    for (const phase of phases) {
      const end = next && next <= phase.endDate ? addDays(next, -1) : phase.endDate;
      length = Math.max(length, planWeekNumber(start, end));
    }
    for (const { completion, kind } of workouts) {
      if (!completion || kind === 'rest' || completion.status === 'skipped') continue;
      const number = planWeekNumber(start, completion.performedDate);
      if (number < 1) continue;
      const total = recorded.get(number) ?? { seconds: null, missing: 0 };
      if (completion.durationSeconds === null) total.missing++;
      else total.seconds = (total.seconds ?? 0) + completion.durationSeconds;
      recorded.set(number, total);
      length = Math.max(number, length);
    }
  }
  // Day 3660 is the last schedulable plan day.
  length = Math.min(Math.ceil(3660 / 7), length);
  return Array.from({ length }, (_, index) => {
    const week = index + 1;
    const date = start ? addDays(start, index * 7) : null;
    const days = Array.from({ length: Math.min(7, 3660 - index * 7) }, (_, offset) => {
      const day = index * 7 + offset + 1;
      return {
        day,
        date: date ? addDays(date, offset) : null,
        workouts: written.get(week)?.get(day) ?? [],
      };
    });
    const sessions = days.flatMap((day) => day.workouts);
    return {
      week,
      date,
      days,
      sessions,
      phase: date
        ? phases.find((phase) => phase.startDate <= date && date <= phase.endDate)
        : undefined,
      planned: plannedDuration(sessions),
      recorded: recorded.get(week),
      completed: sessions.filter((w) => w.kind !== 'rest' && w.completion?.status === 'completed')
        .length,
    };
  });
}
export type PlanWeek = ReturnType<typeof planVolume>[number];
