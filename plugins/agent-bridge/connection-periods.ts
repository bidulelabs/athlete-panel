import {
  addCalendarYears,
  yearBeforeInclusive,
  dateSchema,
  type TrainingEvent,
} from '@athlete-panel/contracts';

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
  const earliest = yearBeforeInclusive(day);
  return { from: range.from > earliest ? range.from : earliest, to: day };
}

// The workspace repository compares four-digit date strings. Keep the grant itself open-ended.
export function planningSelection(scope: { from: string; to: string | null }) {
  return { from: scope.from, to: scope.to ?? '9999-12-31' };
}

export const upcomingRaces = (events: readonly TrainingEvent[], today: string) =>
  events
    .filter((event) => event.kind === 'race' && event.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));

export const eventTitlesById = (events: readonly TrainingEvent[]) =>
  Object.fromEntries(events.map((event) => [event.id, event.title]));
