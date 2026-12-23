import {
  importProviderSchema,
  activitySourceChoicesSchema,
  type ActivitySources,
} from '@athlete-panel/contracts';
import { connection, transaction, type Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../packages/host/src/plugins';

async function savedSourceChoices(sql: Transaction | ReturnType<typeof connection> = connection()) {
  const [row] = await sql<{ value: unknown }[]>`
    select value from host.settings where key='activitySources'`;
  return row ? activitySourceChoicesSchema.parse(row.value) : [];
}

export async function chooseActivitySource(source: ActivitySources['selected'][number]) {
  return transaction(async (tx) => {
    assert(
      await readRuntimePluginEnabled(source, tx),
      'plugin_disabled',
      'This activity source is disabled.',
      404,
    );
    const selected = await savedSourceChoices(tx);
    if (!selected.includes(source)) {
      await tx`insert into host.settings(key,value) values ('activitySources',${tx.json([...selected, source])})
        on conflict(key) do update set value=excluded.value`;
    }
    return { source };
  });
}

async function readAppleHealth(tx?: Transaction) {
  if (!(await readRuntimePluginEnabled('apple-health', tx))) return null;
  const { readAppleHealthConnection } = await import('../plugins/apple-health/public/server');
  return readAppleHealthConnection(tx);
}

async function corosConnected(sql: Transaction | ReturnType<typeof connection> = connection()) {
  if (!(await readRuntimePluginEnabled('coros', sql))) return false;
  const [row] = await sql<{ connected: boolean }[]>`
    select exists(select 1 from host.settings where key='coros' or (key='corosSleep' and value->>'encryptedTokens' is not null)) as connected`;
  return row?.connected ?? false;
}

async function readIgpsport(tx?: Transaction) {
  if (!(await readRuntimePluginEnabled('igpsport', tx))) return null;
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
  const connected = new Set<ActivitySources['selected'][number]>();
  if (garminConnected) connected.add('garmin');
  if (appleHealth?.connected) connected.add('apple-health');
  if (coros) connected.add('coros');
  if (igpsport?.connected) connected.add('igpsport');
  const visible: ActivitySources['selected'] = [];
  for (const source of importProviderSchema.options)
    if (
      (saved.includes(source) || connected.has(source)) &&
      (await readRuntimePluginEnabled(source, tx))
    )
      visible.push(source);
  return {
    selected: visible,
    connected: visible.filter((source) => connected.has(source)),
    appleHealth,
  };
}
