import { closeDatabase, connection } from '../packages/host/src/db';
import { demoDatabaseTarget, verifyConnectedDatabase } from './lib/demo-database';

const { name } = demoDatabaseTarget('reset');
try {
  await connection().begin(async (tx) => {
    await verifyConnectedDatabase(tx, name);
    await tx`select pg_advisory_xact_lock(736147002)`;
    await tx`select pg_advisory_xact_lock(736147001)`;
    const schemas = await tx`select nspname from pg_namespace
      where not starts_with(nspname, 'pg_') and nspname <> 'information_schema' order by nspname`;
    for (const { nspname } of schemas)
      await tx`drop schema if exists ${tx.identifier(nspname)} cascade`;
    await tx`create schema public authorization pg_database_owner`;
    await tx`grant usage on schema public to public`;
  });
  console.log('Demo schemas reset.');
} finally {
  await closeDatabase();
}
