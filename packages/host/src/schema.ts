import { connection, type Transaction } from './db';
import { registry, migrationPlan, schemaSignature } from '../../../instance/registry.metadata';
import { installedPlugin, sameInstalledComposition } from '../../plugin-sdk/src';

type Database = Transaction | ReturnType<typeof connection>;
export async function checkSchema(sql: Database = connection(), activating?: string) {
  const settings =
    await sql`select key,value from host.settings where key in ('schemaSignature','composition')`;
  if (settings.find((row) => row.key === 'schemaSignature')?.value !== schemaSignature)
    throw new Error('Installed migrations are not supported by this application artifact.');
  if (
    !sameInstalledComposition(
      settings.find((row) => row.key === 'composition')?.value,
      registry.map(installedPlugin),
    )
  )
    throw new Error(
      'Installed composition/schema differs; run coordinated migrations before startup.',
    );
  const states =
    await sql`select id,enabled from host.plugin_activation where release=${schemaSignature}`;
  const required = new Set<string>(['host']);
  for (const { manifest, enabled } of registry) {
    if (manifest.activation !== 'managed') {
      if (enabled) required.add(manifest.id);
      continue;
    }
    const state = states.find((row) => row.id === manifest.id);
    if (!state) throw new Error('Missing activation record for installed release.');
    if (state.enabled || activating === manifest.id) required.add(manifest.id);
  }
  const applied = new Map(
    (await sql`select plugin_id,name,checksum from host.migrations`).map((row) => [row.name, row]),
  );
  const behind = new Set<string>();
  for (const { id, file, checksum } of migrationPlan) {
    const row = applied.get(file);
    if (!row && !required.has(id)) {
      behind.add(id);
      continue;
    }
    if (!row || row.plugin_id !== id || row.checksum !== checksum || behind.has(id))
      throw new Error(`Missing, out-of-order or incompatible migration: ${file}`);
  }
}
