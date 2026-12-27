import { isolatedDatabaseUrl } from '../support/test-database';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it } from 'vitest';
import { provisionApplicationRole } from '../../packages/host/src/database-access';

it('lets a non-superuser database owner refresh a restricted role after tables are recreated', async () => {
  const source = new URL(isolatedDatabaseUrl());
  const admin = postgres(source.href, { max: 1, onnotice: () => {} });
  const suffix = randomBytes(6).toString('hex'),
    name = `roles_${suffix}_test`,
    owner = `owner_${suffix}`,
    role = `app_${suffix}`,
    password = randomBytes(32).toString('hex');
  let db: ReturnType<typeof postgres> | undefined, app: ReturnType<typeof postgres> | undefined;
  try {
    await admin`create role ${admin(owner)} nosuperuser createrole`;
    await admin`create database ${admin(name)} owner ${admin(owner)}`;
    const target = new URL(source);
    target.pathname = `/${name}`;
    db = postgres(target.href, { max: 1, onnotice: () => {} });
    await db`set role ${db(owner)}`;
    await db`create schema host`;
    await db`create table host.owner(id text primary key,password_hash text)`;
    await db`create table host.migrations(id text primary key)`;
    await db`create table host.records(id text primary key)`;
    await db.unsafe(await readFile('packages/host/migrations/004-password-upgrade.sql', 'utf8'));
    await db.unsafe(await readFile('packages/host/migrations/006-plugin-activation.sql', 'utf8'));
    await db.unsafe(await readFile('packages/host/migrations/007-owner-password.sql', 'utf8'));
    await provisionApplicationRole(db, password, role);
    target.username = role;
    target.password = password;
    app = postgres(target.href, { max: 1, onnotice: () => {} });
    await app`insert into host.records values ('synthetic-record')`;
    expect(await app`select * from host.records`).toHaveLength(1);
    await app`update host.records set id='updated'`;
    await app`delete from host.records`;
    const [flags] =
      await app`select rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls from pg_roles where rolname=current_user`;
    expect(Object.values(flags)).toEqual([false, false, false, false, false, false]);
    for (const query of [
      'create schema forbidden',
      'create role forbidden',
      'create temp table forbidden(id int)',
      'truncate host.records',
      "insert into host.owner(id) values ('changed')",
      "update host.owner set password_hash='changed'",
      'delete from host.migrations',
      'delete from host.plugin_activation',
      'update host.plugin_activation set enabled=true',
      "update host.plugin_activation set release='other'",
    ]) {
      await expect(app.unsafe(query)).rejects.toMatchObject({ code: '42501' });
    }
    // Recreated tables lose their grants. The runtime role survives the reset.
    await db`drop table host.records`;
    await db`create table host.records(id text primary key)`;
    await expect(app`select * from host.records`).rejects.toMatchObject({ code: '42501' });
    await db`create schema new_plugin`;
    await db`create table new_plugin.records(id text)`;
    // A restore without ACLs recreates functions with default PUBLIC execution
    // and drops the explicit runtime grants. The migration journal survives.
    await db`revoke execute on function host.upgrade_password_hash(text,text),
      host.replace_owner_password(text,text,text) from ${db(role)}`;
    await db`grant execute on function host.upgrade_password_hash(text,text),
      host.replace_owner_password(text,text,text) to public`;
    await app.end();
    target.password = randomBytes(32).toString('hex');
    await provisionApplicationRole(db, target.password, role);
    app = postgres(target.href, { max: 1, onnotice: () => {} });
    for (const signature of [
      'host.upgrade_password_hash(text,text)',
      'host.replace_owner_password(text,text,text)',
    ]) {
      const [access] = await app`select
        has_function_privilege('public', ${signature}::text, 'EXECUTE') as everyone,
        has_function_privilege(current_user, ${signature}::text, 'EXECUTE') as runtime`;
      expect(access, signature).toEqual({ everyone: false, runtime: true });
    }
    await app`insert into host.records values ('restored')`;
    await expect(app`insert into new_plugin.records values ('new')`).resolves.toBeDefined();
    await expect(app`delete from host.migrations`).rejects.toMatchObject({ code: '42501' });
    await expect(app`delete from host.owner`).rejects.toMatchObject({ code: '42501' });
  } finally {
    await app?.end();
    await db?.end();
    await admin`drop database if exists ${admin(name)} with (force)`;
    await admin`drop role if exists ${admin(role)}`;
    await admin`drop role if exists ${admin(owner)}`;
    await admin.end();
  }
});

it.each(['superuser', 'createdb', 'createrole', 'inherit', 'replication', 'bypassrls'])(
  'rejects an existing runtime role with %s before enabling login',
  async (attribute) => {
    const admin = postgres(isolatedDatabaseUrl(), { max: 1, onnotice: () => {} });
    const role = `app_${randomBytes(6).toString('hex')}`;
    try {
      await admin`create role ${admin(role)} nologin noinherit`;
      await admin`alter role ${admin(role)} ${admin.unsafe(attribute)}`;
      await expect(
        provisionApplicationRole(admin, randomBytes(32).toString('hex'), role),
      ).rejects.toThrow('Runtime role has elevated privileges or INHERIT enabled');
      expect(await admin`select rolcanlogin from pg_roles where rolname=${role}`).toEqual([
        { rolcanlogin: false },
      ]);
    } finally {
      await admin`drop role if exists ${admin(role)}`;
      await admin.end();
    }
  },
);

it('reports a denied ALTER ROLE without the password or database error payload', async () => {
  const admin = postgres(isolatedDatabaseUrl(), { max: 1, onnotice: () => {} });
  const suffix = randomBytes(6).toString('hex');
  const owner = `owner_${suffix}`,
    role = `app_${suffix}`;
  try {
    // A different creator means the migration role lacks ADMIN OPTION on the runtime role.
    await admin`create role ${admin(role)} noinherit`;
    await admin`create role ${admin(owner)} nosuperuser createrole`;
    await admin`set role ${admin(owner)}`;
    await expect(
      provisionApplicationRole(admin, randomBytes(32).toString('hex'), role),
    ).rejects.toThrow(/^ALTER ROLE failed with SQLSTATE 42501\.$/);
  } finally {
    await admin`reset role`;
    await admin`drop role if exists ${admin(role)}`;
    await admin`drop role if exists ${admin(owner)}`;
    await admin.end();
  }
});
