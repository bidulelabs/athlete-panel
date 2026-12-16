import {
  profileSchema,
  type CorosProfileSuggestion,
  type HealthRecord,
  type Profile,
} from '@athlete-panel/contracts';
import { transaction } from '../../packages/host/src/db';
import { loadProfile, loadWorkspace, persistChanges } from '../../instance/services';
import { addDays, sql, today, type Sql } from './service';

/** COROS heart-rate zones, as upper bounds in % of threshold heart rate (zones 1 to 4). */
const THRESHOLD_ZONE_BOUNDS = [0.9, 0.95, 1.02, 1.06];
const RESTING_DAYS = 7;

const corosValues = (records: HealthRecord[], metric: HealthRecord['metric'], from: string) =>
  records
    .filter(
      (record) =>
        record.provider === 'coros' &&
        record.metric === metric &&
        record.localDate >= from &&
        record.value !== null,
    )
    .sort((left, right) => left.localDate.localeCompare(right.localDate))
    .map((record) => record.value!);

/** Zone upper bounds from threshold heart rate, the way the COROS app sets them. */
export function thresholdZones(thresholdBpm: number) {
  return THRESHOLD_ZONE_BOUNDS.map((ratio) => Math.round(thresholdBpm * ratio));
}

/** Average resting heart rate of the last week and the latest threshold heart rate. */
export function corosHeartRate(records: HealthRecord[], end: string) {
  const resting = corosValues(records, 'restingHeartRateBpm', addDays(end, -(RESTING_DAYS - 1)));
  const threshold = corosValues(records, 'thresholdHeartRateBpm', addDays(end, -90)).at(-1);
  return {
    restingHeartRateBpm: resting.length
      ? Math.round(resting.reduce((total, value) => total + value, 0) / resting.length)
      : null,
    thresholdHeartRateBpm: threshold === undefined ? null : Math.round(threshold),
  };
}

async function suggestion(tx: Sql): Promise<CorosProfileSuggestion> {
  const [state, end] = [await loadWorkspace(tx), await today(tx)];
  const { restingHeartRateBpm, thresholdHeartRateBpm } = corosHeartRate(state.health, end);
  return {
    thresholdHeartRateBpm,
    coros: {
      restingHeartRateBpm,
      runningZones: thresholdHeartRateBpm ? thresholdZones(thresholdHeartRateBpm) : [],
    },
    profile: {
      restingHeartRateBpm: state.profile?.restingHeartRateBpm ?? null,
      runningZones: state.profile?.heartRateZones.running ?? [],
    },
  };
}

export const profileSuggestion = () => suggestion(sql());

/** Copies what COROS knows into the profile; values COROS lacks stay as they are. */
export async function applyProfile() {
  return transaction(async (tx) => {
    const current = await suggestion(tx);
    const before = await loadProfile(tx);
    const values: Partial<Profile> = {};
    if (current.coros.restingHeartRateBpm !== null)
      values.restingHeartRateBpm = current.coros.restingHeartRateBpm;
    if (current.coros.runningZones.length)
      values.heartRateZones = {
        cycling: before?.heartRateZones.cycling ?? [],
        running: current.coros.runningZones,
      };
    if (!Object.keys(values).length) return current;
    const after = profileSchema.parse({
      ...(before ?? { id: 'owner' }),
      ...values,
      revision: (before?.revision ?? 0) + 1,
    });
    await persistChanges([{ entity: 'profile', id: 'owner', before, after }], tx);
    return suggestion(tx);
  });
}
