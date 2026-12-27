import { requiredRow } from './rows';
import type { Sql, TransactionSql } from 'postgres';

/** Only these controlled messages may appear in migration output. */
export class RoleProvisioningError extends Error {}

/** Run only from the console/admin process after migrations, never from web or worker. */
export async function provisionApplicationRole(
  sql: Sql,
  password: string,
  role = process.env.APP_DATABASE_ROLE ?? 'athlete_panel_app',
) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(role) || !/^[a-f0-9]{32,128}$/.test(password)) {
    throw new RoleProvisioningError(
      'Use a dedicated runtime role and APP_DATABASE_PASSWORD containing 32–128 random hexadecimal characters.',
    );
  }
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147002)`;
    const database = requiredRow(
      await tx<
        { name: string; owner: string }[]
      >`select current_database() as name, current_user as owner`,
    );
    if (database.owner === role)
      throw new RoleProvisioningError('Migration and application database roles must differ.');
    const [existing] = await tx`
      select oid, rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls as unsafe
      from pg_roles where rolname=${role}`;
    if (existing) {
      if (existing.unsafe)
        throw new RoleProvisioningError(
          'Runtime role has elevated privileges or INHERIT enabled. Use a dedicated, restricted NOINHERIT role.',
        );
      const memberships = await tx`select 1 from pg_auth_members where member=${existing.oid}`;
      const ownership =
        await tx`select 1 from pg_namespace where nspowner=${existing.oid} union all select 1 from pg_database where datdba=${existing.oid}`;
      if (memberships.length || ownership.length)
        throw new RoleProvisioningError(
          'Runtime role must not own schemas/databases or inherit other roles. Use a new dedicated role.',
        );
    }
    // PostgreSQL checks ALTER ROLE privileges even when NOSUPERUSER is already set.
    // Verify the existing restrictions above and only refresh the login credentials.
    const format = existing
      ? 'ALTER ROLE %I LOGIN PASSWORD %L'
      : 'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L';
    // DDL cannot bind passwords. Quote on the server and never log the statement or error payload.
    const statement = requiredRow(
      await tx<
        { value: string }[]
      >`select format(${format}::text, ${role}::text, ${password}::text) as value`,
    );
    await tx.unsafe(statement.value).catch((error: { code?: string }) => {
      const state =
        error.code && /^[0-9A-Z]{5}$/.test(error.code) ? ` with SQLSTATE ${error.code}` : '';
      throw new RoleProvisioningError(`${existing ? 'ALTER ROLE' : 'CREATE ROLE'} failed${state}.`);
    });
    await tx`revoke create, temporary on database ${tx(database.name)} from public`;
    await tx`revoke all on database ${tx(database.name)} from ${tx(role)}`;
    await tx`grant connect on database ${tx(database.name)} to ${tx(role)}`;
    await tx`revoke create on schema public from public`;
    const schemas =
      await tx`select nspname from pg_namespace where nspname not like 'pg_%' and nspname not in ('information_schema','public')`;
    for (const { nspname } of schemas) {
      await grantSchemaAccess(tx, role, nspname);
    }
    await tx`revoke insert, update, delete on host.owner, host.migrations from ${tx(role)}`;
    await tx`revoke insert, update, delete on host.plugin_activation from ${tx(role)}`;
    await tx`grant update(target,operation_id,requested_at,phase) on host.plugin_activation to ${tx(role)}`;
    // Restores omit ACLs and retain the migration journal, so the original
    // SECURITY DEFINER revocations do not run again.
    await tx`revoke execute on function host.upgrade_password_hash(text,text),
      host.replace_owner_password(text,text,text) from public`;
    await tx`grant execute on function host.upgrade_password_hash(text,text),
      host.replace_owner_password(text,text,text) to ${tx(role)}`;
  });
}

export function useAdministrativeDatabase() {
  if (process.env.ADMIN_DATABASE_URL) process.env.DATABASE_URL = process.env.ADMIN_DATABASE_URL;
}

// Backups use the restricted runtime login. Publish read access in the same
// transaction as new tables so pg_dump can always read a committed schema.
export async function grantBackupAccess(tx: TransactionSql, role: string, schema: string) {
  await tx`grant usage on schema ${tx(schema)} to ${tx(role)}`;
  await tx`grant select on all tables in schema ${tx(schema)} to ${tx(role)}`;
  await tx`grant select on all sequences in schema ${tx(schema)} to ${tx(role)}`;
}

/** The manager never creates a login or handles the runtime password. */
export async function grantSchemaAccess(tx: TransactionSql, role: string, nspname: string) {
  await tx`revoke all on schema ${tx(nspname)} from ${tx(role)}`;
  await tx`grant usage on schema ${tx(nspname)} to ${tx(role)}`;
  await tx`revoke all on all tables in schema ${tx(nspname)} from ${tx(role)}`;
  await tx`grant select, insert, update, delete on all tables in schema ${tx(nspname)} to ${tx(role)}`;
  await tx`grant usage, select on all sequences in schema ${tx(nspname)} to ${tx(role)}`;
}
