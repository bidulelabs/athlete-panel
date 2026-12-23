import { activityProviderLabel, type HealthRecord } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui';
import { currentHealthProvider, healthProviders } from '../activity-records/public/shared';

export function lastNightFact(records: readonly HealthRecord[], today: string) {
  const sleep = records.filter((record) => record.metric === 'sleepDurationSeconds');
  const watches = healthProviders(sleep);
  // The usual watch first, then the other one: the sentence names it once there are two.
  const usual = currentHealthProvider(sleep);
  const night = sleep
    .filter((record) => record.localDate === today && record.value !== null)
    .sort((a, b) => Number(b.provider === usual) - Number(a.provider === usual))[0];
  if (!night) return null;
  const source = watches.length > 1 ? ` (${activityProviderLabel(night.provider)})` : '';
  return `Last night ${duration(night.value!)}${source}`;
}
