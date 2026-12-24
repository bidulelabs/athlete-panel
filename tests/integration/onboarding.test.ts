import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { connection, closeDatabase } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { bootstrapOwner } from '../../packages/host/src/auth';
import { readOnboarding } from '../../packages/host/src/onboarding';
import { updateOnboarding } from '../../instance/onboarding';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { loadWorkspace } from '../../instance/services';
import { issueToken } from '../../plugins/apple-health/repository';
import { mutate } from '../../plugins/training/service';
import { configure, getConfiguration, status, sync } from '../../plugins/garmin/service';
import athlete from '../../plugins/athlete/server';

const url = isolatedDatabaseUrl();
const preferences = {
  timezone: 'America/New_York',
  units: 'imperial',
  weekStartsOnPreference: 'sunday',
};
const action = async (name: string, extra = {}) =>
  updateOnboarding({
    action: name,
    expectedRevision: (await readOnboarding()).revision,
    idempotencyKey: randomUUID(),
    ...extra,
  });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin', 'apple-health');
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate host.owner, host.sessions, agent_bridge.planning_reads,host.grants, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals, host.login_attempts, host.changes, host.idempotency, host.jobs, athlete.records, training.records, activity_records.records, garmin.coverage`;
  await sql`delete from host.settings where key in ('onboarding','activitySources','activityFileImports','garmin','garminToken','coros','maintenance')`;
  await sql`update apple_health.connection set token_hash=null,tested_at=null,last_upload_at=null`;
});
afterAll(closeDatabase);

it('adds no history entry when preferences are saved again without a change', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  const historyRows = async () => (await connection()`select id from host.changes`).length;
  await action('preferences', { values: preferences, expectedProfileRevision: null });
  expect(await historyRows()).toBe(1);
  await action('back');
  await action('preferences', {
    values: preferences,
    expectedProfileRevision: (await loadWorkspace()).profile!.revision,
  });
  expect(await readOnboarding()).toMatchObject({ status: 'active', step: 2 });
  expect(await historyRows()).toBe(1);
  await action('back');
  await action('preferences', {
    values: { ...preferences, units: 'metric' },
    expectedProfileRevision: (await loadWorkspace()).profile!.revision,
  });
  expect(await historyRows()).toBe(2);
});

it('bootstraps pending once, saves preferences atomically, completes and survives recovery', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  expect(await readOnboarding()).toMatchObject({ status: 'pending', step: 1 });
  await action('preferences', { values: preferences, expectedProfileRevision: null });
  expect((await loadWorkspace()).profile).toMatchObject({
    ...preferences,
    displayName: 'Athlete',
    ftpWatts: null,
  });
  expect(await readOnboarding()).toMatchObject({ status: 'active', step: 2 });
  await action('continue');
  const completed = await action('complete');
  await closeDatabase();
  expect(await readOnboarding()).toEqual(completed);
  await bootstrapOwner('synthetic-recovery-password', true);
  expect(await readOnboarding()).toEqual(completed);
  await expect(action('resume')).rejects.toMatchObject({ code: 'onboarding_complete' });
  expect(await connection()`select * from host.jobs`).toHaveLength(0);
  expect(await connection()`select * from host.settings where key='activitySources'`).toHaveLength(
    0,
  );
});

it('saves provider choices independently and keeps saved connections visible after upgrade', async () => {
  const owner = { actor: 'owner' } as const;
  const choose = athlete.operations['choose-activity-source'];
  const workspace = () => readWorkspaceResponse({ from: '2026-11-23', to: '2026-11-29' });
  expect((await workspace()).activitySources?.selected).toEqual([]);
  await expect(choose({ source: 'apple-health' }, { actor: 'agent' })).rejects.toMatchObject({
    code: 'forbidden',
  });
  await expect(choose({ source: 'strava' }, owner)).rejects.toThrow();

  await configure({ key: 'synthetic-existing-garmin-key' });
  expect((await workspace()).activitySources?.selected).toEqual(['garmin']);
  const beforeConfig = await getConfiguration();
  const beforeJob = (await status(false)).currentJob;
  await Promise.all([
    choose({ source: 'apple-health' }, owner),
    choose({ source: 'garmin' }, owner),
    choose({ source: 'apple-health' }, owner),
  ]);
  expect((await workspace()).activitySources).toMatchObject({
    selected: ['garmin', 'apple-health'],
    connected: ['garmin'],
    appleHealth: { connected: false, testedAt: null, lastUploadAt: null },
  });
  expect(await getConfiguration()).toEqual(beforeConfig);
  expect((await status(false)).currentJob).toEqual(beforeJob);
  expect((await readOnboarding()).status).toBe('existing-owner');
});

it('keeps file import separate from account access and ignores disabled providers', async () => {
  const choose = athlete.operations['choose-activity-source'];
  const owner = { actor: 'owner' } as const;
  await expect(choose({ source: 'garmin', fileImport: true }, owner)).rejects.toThrow();
  await expect(
    choose({ source: 'igpsport', fileImport: true }, { actor: 'agent' }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await seedProviders('igpsport', 'coros');
  for (const source of ['igpsport', 'coros']) {
    await choose({ source, fileImport: true }, owner);
    await choose({ source, fileImport: true }, owner);
  }
  const workspace = () => readWorkspaceResponse({ from: '2026-11-23', to: '2026-11-29' });
  expect((await workspace()).activitySources).toMatchObject({
    selected: ['coros', 'igpsport'],
    connected: [],
    fileImports: ['igpsport', 'coros'],
  });
  await connection()`update host.plugin_activation set enabled=false,target=false where id in ('coros','igpsport')`;
  const off = await workspace();
  expect(off.activitySources?.fileImports).toBeUndefined();
  expect(off.activitySources?.selected).toEqual([]);
});

it('recognizes a saved Apple Health token without including the token in workspace status', async () => {
  const originalOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://athlete.example';
  try {
    const { token } = await issueToken();
    const { activitySources } = await readWorkspaceResponse({
      from: '2026-11-23',
      to: '2026-11-29',
    });
    expect(activitySources).toMatchObject({
      selected: ['apple-health'],
      appleHealth: { connected: true, testedAt: null },
    });
    expect(JSON.stringify(activitySources)).not.toContain(token);
  } finally {
    if (originalOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = originalOrigin;
  }
});

it('classifies upgraded or missing-marker owners without inspecting their profile', async () => {
  await bootstrapOwner('synthetic-existing-password');
  await connection()`delete from host.settings where key='onboarding'`;
  expect(await readOnboarding()).toMatchObject({ status: 'existing-owner' });
  await connection().unsafe(
    await readFile('plugins/athlete/migrations/003-onboarding.sql', 'utf8'),
  );
  expect(await readOnboarding()).toMatchObject({ status: 'existing-owner' });
  await action('resume');
  expect(await readOnboarding()).toMatchObject({ status: 'active', step: 1 });
});

it('preserves detailed profile fields and rejects stale profiles without advancing', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: {
          displayName: 'Synthetic owner',
          goals: 'Keep training easy',
          ftpWatts: 205,
          heartRateZones: { cycling: [120, 140], running: [125, 145] },
        },
      },
    ],
  });
  const before = await readOnboarding();
  await expect(
    action('preferences', { values: preferences, expectedProfileRevision: null }),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await readOnboarding()).toEqual(before);
  await action('preferences', { values: preferences, expectedProfileRevision: 1 });
  expect((await loadWorkspace()).profile).toMatchObject({
    ...preferences,
    displayName: 'Synthetic owner',
    goals: 'Keep training easy',
    ftpWatts: 205,
    heartRateZones: { cycling: [120, 140], running: [125, 145] },
  });
});

it('persists dismissal and Back, and rejects stale tabs and malformed commands', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  await action('preferences', { values: preferences, expectedProfileRevision: null });
  const old = await readOnboarding();
  await action('defer');
  expect(await readOnboarding()).toMatchObject({ status: 'deferred', step: 2 });
  await expect(
    updateOnboarding({
      action: 'continue',
      expectedRevision: old.revision,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'onboarding_conflict' });
  await expect(action('complete')).rejects.toMatchObject({ code: 'onboarding_inactive' });
  await action('resume');
  await action('back');
  expect(await readOnboarding()).toMatchObject({ step: 1 });
  const state = await readOnboarding();
  await expect(
    action('preferences', {
      values: { ...preferences, timezone: 'Invalid/Zone' },
      expectedProfileRevision: 1,
    }),
  ).rejects.toThrow();
  expect(await readOnboarding()).toEqual(state);
});

it('applies simultaneous retries once and protects request identity and agent boundaries', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  const input = {
    action: 'preferences',
    expectedRevision: 1,
    expectedProfileRevision: null,
    values: preferences,
    idempotencyKey: randomUUID(),
  };
  const results = await Promise.all([updateOnboarding(input), updateOnboarding(input)]);
  expect(results[0]).toEqual(results[1]);
  expect(await connection()`select * from host.changes`).toHaveLength(1);
  await expect(
    updateOnboarding({ ...input, values: { ...preferences, units: 'metric' } }),
  ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  await expect(athlete.operations.onboarding(input, { actor: 'agent' })).rejects.toMatchObject({
    code: 'forbidden',
  });
});

it('rolls back the preference audit and progress when persistence fails', async () => {
  await bootstrapOwner('synthetic-onboarding-password');
  await connection().unsafe(
    `create function public.reject_onboarding_test() returns trigger language plpgsql as $$ begin if new.key='onboarding' then raise exception 'synthetic progress failure'; end if; return new; end $$`,
  );
  await connection().unsafe(
    'create trigger reject_onboarding_test before update on host.settings for each row execute function public.reject_onboarding_test()',
  );
  try {
    await expect(
      action('preferences', { values: preferences, expectedProfileRevision: null }),
    ).rejects.toThrow('synthetic progress failure');
    expect((await loadWorkspace()).profile).toBeNull();
    expect(await connection()`select * from host.changes`).toHaveLength(0);
    expect(await readOnboarding()).toMatchObject({ step: 1, revision: 1 });
  } finally {
    await connection().unsafe('drop trigger reject_onboarding_test on host.settings');
    await connection().unsafe('drop function public.reject_onboarding_test()');
  }
});

it('stores a key once across concurrent retries without leaking it or claiming verification', async () => {
  const key = 'synthetic-private-onboarding-key';
  const idempotencyKey = randomUUID();
  await Promise.all([configure({ key, idempotencyKey }), configure({ key, idempotencyKey })]);
  const generation = (await getConfiguration())!.generation;
  await configure({ key, idempotencyKey });
  expect((await getConfiguration())!.generation).toBe(generation);
  expect(await status(false)).toMatchObject({
    connected: true,
    verified: false,
    currentJob: { status: 'queued', kind: 'garmin-history' },
  });
  expect(await connection()`select * from host.jobs`).toHaveLength(1);
  expect(JSON.stringify(await connection()`select * from host.idempotency`)).not.toContain(key);
  expect(JSON.stringify(await status())).not.toContain(key);
  await expect(configure({ key: 'synthetic-different-key', idempotencyKey })).rejects.toMatchObject(
    { code: 'idempotency_conflict' },
  );
});

it('keeps the history job visible beyond generic job limits and preserves retry backoff', async () => {
  await configure({ key: 'synthetic-onboarding-key' });
  await connection()`update host.jobs set error='Synthetic throttling',next_run_at=now()+interval '1 hour' where plugin_id='garmin'`;
  const before = (await status(false)).currentJob;
  for (let i = 0; i < 51; i++)
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload) values(${randomUUID()},'other','unrelated','completed','{}')`;
  await sync({ mode: 'full' });
  expect((await status(false)).currentJob).toEqual(before);
});
