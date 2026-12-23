import {
  importProviderSchema,
  activitySourceChoicesSchema,
  type ActivitySources,
} from '@athlete-panel/contracts';
import { connection, transaction, type Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';

async function savedSourceChoices(sql: Transaction | ReturnType<typeof connection> = connection()) {
  const [row] = await sql<{ value: unknown }[]>`
    select value from host.settings where key='activitySources'`;
  return row ? activitySourceChoicesSchema.parse(row.value) : [];
}

export async function chooseActivitySource(source: ActivitySources['selected'][number]) {
  assert(
    isDeployedPluginEnabled(source),
    'plugin_disabled',
    'This activity source is disabled.',
    404,
  );
  return transaction(async (tx) => {
    const selected = await savedSourceChoices(tx);
    if (!selected.includes(source)) {
      await tx`insert into host.settings(key,value) values ('activitySources',${tx.json([...selected, source])})
        on conflict(key) do update set value=excluded.value`;
    }
    return { source };
  });
}

async function readAppleHealth(tx?: Transaction) {
  if (!isDeployedPluginEnabled('apple-health')) return null;
  const { readAppleHealthConnection } = await import('../plugins/apple-health/public/server');
  return readAppleHealthConnection(tx);
}

async function corosConnected(sql: Transaction | ReturnType<typeof connection> = connection()) {
  if (!isDeployedPluginEnabled('coros')) return false;
  const [row] = await sql<{ connected: boolean }[]>`
    select exists(select 1 from host.settings where key='coros') as connected`;
  return row?.connected ?? false;
}

async function readIgpsport(tx?: Transaction) {
  if (!isDeployedPluginEnabled('igpsport')) return null;
  const { readIgpsportConnection } = await import('../plugins/igpsport/public/server');
  return readIgpsportConnection(tx);
}

export async function readActivitySources(
  garminConnected: boolean,
  tx?: Transaction,
): Promise<ActivitySources> {
  const [saved, appleHealth, coros, igpsport] = await Promise.all([
    savedSourceChoices(tx),
    readAppleHealth(tx),
    corosConnected(tx),
    readIgpsport(tx),
  ]);
  const selected = new Set(saved);
  if (garminConnected) selected.add('garmin');
  if (appleHealth?.connected) selected.add('apple-health');
  if (coros) selected.add('coros');
  if (igpsport?.connected) selected.add('igpsport');
  return {
    selected: importProviderSchema.options.filter(
      (source) => selected.has(source) && isDeployedPluginEnabled(source),
    ),
    appleHealth,
  };
}
