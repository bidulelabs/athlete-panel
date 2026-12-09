import { addCalendarYears, type Period, type TrainingEvent } from '@athlete-panel/contracts';
import { dateLabel } from '@athlete-panel/ui';
import { addDays, daysFrom } from '../training/public/shared';
import { raceCountdown } from './preparation-weeks';

type Race = TrainingEvent & { kind: 'race' };

export const racesInSeasonBlock = (events: readonly TrainingEvent[], today: string) => {
  const races = events
    .filter(
      (event): event is Race =>
        event.kind === 'race' && event.date >= today && event.date <= addCalendarYears(today, 1),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  return races.length >= 2 ? races : [];
};

export function taperAndRecoveryDays(phases: readonly Period[], raceDate: string) {
  const dayBefore = addDays(raceDate, -1);
  const dayAfter = addDays(raceDate, 1);
  const taper = phases.find(
    ({ role, startDate, endDate }) =>
      role === 'taper' && startDate <= dayBefore && (endDate === dayBefore || endDate === raceDate),
  );
  const recovery = phases.find(
    ({ role, startDate, endDate }) =>
      role === 'recovery' &&
      endDate >= dayAfter &&
      (startDate === dayAfter || startDate === raceDate),
  );
  return {
    taperDays: taper ? daysFrom(taper.startDate, dayBefore) + 1 : 0,
    recoveryDays: recovery ? daysFrom(dayAfter, recovery.endDate) + 1 : 0,
  };
}

const daysOf = (count: number, what: string) =>
  `${count} ${count === 1 ? 'day' : 'days'} of ${what}`;

export function taperAndRecoveryLine(phases: readonly Period[], raceDate: string) {
  const { taperDays, recoveryDays } = taperAndRecoveryDays(phases, raceDate);
  if (taperDays === 0 && recoveryDays === 0) return 'No taper or recovery phase yet';
  return [
    taperDays > 0 ? daysOf(taperDays, 'taper') : 'No taper phase',
    recoveryDays > 0 ? `${daysOf(recoveryDays, 'recovery')} after` : 'No recovery phase after',
  ].join(' · ');
}

export function seasonHeadline(races: readonly Race[], today: string) {
  if (races.every((race) => race.priority === undefined))
    return 'Set a priority on a race to see how it fits the season';
  const mainGoals = races.filter((race) => race.priority === 'A');
  const mainGoalText =
    mainGoals.length === 0
      ? 'No main goal set'
      : `Main ${mainGoals.length === 1 ? 'goal' : 'goals'}: ${mainGoals.map((race) => `${race.title} on ${dateLabel(race.date)}`).join(', ')}`;
  const weeks = Math.max(1, Math.ceil(daysFrom(today, races.at(-1)!.date) / 7));
  return `${mainGoalText} · ${races.length} races in the next ${weeks === 1 ? 'week' : `${weeks} weeks`}`;
}

export const daysToRaceText = (today: string, raceDate: string) => {
  const { amount, unit } = raceCountdown(today, raceDate);
  return unit ? `${amount} ${unit}` : amount;
};

export function gapBeforeRace(previousRaceDate: string, raceDate: string) {
  const days = daysFrom(previousRaceDate, raceDate);
  if (days === 0) return 'Same day';
  if (days < 14) return `${days} ${days === 1 ? 'day' : 'days'} later`;
  return `${Math.floor(days / 7)} weeks later`;
}

export function seasonTimeline(races: readonly Race[], phases: readonly Period[], today: string) {
  const lastRaceDate = races.at(-1)!.date;
  const lastDay = addDays(lastRaceDate, taperAndRecoveryDays(phases, lastRaceDate).recoveryDays);
  const dayCount = daysFrom(today, lastDay) + 1;
  const percent = (days: number) => (days / dayCount) * 100;
  return {
    firstDay: today,
    lastDay,
    phaseBands: phases
      .filter(({ startDate, endDate }) => endDate >= today && startDate <= lastDay)
      .map(({ id, name, role, startDate, endDate }) => {
        const firstIndex = Math.max(0, daysFrom(today, startDate));
        const lastIndex = Math.min(dayCount - 1, daysFrom(today, endDate));
        return {
          id,
          name,
          role,
          left: percent(firstIndex),
          width: percent(lastIndex - firstIndex + 1),
        };
      }),
    raceMarks: races.map(({ id, priority, date }) => ({
      id,
      priority,
      left: percent(daysFrom(today, date) + 0.5),
    })),
  };
}
