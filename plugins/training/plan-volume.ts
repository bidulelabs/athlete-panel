import type { Plan, Workout, Period, WorkspaceState } from '@athlete-panel/contracts';
import { addDays } from './dates';
import { daysFrom } from './phase-targets';
import { planWeeks, plannedDuration } from './plan-workouts';
import { nextPlanStart, planPhases } from './plan-phases';
import { activePlan } from './season-timeline-positions';

export function planWeekNumber(start: string, date: string) {
  return Math.floor(daysFrom(start, date) / 7) + 1;
}

function recordedSession({ kind, completion }: Workout) {
  return kind !== 'rest' && completion?.status !== 'skipped' ? completion : null;
}

// Keep complete weeks through the last phase, written session or performance.
// Only phases stop at the next plan. A plan's own sessions can extend beyond it.
function planDayCount(
  plan: Plan,
  next: string | undefined,
  phases: readonly Period[],
  workouts: readonly Workout[],
) {
  const start = plan.startDate;
  let lastDay = 1;
  if (start) {
    for (const phase of phases) {
      const end = next && next <= phase.endDate ? addDays(next, -1) : phase.endDate;
      lastDay = Math.max(lastDay, daysFrom(start, end) + 1);
    }
  }
  for (const workout of workouts) {
    const { schedule } = workout;
    if (schedule.kind !== 'plan' || schedule.planId !== plan.id) continue;
    lastDay = Math.max(lastDay, schedule.day);
    const date = recordedSession(workout)?.performedDate;
    if (start && date) lastDay = Math.max(lastDay, daysFrom(start, date) + 1);
  }
  return Math.min(3660, Math.ceil(lastDay / 7) * 7);
}

export function planWeekForDate(
  { plans, periods, workouts }: Pick<WorkspaceState, 'plans' | 'periods' | 'workouts'>,
  date: string,
) {
  const plan = activePlan(plans, date);
  if (!plan?.startDate) return null;
  const phases = planPhases(plan, plans, periods);
  const days = planDayCount(plan, nextPlanStart(plan, plans), phases, workouts);
  const offset = daysFrom(plan.startDate, date);
  return offset < days ? { plan, week: planWeekNumber(plan.startDate, date) } : null;
}

// A plan week is relative to day one. Performed time belongs to the day it was
// logged, even when the session was originally prescribed for another week.
export function planVolume(plan: Plan, plans: Plan[], phases: Period[], workouts: Workout[]) {
  const weeks = planWeeks(workouts);
  const written = new Map(weeks.map(({ week, days }) => [week, new Map(days)]));
  const recorded = new Map<number, { seconds: number | null; missing: number }>();
  const start = plan.startDate;
  const next = nextPlanStart(plan, plans);
  const dayCount = planDayCount(plan, next, phases, workouts);
  if (start) {
    for (const workout of workouts) {
      const completion = recordedSession(workout);
      if (!completion) continue;
      const number = planWeekNumber(start, completion.performedDate);
      if (number < 1) continue;
      const total = recorded.get(number) ?? { seconds: null, missing: 0 };
      if (completion.durationSeconds === null) total.missing++;
      else total.seconds = (total.seconds ?? 0) + completion.durationSeconds;
      recorded.set(number, total);
    }
  }
  const length = Math.ceil(dayCount / 7);
  return Array.from({ length }, (_, index) => {
    const week = index + 1;
    const date = start ? addDays(start, index * 7) : null;
    const days = Array.from({ length: Math.min(7, dayCount - index * 7) }, (_, offset) => {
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
      phase:
        date && (!next || date < next)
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
