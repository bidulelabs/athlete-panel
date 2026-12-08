import type { TrainingEvent, WorkspaceState } from '@athlete-panel/contracts';
import { addDays, daysFrom, weekTargets, weeklySummary } from '../training/public/shared';

export function weeksUntilRace(
  data: WorkspaceState,
  today: string,
  currentWeekStart: string,
  raceDate: string,
) {
  if (raceDate < today) return [];
  const weeks = [];
  for (let weekStart = currentWeekStart; weekStart <= raceDate; weekStart = addDays(weekStart, 7)) {
    const { planned } = weeklySummary(data, weekStart);
    weeks.push({
      weekStart,
      phaseName:
        data.periods.find((period) => period.startDate <= weekStart && weekStart <= period.endDate)
          ?.name ?? null,
      weeklyDurationTarget: weekTargets(data.periods, weekStart)?.weeklyDurationSeconds ?? null,
      plannedSessions: planned.sessions,
      plannedDurationSeconds: planned.durationSeconds.value,
    });
  }
  return weeks;
}

export type RaceWeek = ReturnType<typeof weeksUntilRace>[number];

export function racesOnTheWay(
  events: TrainingEvent[],
  race: Pick<TrainingEvent, 'id' | 'date'>,
  today: string,
) {
  return events
    .filter(
      (event) =>
        event.kind === 'race' &&
        event.id !== race.id &&
        today <= event.date &&
        event.date <= race.date,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function racesInWeek(races: TrainingEvent[], weekStart: string) {
  return races.filter((race) => weekStart <= race.date && race.date < addDays(weekStart, 7));
}

export function raceCountdown(today: string, raceDate: string) {
  const days = daysFrom(today, raceDate);
  if (days === 0) return { amount: 'Race day', unit: null };
  if (days < 14) return { amount: String(days), unit: days === 1 ? 'day to go' : 'days to go' };
  return { amount: String(Math.floor(days / 7)), unit: 'weeks to go' };
}

export function phaseSpans(weeks: RaceWeek[]) {
  return weeks.reduce<{ phaseName: string | null; firstWeek: number; weekCount: number }[]>(
    (spans, week, index) => {
      const lastSpan = spans.at(-1);
      if (lastSpan && lastSpan.phaseName === week.phaseName) lastSpan.weekCount += 1;
      else spans.push({ phaseName: week.phaseName, firstWeek: index, weekCount: 1 });
      return spans;
    },
    [],
  );
}
