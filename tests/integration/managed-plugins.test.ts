import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activePluginRemovals } from '../../scripts/lib/plugin-upgrade';
import { createBackup } from '../../scripts/backup';
import { isolatedDatabaseUrl } from '../support/test-database';
import { registry, migrationPlan } from '../../instance/registry.metadata';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { provisionApplicationRole } from '../../packages/host/src/database-access';
import { encrypt, decrypt } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import { checkSchema } from '../../packages/host/src/schema';
import { advanceActivation, managerHeartbeat } from '../../packages/host/src/plugin-manager';
import {
  pluginStatus,
  readRuntimePluginEnabled,
  setPluginActivation,
  withServerPlugin,
} from '../../packages/host/src/plugins';
import { claimJob } from '../../packages/host/src/jobs';
import { dispatchJob, schedulerRunner } from '../../packages/host/src/worker-loop';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { chooseActivitySource } from '../../instance/activity-sources';
import { POST as apple } from '../../apps/web/app/api/apple-health/workouts/route';
import { GET as coros } from '../../apps/web/app/api/coros/oauth/route';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
const url = isolatedDatabaseUrl();
const runtimePassword = randomBytes(32).toString('hex');
const admin = postgres(url, { max: 1, onnotice: () => {} });
afterAll(async () => {
  await admin.end();
});
let name: string, role: string;
const providers = ['garmin', 'apple-health', 'coros', 'igpsport'] as const;
const state = async (id: string) => (await pluginStatus()).find((p) => p.id === id)!;
const request = (id: string, enabled = true) => setPluginActivation({ id, enabled });
const journal = async () =>
  connection()`select plugin_id,name,checksum from host.migrations where plugin_id=any(${[...providers]}) order by name`;
const schemas = async () =>
  (
    await connection()`select nspname from pg_namespace where nspname in ('garmin','apple_health','coros','igpsport') order by nspname`
  ).map((r) => r.nspname);
