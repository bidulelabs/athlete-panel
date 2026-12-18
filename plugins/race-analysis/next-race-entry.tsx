'use client';

import { localDate, type PluginPageProps } from '@athlete-panel/ui';
import { nextRace, nextRaceSentence } from './next-race';

export function NextRaceEntry({ data }: PluginPageProps) {
  const today = localDate(new Date(), data.profile?.timezone);
  const race = nextRace(data.events, today);
  return race ? <p>{nextRaceSentence(race, today)}</p> : null;
}
