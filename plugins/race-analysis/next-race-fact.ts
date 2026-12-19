import type { TrainingEvent } from '@athlete-panel/contracts';
import { daysToRaceText } from './race-season';

export function nextRaceFact(events: readonly TrainingEvent[], today: string) {
  const next = events
    .filter((event) => event.kind === 'race' && event.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  return next ? `${next.title}: ${daysToRaceText(today, next.date)}` : null;
}