async function processRequest(id: string, enabled = true) {
  await request(id, enabled);
  while (await advanceActivation(role)) {
    /* simulate a supervised manager */
  }
  expect(await state(id)).toMatchObject({ enabled, pending: false, managed: { phase: 'idle' } });
  await checkSchema();
}
beforeEach(async () => {
  await closeDatabase();
  role = 'fixture_' + randomUUID().replaceAll('-', '');
  name = role + '_test';
  await admin.unsafe(`create database "${name}"`);
  const database = new URL(url);
  database.pathname = '/' + name;
  vi.stubEnv('DATABASE_URL', database.href);
  await migrate();
  await provisionApplicationRole(connection(), runtimePassword, role);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await closeDatabase();
  await admin.unsafe(`drop database if exists "${name}" with (force)`);
  await admin.unsafe(`drop role if exists "${role}"`);
});
it.each(providers)(
  'activates only %s on an isolated database and survives repeated upgrades',
  async (id) => {
    expect(await schemas()).toEqual([]);
    expect(await journal()).toHaveLength(0);
    expect(
      (await readWorkspaceResponse({ from: '2026-01-01', to: '2026-01-07' })).activitySources
        ?.selected,
    ).toEqual([]);
    expect((await apple(new Request('https://test.local/'))).status).toBe(404);
    expect((await coros(new Request('https://test.local/'))).status).toBe(404);
    await expect(chooseActivitySource(id)).rejects.toMatchObject({ code: 'plugin_disabled' });
    await expect(withServerPlugin(id, async () => {})).rejects.toMatchObject({
      code: 'plugin_disabled',
    });
    await managerHeartbeat();
    const prior = await state(id);
    expect(prior.managed).toMatchObject({ managerAvailable: true, activated: false });
    await Promise.all([request(id), request(id)]);
    const op = (await state(id)).managed!.operationId;
    await request(id);
    expect((await state(id)).managed!.operationId).toBe(op);
    await Promise.all([advanceActivation(role), advanceActivation(role)]);
    // Both managers may read the queued request, or the second may pick up
    // the migration after the first commits. Stop before granting access.
    if ((await state(id)).managed?.phase === 'migrating') await advanceActivation(role);
    expect(await state(id)).toMatchObject({
      enabled: false,
      managed: { phase: 'permissions', operationId: op },
    });
    expect(await readRuntimePluginEnabled(id)).toBe(false);
    expect(await schemas()).toEqual([id.replace('-', '_')]);
    await closeDatabase();
    await advanceActivation(role);
    expect(await readRuntimePluginEnabled(id)).toBe(true);
    await expect(
      setPluginActivation({ id, enabled: false, expectedOperationId: prior.managed!.operationId }),
    ).rejects.toMatchObject({ code: 'stale_plugin' });
    const candidate = registry
      .filter((e) => e.manifest.activation !== 'managed')
      .map((e) => ({ id: e.manifest.id, enabled: true }));
    expect(await activePluginRemovals(connection(), candidate)).toEqual([id]);
    await chooseActivitySource(id);
    const applied = await journal();
    expect(applied).toHaveLength(migrationPlan.filter((m) => m.id === id).length);
    await migrate();
    await migrate();
    await checkSchema();
    expect(await journal()).toEqual(applied);
    expect(await readRuntimePluginEnabled(id)).toBe(true);
    await processRequest(id, false);
    await migrate();
    expect(await readRuntimePluginEnabled(id)).toBe(false);
    expect(await activePluginRemovals(connection(), candidate)).toEqual([]);
    expect(await journal()).toEqual(applied);
    expect(await schemas()).toEqual([id.replace('-', '_')]);
    await processRequest(id);
    expect(await journal()).toEqual(applied);
    expect(
      (await connection()`select value from host.settings where key='activitySources'`)[0].value,
    ).toEqual([id]);
  },
);
it.each(['coros', 'igpsport', 'apple-health', 'omitted'] as const)(
  'upgrades a legacy composition with %s and a staged change',
  async (enabled) => {
    const sql = connection();
    await sql`delete from host.plugin_activation`;
    const legacy = registry
      .filter((e) => enabled !== 'omitted' || !['coros', 'igpsport'].includes(e.manifest.id))
      .map((e) => ({
        id: e.manifest.id,
        version: e.version,
        enabled: e.enabled || e.manifest.id === enabled,
      }));
    await sql`update host.settings set value=${sql.json(legacy)} where key='composition'`;
    await sql`update host.settings set value='{"garmin":true}' where key='stagedPlugins'`;
    await migrate();
    await migrate();
    expect(await schemas()).toEqual(enabled === 'omitted' ? [] : [enabled.replace('-', '_')]);
    expect(await state('garmin')).toMatchObject({
      enabled: false,
      desiredEnabled: true,
      managed: { phase: 'review' },
    });
    expect(await advanceActivation(role)).toBe(false);
    await request('garmin', false);
    expect((await state('garmin')).pending).toBe(false);
    expect((await sql`select value from host.settings where key='stagedPlugins'`)[0].value).toEqual(
      {},
    );
  },
);
it('preserves disconnected history, credentials, consent and paused checkpoints across a custom upgrade', async () => {
  const sql = connection();
  vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  await processRequest('igpsport');
  await processRequest('coros');
  const account = { account: 'test@example.test', encryptedPassword: encrypt('synthetic-fixture') };
  const consent = {
    enabled: true,
    workouts: { abc: { channel: 'mcp', fingerprint: 'synthetic' } },
    orphans: [],
  };
  await sql`insert into host.settings(key,value) values ('igpsport',${sql.json(account)}),('corosWorkouts',${sql.json(consent)})`;
  await sql`update igpsport.connection set paused=true,imported_from='2026-03-01'`;
  await sql`insert into igpsport.rides(ride_id,activity_id,fit_identity) values ('fixture',gen_random_uuid(),'imported')`;
  await sql`insert into host.jobs(id,plugin_id,kind,status,payload) values (gen_random_uuid(),'igpsport','igpsport-sync','paused','{"page":7}')`;
  const prior = await sql`select * from igpsport.rides`;
  const legacy = registry.map((e) => ({
    id: e.manifest.id,
    version: e.version,
    enabled: e.enabled || e.manifest.id === 'coros',
  }));
  await sql`delete from host.plugin_activation`;
  await sql`update host.settings set value=${sql.json(legacy)} where key='composition'`;
  await sql`update host.settings set value='{"coros":false}' where key='desiredPlugins'`;
  await migrate();
  await migrate();
  expect(await state('igpsport')).toMatchObject({ enabled: false, managed: { activated: true } });
  expect(await state('coros')).toMatchObject({
    enabled: true,
    desiredEnabled: false,
    managed: { phase: 'review' },
  });
  await processRequest('coros', false);
  await processRequest('coros');
  await processRequest('igpsport');
  expect(await sql`select * from igpsport.rides`).toEqual(prior);
  expect((await sql`select paused,imported_from::text from igpsport.connection`)[0]).toMatchObject({
    paused: true,
    imported_from: '2026-03-01',
  });
  expect((await sql`select value from host.settings where key='corosWorkouts'`)[0].value).toEqual(
    consent,
  );
  expect(
    decrypt(
      (await sql`select value from host.settings where key='igpsport'`)[0].value.encryptedPassword,
    ),
  ).toEqual('synthetic-fixture');
  expect(await sql`select status,payload from host.jobs`).toEqual([
    { status: 'paused', payload: { page: 7 } },
  ]);
});
it('rolls back SQL and retries a post-commit grant failure without repeating DDL', async () => {
  const sql = connection();
  await sql`create schema apple_health`;
  await sql`create table apple_health.connection(id text)`;
  await request('apple-health');
  await advanceActivation(role);
  await advanceActivation(role);
  expect((await state('apple-health')).managed?.phase).toBe('failed-sql');
  expect(await journal()).toHaveLength(0);
  await sql`drop table apple_health.connection`;
  await request('apple-health');
  await advanceActivation(role);
  await advanceActivation(role);
  await advanceActivation('missing_role');
  const applied = await journal();
  expect(applied.length).toBeGreaterThan(0);
  expect(await state('apple-health')).toMatchObject({
    enabled: false,
    managed: { phase: 'failed-permissions' },
  });
  await request('apple-health');
  expect((await state('apple-health')).managed?.phase).toBe('permissions');
  await processRequest('apple-health');
  expect(await journal()).toEqual(applied);
  await processRequest('apple-health', false);
  await sql`update host.migrations set checksum='invalid' where plugin_id='apple-health'`;
  await expect(checkSchema()).rejects.toThrow('incompatible migration');
  await expect(migrate()).rejects.toThrow('Retained migration checksum');
});
it('does not commit provider tables without a valid backup role', async () => {
  await request('igpsport');
  await advanceActivation(role);
  await advanceActivation('missing_role');
  expect((await state('igpsport')).managed?.phase).toBe('failed-validation');
  expect(await schemas()).toEqual([]);
  expect(await journal()).toHaveLength(0);
  await processRequest('igpsport');
});
it('keeps restricted backups readable before grants, after failure and after withdrawal', async () => {
  const runtime = new URL(url);
  runtime.pathname = '/' + name;
  runtime.username = role;
  runtime.password = runtimePassword;
  const directory = await mkdtemp(join(tmpdir(), 'activation-backup-'));
  const keyFile = join(directory, 'key');
  const options = {
    databaseUrl: runtime.href,
    keyFile,
    encryptionKey: randomBytes(32).toString('base64'),
    destination: join(directory, 'backups'),
  };
  const canInsert = async () => {
    const [access] =
      await connection()`select has_table_privilege(${role}, 'igpsport.rides', 'INSERT') as writable`;
    return access?.writable;
  };
  const backup = async () => {
    expect(await readRuntimePluginEnabled('igpsport')).toBe(false);
    const { metadata } = await createBackup(options);
    expect(metadata.tables).toContain('igpsport.rides');
    expect(await canInsert()).toBe(false);
  };
  try {
    await writeFile(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    await request('igpsport');
    await advanceActivation(role);
    await advanceActivation(role);
    expect((await state('igpsport')).managed?.phase).toBe('permissions');
    await backup();
    await advanceActivation('missing_role');
    expect((await state('igpsport')).managed?.phase).toBe('failed-permissions');
    await backup();
    await request('igpsport', false);
    expect((await state('igpsport')).pending).toBe(false);
    await backup();
    await processRequest('igpsport');
    expect(await canInsert()).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 90_000);
it('defers new SQL while off, preserves prior data, and stops during maintenance', async () => {
  const sql = connection();
  await processRequest('apple-health');
  await processRequest('apple-health', false);
  // Recreate the prior release's prefix of the migration journal and schema.
  const additions = migrationPlan
    .filter((m) => m.id === 'apple-health' && /\/00[56]-/.test(m.file))
    .map((m) => m.file);
  expect(additions).toHaveLength(2);
  await sql`delete from host.migrations where name=any(${additions})`;
  await sql`alter table apple_health.workout_windows
    drop column heart_revision, drop column reviewed_writer, drop column mean_per_second, drop column heart_decision`;
  await sql`insert into apple_health.workouts (uuid,activity_id,sent_at,recording_source)
    values (gen_random_uuid(),gen_random_uuid(),now(),'Recorder')`;
  await sql`insert into apple_health.workout_windows (workout_uuid,recording_source,started_at,ended_at,sport)
    select uuid,recording_source,now()-interval '10 minutes',now(),'running' from apple_health.workouts`;
  await sql`insert into apple_health.heart_rate_samples (uuid,recording_source,started_at,ended_at,bpm,workout_uuid)
    select gen_random_uuid(),'Recorder',started_at,started_at,140,workout_uuid from apple_health.workout_windows
    union all select gen_random_uuid(),'Belt',now(),now(),142,null`;
  const samples = () => sql`select * from apple_health.heart_rate_samples order by uuid`;
  const before = await samples();
  await sql`update apple_health.connection set token_hash='synthetic-token-hash'`;
  await migrate();
  await checkSchema();
  expect(await sql`select 1 from host.migrations where name=any(${additions})`).toHaveLength(0);
  await request('apple-health');
  await sql`insert into host.settings(key,value) values('maintenance','true')`;
  expect(await advanceActivation(role)).toBe(false);
  await sql`delete from host.settings where key='maintenance'`;
  await processRequest('apple-health');
  await migrate();
  expect(await sql`select 1 from host.migrations where name=any(${additions})`).toHaveLength(2);
  expect(await samples()).toEqual(before);
  expect(
    await sql`select heart_revision,heart_decision,reviewed_writer,mean_per_second from apple_health.workout_windows`,
  ).toEqual([
    {
      heart_revision: expect.any(String),
      heart_decision: null,
      reviewed_writer: null,
      mean_per_second: false,
    },
  ]);
  expect((await sql`select token_hash from apple_health.connection`)[0].token_hash).toBe(
    'synthetic-token-hash',
  );
});
it('keeps Agent workspace required and drops only obsolete foundation requests on upgrade', async () => {
  const sql = connection();
  await expect(request('agent-bridge', false)).rejects.toMatchObject({
    status: 409,
    code: 'invalid_plugin_change',
  });
  expect(await state('igpsport')).toMatchObject({
    category: 'data-integration',
    sports: ['cycling'],
  });
  await sql`update host.settings set value='{"calendar":false,"agent-bridge":false,"health":false}'
    where key in ('desiredPlugins','stagedPlugins')`;
  await migrate();
  for (const id of ['agent-bridge', 'calendar']) {
    expect(await state(id)).toMatchObject({
      enabled: true,
      required: true,
      category: 'core',
      sports: [],
      pending: false,
      desiredEnabled: true,
      stagedEnabled: null,
    });
  }
  expect(
    await sql`select value from host.settings where key in ('desiredPlugins','stagedPlugins')`,
  ).toEqual([{ value: { health: false } }, { value: { health: false } }]);
  expect(await state('health')).toMatchObject({ pending: true, stagedEnabled: false });
});

it.each(['corrupt', 'missing', 'disabled'])(
  'rejects a %s foundation in a previous composition',
  async (kind) => {
    const sql = connection();
    if (kind === 'corrupt') {
      await sql`update host.settings set value='{}' where key='composition'`;
    } else {
      const previous = registry
        .filter((e) => kind !== 'missing' || e.manifest.id !== 'agent-bridge')
        .map((e) => ({
          id: e.manifest.id,
          version: e.version,
          enabled: e.manifest.id !== 'agent-bridge' && e.enabled,
        }));
      await sql`update host.settings set value=${sql.json(previous)} where key='composition'`;
    }
    await expect(migrate()).rejects.toThrow('previous composition');
  },
);

it('rejects demo mutations and fails closed on a missing deployment record', async () => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  await expect(request('garmin')).rejects.toMatchObject({ status: 403 });
  await connection()`delete from host.settings where key='composition'`;
  await expect(migrate()).rejects.toThrow('previous composition');
  expect(await schemas()).toEqual([]);
});
it('drains a running handler and fences claims, schedules and new requests while preserving paused work', async () => {
  await processRequest('garmin');
  const sql = connection();
  await sql`insert into host.jobs(id,plugin_id,kind,status,payload) values
    (gen_random_uuid(),'garmin','sync','queued','{"page":7}'),(gen_random_uuid(),'garmin','other','paused','{}')`;
  const job = (await claimJob('fixture'))!;
  const entered = deferred(),
    finish = deferred();
  const handler = vi.fn(async () => {
    entered.resolve();
    await finish.promise;
  });
  const schedule = vi.fn(async () => {});
  const plugins = { garmin: { operations: {}, schedule, jobs: { sync: handler } } };
  const running = dispatchJob(job, plugins, vi.fn());
  await entered.promise;
  await request('garmin', false);
  expect(await advanceActivation(role)).toBe(false);
  await request('igpsport');
  // The one-shot operator command must never consume another provider's request.
  expect(await advanceActivation(role, process.cwd(), 'garmin')).toBe(false);
  expect((await state('igpsport')).managed?.phase).toBe('queued');
  await processRequest('igpsport');
  expect((await state('garmin')).pending).toBe(true);
  expect(await claimJob('new')).toBeNull();
  await schedulerRunner()(plugins);
  expect(schedule).not.toHaveBeenCalled();
  finish.resolve();
  await running;
  await advanceActivation(role);
  expect((await state('garmin')).pending).toBe(false);
  await dispatchJob(job, plugins, vi.fn());
  await processRequest('garmin');
  await dispatchJob(job, plugins, vi.fn());
  expect(handler).toHaveBeenCalledTimes(1);
  expect(await claimJob('new')).toMatchObject({ payload: { page: 7 } });
  expect(await sql`select 1 from host.jobs where status='paused'`).toHaveLength(1);
});
