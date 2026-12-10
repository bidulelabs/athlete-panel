import type { RaceScenario } from '@athlete-panel/contracts';

const MILLISECONDS_PER_DAY = 86400000;

export const WEATHER_SOURCE_NOT_CHECKED = 'Stated by the assistant, not checked by Athlete Panel.';

export function weatherSourceText(
  { name, readAt }: NonNullable<RaceScenario['weatherSource']>,
  raceDate: string,
) {
  const readDate = new Date(readAt).toISOString().slice(0, 10);
  const daysBeforeRace =
    (Date.parse(`${raceDate}T00:00:00Z`) - Date.parse(`${readDate}T00:00:00Z`)) /
    MILLISECONDS_PER_DAY;
  const days = Math.abs(daysBeforeRace);
  const when =
    daysBeforeRace === 0
      ? 'on race day'
      : `${days} ${days === 1 ? 'day' : 'days'} ${daysBeforeRace > 0 ? 'before' : 'after'} the race`;
  return `Weather from ${name}, read ${when}.`;
}
