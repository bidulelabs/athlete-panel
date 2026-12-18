'use client';

import { useWorkspace } from '@athlete-panel/ui';
import { lastSyncFact } from './last-sync-fact';

export function LastSyncEntry() {
  return lastSyncFact(useWorkspace().envelope.garmin.lastSync);
}
