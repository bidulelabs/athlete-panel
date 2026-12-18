import type { Period, Plan, TrainingEvent } from '@athlete-panel/contracts';
import { addDays } from './dates';
import { daysFrom } from './phase-targets';
import { planPhases } from './plan-phases';

export type TimelineRace = Pick<TrainingEvent, 'id' | 'title' | 'date' | 'priority'>;

export const activePlan = (plans: readonly Plan[], today: string) =>
  plans
    .filter((plan) => plan.startDate !== null && plan.startDate <= today)
    .sort((a, b) => b.startDate!.localeCompare(a.startDate!))[0];

export function activePlanPhases(
  plans: readonly Plan[],
  periods: readonly Period[],
  today: string,
) {
  const plan = activePlan(plans, today);
  return plan ? planPhases(plan, plans, periods) : [];
}

export function timelineFirstDay(activePhases: readonly Period[], today: string) {
  const firstPhaseDay = activePhases[0]?.startDate;
  return firstPhaseDay !== undefined && firstPhaseDay < today ? firstPhaseDay : today;
}

export function planTimelineLastDay(
  activePhases: readonly Period[],
  today: string,
  races: readonly Pick<TimelineRace, 'date'>[],
) {
  const lastPhaseDay = activePhases.at(-1)?.endDate;
  if (lastPhaseDay === undefined) return today;
  const dayAfterLastPhase = addDays(lastPhaseDay, 1);
  const lastDay = races.some((race) => race.date === dayAfterLastPhase)
    ? dayAfterLastPhase
    : lastPhaseDay;
  return lastDay > today ? lastDay : today;
}

export function seasonTimeline({
  races,
  phases,
  firstDay,
  lastDay,
  today,
  weekStart,
}: {
  races: readonly TimelineRace[];
  phases: readonly Period[];
  firstDay: string;
  lastDay: string;
  today: string;
  weekStart: string;
}) {
  const dayCount = daysFrom(firstDay, lastDay) + 1;
  const percent = (days: number) => (days / dayCount) * 100;
  const span = (startDate: string, endDate: string) => {
    const firstIndex = Math.max(0, daysFrom(firstDay, startDate));
    const lastIndex = Math.min(dayCount - 1, daysFrom(firstDay, endDate));
    return { left: percent(firstIndex), width: percent(lastIndex - firstIndex + 1) };
  };
  return {
    firstDay,
    lastDay,
    phaseBands: phases
      .filter(({ startDate, endDate }) => endDate >= firstDay && startDate <= lastDay)
      .map(({ id, name, role, startDate, endDate }) => ({
        id,
        name,
        role,
        startDate,
        endDate,
        ...span(startDate, endDate),
      })),
    raceMarks: races
      .filter(({ date }) => date >= firstDay && date <= lastDay)
      .map(({ id, title, priority, date }) => ({
        id,
        title,
        priority,
        date,
        left: percent(daysFrom(firstDay, date) + 0.5),
      })),
    currentWeek: {
      weekStart,
      todayLeft: percent(daysFrom(firstDay, today) + 0.5),
      ...span(weekStart, addDays(weekStart, 6)),
    },
  };
}
