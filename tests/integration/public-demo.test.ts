import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { findActiveSession, login } from '../../packages/host/src/auth';
import { pluginStatus, setPluginActivation } from '../../packages/host/src/plugins';
import { PUBLIC_DEMO_PASSWORD } from '../../packages/host/src/public-demo';
import { mutate } from '../../plugins/training/service';

it('rebuilds the whole demo and invalidates the previous visitor session', async () => {
  const source = new URL(isolatedDatabaseUrl());
  const admin = postgres(source.href, { max: 1 });
  const name = 'demo_' + randomUUID().replaceAll('-', '') + '_test';
  try {
    await admin`create database ${admin.identifier(name)}`;
    source.pathname = '/' + name;
    vi.stubEnv('DATABASE_URL', source.href);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ATHLETE_PANEL_DEMO: 'true',
      ATHLETE_PANEL_PUBLIC_DEMO: 'true',
      DEMO_DATABASE_RESET_CONFIRM: 'reset-public-demo',
    };
    delete env.ADMIN_DATABASE_URL;
    delete env.APP_DATABASE_PASSWORD;
    const run = (script: string) =>
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/' + script + '.ts'], {
        env,
      });
    const refresh = async () => {
      await closeDatabase();
      await run('reset-demo-db');
      await run('migrate');
      await run('seed-demo');
    };
    await refresh();
    const livePlugins = async () =>
      Object.fromEntries(
        (await pluginStatus())
          .filter((plugin) => plugin.activation === 'live')
          .map((plugin) => [plugin.id, plugin.enabled]),
      );
    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': true,
      'trainer-control': true,
    });
    const token = await login(PUBLIC_DEMO_PASSWORD);
    const fixtures = () =>
      connection()`select id, data->>'title' as title from training.records where kind='workout' order by id`;
    const before = await fixtures();
    await setPluginActivation({ id: 'cycling-zwo-export', enabled: false });
    await setPluginActivation({ id: 'printable-training-week', enabled: true });
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.update',
          id: before[0].id,
          expectedRevision: 1,
          values: { title: 'Visitor edit' },
        },
      ],
    });
    await connection()`create schema "visitor.sentinel"`;
    expect(await findActiveSession(token)).toMatchObject({ persistent: false });
    await refresh();
    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': true,
      'trainer-control': true,
    });
    const after = await fixtures();
    expect(after.length).toBeGreaterThan(0);
    expect(after).toHaveLength(before.length);
    expect(after.some((row) => row.title === 'Visitor edit')).toBe(false);
    expect(
      await connection()`select 1 from pg_namespace where nspname='visitor.sentinel'`,
    ).toHaveLength(0);
    expect(await findActiveSession(token)).toBeNull();
    expect(await findActiveSession(await login(PUBLIC_DEMO_PASSWORD))).toMatchObject({
      persistent: false,
    });

    // Local non-public demo seeding must keep optional live plugins disabled by default.
    await closeDatabase();
    await run('reset-demo-db');
    await run('migrate');
    const localEnv = { ...env };
    delete localEnv.ATHLETE_PANEL_PUBLIC_DEMO;
    await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/seed-demo.ts'], {
      env: localEnv,
    });
    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': false,
      'trainer-control': false,
    });
  } finally {
    await closeDatabase();
    vi.unstubAllEnvs();
    await admin`drop database if exists ${admin.identifier(name)} with (force)`;
    await admin.end();
  }
}, 60000);
