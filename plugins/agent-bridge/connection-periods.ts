import { addCalendarYears, type TrainingEvent } from '@athlete-panel/contracts';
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

export const racesUpToOneYearAhead = (events: readonly TrainingEvent[], today: string) =>
  events
    .filter(
      (event) =>
        event.kind === 'race' && event.date >= today && event.date <= addCalendarYears(today, 1),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
