import { syncTime } from './page-status';

export const lastSyncFact = (lastSync: string | null) =>
  lastSync ? `Garmin synced ${syncTime(lastSync)}` : null;
