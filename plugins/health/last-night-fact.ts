import type { HealthRecord } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui';

export function lastNightFact(records: readonly HealthRecord[], today: string) {
  const seconds = records.find(
    (record) => record.metric === 'sleepDurationSeconds' && record.localDate === today,
  )?.value;
  return seconds == null ? null : `Last night ${duration(seconds)}`;
}
