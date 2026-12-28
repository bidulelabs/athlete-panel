import {
  importProviderSchema,
  activitySourceChoicesSchema,
  type ActivitySources,
} from '@athlete-panel/contracts';
import { connection, transaction, type Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../packages/host/src/plugins';

// Apple retains irregular heart readings separately from Activity Records' recording grid.
export async function appleActivityReadings(tx: Transaction, id: string) {
  assert(
    await readRuntimePluginEnabled('apple-health', tx),
    'forbidden',
    'Apple Health is disabled.',
    403,
  );
  const { matchedWorkoutReadings } = await import('../plugins/apple-health/public/server');
  return matchedWorkoutReadings(tx, id);
}

async function savedSourceChoices(sql: Transaction | ReturnType<typeof connection> = connection()) {
  const rows = await sql<
    { key: string; value: unknown }[]
  >`select key,value from host.settings where key in ('activitySources','activityFileImports')`;
  const list = (key: string) =>
    activitySourceChoicesSchema.parse(rows.find((r) => r.key === key)?.value ?? []);
  return { selected: list('activitySources'), files: list('activityFileImports') };
}

export async function chooseActivitySource(
  source: ActivitySources['selected'][number],
  fileImport = false,
) {
  return transaction(async (tx) => {
    assert(
      await readRuntimePluginEnabled(source, tx),
      'plugin_disabled',
      'This activity source is disabled.',
      404,
    );
    const { selected, files } = await savedSourceChoices(tx);
    if (!selected.includes(source)) {
      await tx`insert into host.settings(key,value) values ('activitySources',${tx.json([...selected, source])})
        on conflict(key) do update set value=excluded.value`;
    }
    // A file source stays usable independently of any later account connection.
    if (fileImport && (source === 'coros' || source === 'igpsport') && !files.includes(source)) {
      await tx`insert into host.settings(key,value) values('activityFileImports',${tx.json([...files, source])})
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

async function corosConnection(sql: Transaction | ReturnType<typeof connection> = connection()) {
  if (!(await readRuntimePluginEnabled('coros', sql))) return null;
  const [row] = await sql<{ connected: boolean; paused: boolean }[]>`
    select exists(select 1 from host.settings where key='coros' or (key='corosSleep' and value->>'encryptedTokens' is not null)) as connected,
    exists(select 1 from host.settings where key='coros' and value->>'paused'='true') as paused`;
  return row;
}

async function readIgpsport(tx?: Transaction) {
  if (!(await readRuntimePluginEnabled('igpsport', tx))) return null;
  const { readIgpsportConnection } = await import('../plugins/igpsport/public/server');
  return readIgpsportConnection(tx);
}

export async function readActivitySources(
  garmin: { connected: boolean; paused: boolean },
  tx?: Transaction,
): Promise<ActivitySources> {
  const [saved, appleHealth, coros, igpsport] = await Promise.all([
    savedSourceChoices(tx),
    readAppleHealth(tx),
    corosConnection(tx),
    readIgpsport(tx),
  ]);
  const connected = new Set<ActivitySources['selected'][number]>();
  if (garmin.connected) connected.add('garmin');
  if (appleHealth?.connected) connected.add('apple-health');
  if (coros?.connected) connected.add('coros');
  if (igpsport?.connected) connected.add('igpsport');
  const visible: ActivitySources['selected'] = [];
  for (const source of importProviderSchema.options)
    if (
      (saved.selected.includes(source) || connected.has(source)) &&
      (await readRuntimePluginEnabled(source, tx))
    )
      visible.push(source);
  const paused = visible.filter((id) =>
    id === 'garmin'
      ? garmin.paused
      : id === 'igpsport'
        ? igpsport?.paused
        : id === 'coros' && coros?.paused,
  );
  const fileImports = saved.files.filter(
    (id): id is 'coros' | 'igpsport' =>
      (id === 'coros' || id === 'igpsport') && visible.includes(id),
  );
  return {
    ...(fileImports.length > 0 && { fileImports }),
    ...(paused.length > 0 && { paused }),
    selected: visible,
    connected: visible.filter((source) => connected.has(source)),
    appleHealth,
  };
}
