import type { Sql } from 'postgres';

// The previous artifact may predate managed activation. Never interpret a bundle
// bit as an owner choice once a provider has a durable activation record.
export async function activePluginRemovals(
  sql: Sql,
  candidate: readonly { id: string; enabled: boolean }[],
) {
  const [installed] = await sql`select value from host.settings where key='composition'`;
  if (!Array.isArray(installed?.value) || !installed.value.length)
    throw new Error('Missing installed composition.');
  const [managed] = await sql`select to_regclass('host.plugin_activation') is not null as present`;
  const states = managed?.present ? await sql`select id,enabled from host.plugin_activation` : [];
  const [live] = await sql`select value from host.settings where key='livePlugins'`;
  const retained = new Set(candidate.filter((p) => p.enabled).map((p) => p.id));
  const removed: string[] = [];
  for (const previous of installed.value) {
    if (!previous || typeof previous.id !== 'string' || typeof previous.enabled !== 'boolean')
      throw new Error('Invalid installed composition.');
    const active =
      states.find((row) => row.id === previous.id)?.enabled ??
      live?.value?.[previous.id] ??
      previous.defaultEnabled ??
      previous.enabled;
    if (active && !retained.has(previous.id)) removed.push(previous.id);
  }
  return removed;
}
