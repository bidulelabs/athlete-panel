'use client';

import { localDate, type PluginPageProps } from '@athlete-panel/ui';
import { nextRaceFact } from './next-race-fact';

export function NextRaceEntry({ data }: PluginPageProps) {
  return nextRaceFact(data.events, localDate(new Date(), data.profile?.timezone));
}
