import { addCalendarYears, dateSchema, type TrainingEvent } from '@athlete-panel/contracts';
import { addDays } from '@athlete-panel/ui/calendar-dates';

/** Invert the forward anniversary limit: on leap day, a clamped start may need March 1. */
export function historyAnniversaryStart(today: string, years: 1 | 5): string {
  const start = addCalendarYears(today, -years);
  return addCalendarYears(start, years) < today ? `${start.slice(0, 4)}-03-01` : start;
}

export function historyPresetRange(today: string, preset: '4weeks' | '1' | '5') {
  const from =
    preset === '4weeks'
      ? addDays(today, -27)
      : historyAnniversaryStart(today, preset === '1' ? 1 : 5);
  return { from, to: today };
}

export function planningPresetRange(today: string, preset: 'short' | '12weeks' | 'year') {
  const to =
    preset === 'year' ? addCalendarYears(today, 1) : addDays(today, preset === 'short' ? 13 : 83);
  return { from: today, to };
}

/** Include the requested day while preserving as much of the chosen period as fits. */
export function includePerformedDate(range: { from: string; to: string }, day: string) {
  if (
    !dateSchema.safeParse(range.from).success ||
    !dateSchema.safeParse(range.to).success ||
    range.from > range.to
  )
    return { from: day, to: day };
  if (range.from <= day && day <= range.to) return range;
  if (day < range.from) {
    const latest = addCalendarYears(day, 1);
    return { from: day, to: range.to < latest ? range.to : latest };
  }
  const earliest = historyAnniversaryStart(day, 1);
  return { from: range.from > earliest ? range.from : earliest, to: day };
}

export const isUpToOneYearAhead = (date: string, today: string) =>
  date >= today && date <= addCalendarYears(today, 1);

export const racesUpToOneYearAhead = (events: readonly TrainingEvent[], today: string) =>
  events
    .filter((event) => event.kind === 'race' && isUpToOneYearAhead(event.date, today))
    .sort((a, b) => a.date.localeCompare(b.date));

export const eventTitlesById = (events: readonly TrainingEvent[]) =>
  Object.fromEntries(events.map((event) => [event.id, event.title]));
