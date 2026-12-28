import type { TrainingEvent } from '@athlete-panel/contracts';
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
