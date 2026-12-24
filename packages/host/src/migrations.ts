import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { connection, type Transaction } from './db';
import { registry, migrationPlan, schemaSignature } from '../../../instance/registry.metadata';
import { installedPlugin } from '../../plugin-sdk/src';

import { initializePluginActivation } from './plugins';

export async function validateRetainedMigrations(
  root: string,
  applied: Array<{ name: string; checksum: string }>,
) {
  for (const row of applied) {
    if (
      !/^(packages\/host|plugins\/[a-z0-9-]+|personal-plugins\/[a-z0-9-]+)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(
        row.name,
      ) ||
      row.name.split('/').some((part) => part === '.' || part === '..')
    )
      throw new Error('Invalid applied migration path.');
    const body = await readFile(resolve(root, row.name), 'utf8');
    if (createHash('sha256').update(body).digest('hex') !== row.checksum)
      throw new Error(`Retained migration checksum mismatch: ${row.name}`);
  }
}

export async function lockMigration(tx: Transaction) {
  await tx`select pg_advisory_xact_lock(736147002)`;
  await tx`select pg_advisory_xact_lock(736147001)`;
}

export async function verifyJournal(tx: Transaction, root: string) {
  await validateRetainedMigrations(
    root,
    await tx<{ name: string; checksum: string }[]>`select name,checksum from host.migrations`,
  );
}

/** Only generated entries can supply a filename or SQL to the administrative connection. */
export async function migratePlugin(tx: Transaction, root: string, id: string) {
  for (const { id: owner, file, checksum } of migrationPlan) {
    if (owner !== id) continue;
    const [old] =
      await tx`select checksum from host.migrations where plugin_id=${id} and name=${file}`;
    if (old) {
      if (old.checksum !== checksum) throw new Error(`Migration checksum mismatch: ${file}`);
      continue;
    }
    const body = await readFile(resolve(root, file), 'utf8');
    if (createHash('sha256').update(body).digest('hex') !== checksum)
      throw new Error(`Migration checksum mismatch: ${file}`);
    await tx.unsafe(body).catch((error: { code: string }) => {
      throw new Error(`Migration ${file} failed with SQLSTATE ${error.code}.`);
    });
    await tx`insert into host.migrations(plugin_id,name,checksum) values (${id},${file},${checksum})`;
  }
}

export async function migrate(root = process.cwd()) {
  await connection().begin(async (tx) => {
    await lockMigration(tx);
    const [existing] =
      await tx`select 1 from pg_namespace where nspname not like 'pg_%' and nspname not in ('public','information_schema')
      union all select 1 from pg_tables where schemaname='public' limit 1`;
    await tx`create schema if not exists host`;
    await tx`create table if not exists host.migrations (plugin_id text not null,name text not null,checksum text not null,applied_at timestamptz not null default now(),primary key(plugin_id,name))`;
    await verifyJournal(tx, root);
    await migratePlugin(tx, root, 'host');
    const active = await initializePluginActivation(tx, !existing);
    for (const plugin of active) await migratePlugin(tx, root, plugin.id);
    await tx`insert into host.settings(key,value) values ('composition',${tx.json(registry.map(installedPlugin))}) on conflict(key) do update set value=excluded.value`;
    await tx`insert into host.settings(key,value) values('schemaSignature',${tx.json(schemaSignature)}) on conflict(key) do update set value=excluded.value`;
  });
}
