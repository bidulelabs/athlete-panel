import type { TrainingEvent } from '@athlete-panel/contracts';
import { dateLabel } from '@athlete-panel/ui';
import { daysToRaceText } from './race-season';

export function nextRace(events: readonly TrainingEvent[], today: string) {
  return events
    .filter((event) => event.kind === 'race' && event.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0];
}

export const nextRaceSentence = (race: Pick<TrainingEvent, 'title' | 'date'>, today: string) =>
  `${race.title}, ${dateLabel(race.date, { day: 'numeric', month: 'long' })}: ${daysToRaceText(today, race.date)}.`;
