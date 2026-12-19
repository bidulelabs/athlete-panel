'use client';

import { localDate, type PluginPageProps } from '@athlete-panel/ui';
import { lastNightFact } from './last-night-fact';

export function LastNightEntry({ data }: PluginPageProps) {
  return lastNightFact(data.health, localDate(new Date(), data.profile?.timezone));
}
