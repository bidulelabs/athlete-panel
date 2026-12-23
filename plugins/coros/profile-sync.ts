import type { Command, CorosProfileSuggestion, HealthRecord } from '@athlete-panel/contracts';
import { transaction } from '../../packages/host/src/db';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { applyOwnerCommands } from '../training/public/server';
import { addDays, sql, today, type Sql } from './service';

/** COROS heart-rate zones, as upper bounds in % of threshold heart rate (zones 1 to 4). */
const THRESHOLD_ZONE_BOUNDS = [0.9, 0.95, 1.02, 1.06];
const RESTING_DAYS = 7;

type ProfileValues = Extract<Command, { action: 'profile.set' }>['values'];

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

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Copies what COROS knows into the profile; values COROS lacks stay as they are. It goes through
 * Training like an edit in Settings: checked, listed in the history and undoable.
 */
export async function applyProfile() {
  return transaction(async (tx) => {
    const { coros, profile } = await suggestion(tx);
    const before = await loadProfile(tx);
    const estimate = { source: 'device_estimate', date: await today(tx) } as const;
    const values: ProfileValues = {};
    const sources = { ...before?.thresholdSources };
    if (
      coros.restingHeartRateBpm !== null &&
      coros.restingHeartRateBpm !== profile.restingHeartRateBpm
    ) {
      values.restingHeartRateBpm = coros.restingHeartRateBpm;
      sources.restingHeartRate = estimate;
    }
    if (coros.runningZones.length && !same(coros.runningZones, profile.runningZones)) {
      const cycling = before?.heartRateZones.cycling ?? [];
      values.heartRateZones = { cycling, running: coros.runningZones };
      // One source covers both sports: COROS did not estimate the cycling zones.
      if (cycling.length) delete sources.heartRateZones;
      else sources.heartRateZones = estimate;
    }
    if (Object.keys(values).length)
      await applyOwnerCommands(tx, [
        {
          action: 'profile.set',
          expectedRevision: before?.revision ?? null,
          values: { ...values, thresholdSources: sources },
        },
      ]);
    return suggestion(tx);
  });
}
