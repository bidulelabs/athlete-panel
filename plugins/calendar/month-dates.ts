import {
  earliestAnchorDate,
  latestAnchorDate,
  type WeekStartsOn,
} from '@athlete-panel/ui/calendar-dates';

const first = new Date(earliestAnchorDate + 'T12:00:00Z');
const last = new Date(latestAnchorDate + 'T12:00:00Z');

function bounded(value: Date) {
  if (value < first) return earliestAnchorDate;
  if (value > last) return latestAnchorDate;
  return value.toISOString().slice(0, 10);
}

export function moveDays(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return bounded(value);
}

/** Preserve the day where possible, including when moving from a leap day. */
export function moveMonth(date: string, year: number, month: number) {
  const value = new Date(date + 'T12:00:00Z');
  const preferredDay = value.getUTCDate();
  value.setUTCFullYear(year, month + 1, 0);
  value.setUTCDate(Math.min(preferredDay, value.getUTCDate()));
  return bounded(value);
}

export function monthWeeks(date: string, weekStartsOn: WeekStartsOn) {
  const value = new Date(date.slice(0, 7) + '-01T12:00:00Z');
  const month = value.getUTCMonth();
  value.setUTCDate(1 - ((value.getUTCDay() - weekStartsOn + 7) % 7));
  const weeks = [];
  do {
    const week = [];
    for (let index = 0; index < 7; index++) {
      const year = value.getUTCFullYear();
      week.push({
        date: year >= 1 && year <= 9999 ? value.toISOString().slice(0, 10) : null,
        day: value.getUTCDate(),
        outside: value.getUTCMonth() !== month,
        disabled: value < first || value > last,
      });
      value.setUTCDate(value.getUTCDate() + 1);
    }
    weeks.push(week);
  } while (value.getUTCMonth() === month);
  return weeks;
}
