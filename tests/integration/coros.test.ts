import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { randomUUID } from 'node:crypto';
import { encrypt } from '../../packages/host/src/crypto';
import type { Job } from '../../packages/host/src/jobs';
import { loadWorkspace } from '../../instance/services';
import { normalizeActivity, type ImportedActivity } from '../../plugins/coros/normalize';
import {
  completeSleepAuthorization,
  disconnect,
  persistImports,
  saveSetting,
  sleepDisconnect,
} from '../../plugins/coros/service';
import {
  pushWorkouts,
  runWorkoutJob,
  workoutSettings,
  workoutSync,
} from '../../plugins/coros/workout-sync';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.settings,host.jobs,athlete.records,training.records,activity_records.records`;
});
afterAll(closeDatabase);

const tracked = (channel: 'mcp' | 'hub') => ({
  channel,
  idInPlan: '7',
  hub: channel === 'hub' ? { planId: 'p', planProgramId: 'pp' } : null,
  date: '2026-12-20',
  fingerprint: 'f',
  title: 'Easy run',
  failure: null,
});
const store = () =>
  transaction((tx) =>
    saveSetting(tx, 'corosWorkouts', {
      enabled: true,
      workouts: { a: tracked('mcp'), b: tracked('hub') },
      orphans: [],
    }),
  );
const storedWorkouts = async () => {
  const [row] = await connection()<{ value: { workouts: Record<string, unknown> } }[]>`
    select value from host.settings where key='corosWorkouts'`;
  return row ? Object.keys(row.value.workouts) : null;
};

describe('COROS disconnection', () => {
  it('forgets the workouts sent to the account', async () => {
    await store();
    await disconnect();
    expect(await storedWorkouts()).toBeNull();
  });

  it('forgets only the MCP workouts when sleep data is disconnected', async () => {
    await store();
    await sleepDisconnect();
    expect(await storedWorkouts()).toEqual(['b']);
  });
});

const connectTrainingHub = () =>
  transaction((tx) =>
    saveSetting(tx, 'coros', {
      generation: 'g',
      email: 'athlete@example.com',
      region: 'eu',
      encryptedPassword: encrypt('synthetic'),
      earliestDate: '2026-01-01',
      accountId: '1',
      paused: false,
      lastSync: null,
      lastError: null,
      historyDone: true,
    }),
  );
const workoutJobs = async () =>
  (await connection()`select id from host.jobs where plugin_id='coros' and kind='coros-workouts'`)
    .length;

describe('Sending workouts to COROS', () => {
  it('stays off until the owner turns it on', async () => {
    await connectTrainingHub();
    expect((await workoutSync()).enabled).toBe(false);
    await pushWorkouts();
    expect(await workoutJobs()).toBe(0);
    expect((await workoutSettings({ enabled: true })).enabled).toBe(true);
    expect(await workoutJobs()).toBe(1);
  });

  it('saves nothing once another worker holds the job', async () => {
    await connectTrainingHub();
    await transaction((tx) =>
      saveSetting(tx, 'corosWorkouts', {
        enabled: true,
        workouts: {},
        orphans: [{ date: '2020-01-01', title: 'Old run' }],
      }),
    );
    const id = randomUUID();
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,lease_owner,lease_until)
      values(${id},'coros','coros-workouts','running','{}','other-worker',now()+interval '1 minute')`;
    const job = { id, attempts: 0, lease_owner: 'this-worker', payload: {} } as unknown as Job;
    await runWorkoutJob(job);
    const [row] = await connection()<{ value: { orphans: unknown[] } }[]>`
      select value from host.settings where key='corosWorkouts'`;
    expect(row?.value.orphans).toHaveLength(1);
  });
});

const run = (source: 'fit' | 'activities', title: string, durationSeconds = 3600) => {
  const activity = normalizeActivity(
    { startTime: 1765900800, startTimezone: 4, sportType: 100, date: 20251216, name: title },
    '1',
  )!;
  return {
    ...activity,
    durationSeconds,
    provenance: { sourceAccountId: '1', source },
  } as ImportedActivity;
};
const save = (activity: ImportedActivity) =>
  transaction((tx) => persistImports(tx, [activity], []));
const storedActivity = async () => {
  const state = await transaction((tx) =>
    loadWorkspace(tx, undefined, {
      records: 'linked',
      activityExternalIds: ['coros:1765900800'],
      healthExternalIds: [],
    }),
  );
  expect(state.activities).toHaveLength(1);
  return state.activities[0]!;
};

describe('COROS imports of one activity from two sources', () => {
  it('keeps the FIT file over a later API summary', async () => {
    await save(run('fit', 'From the watch'));
    await save(run('activities', 'From the API'));
    expect(await storedActivity()).toMatchObject({ title: 'From the watch', revision: 1 });
  });

  it('replaces the API summary with a later FIT file', async () => {
    await save(run('activities', 'From the API'));
    await save(run('fit', 'From the watch'));
    expect(await storedActivity()).toMatchObject({
      title: 'From the watch',
      revision: 2,
      provenance: { source: 'fit' },
    });
  });

  it('raises the revision only when the summary changes', async () => {
    await save(run('activities', 'Run'));
    await save(run('activities', 'Run'));
    expect((await storedActivity()).revision).toBe(1);
    await save(run('activities', 'Run', 3700));
    expect(await storedActivity()).toMatchObject({ revision: 2, durationSeconds: 3700 });
  });
});

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const tokenRequests = vi.fn();
const corosServer = async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('oauth-protected-resource'))
    return reply({ authorization_servers: ['https://auth.coros.com'] });
  if (url.includes('oauth-authorization-server'))
    return reply({
      authorization_endpoint: 'https://auth.coros.com/authorize',
      token_endpoint: 'https://auth.coros.com/token',
      registration_endpoint: 'https://auth.coros.com/register',
    });
  tokenRequests();
  return reply({ access_token: 'synthetic', refresh_token: 'synthetic', expires_in: 3600 });
};
const pendingSleep = (createdAt = Date.now()) =>
  transaction((tx) =>
    saveSetting(tx, 'corosSleep', {
      clientId: 'client',
      redirectUri: 'http://127.0.0.1:3000/api/coros/oauth',
      encryptedTokens: null,
      pending: { state: 'one-time', encryptedVerifier: encrypt('verifier'), createdAt },
      lastSync: null,
      lastError: null,
    }),
  );
const callback = (query: string) => completeSleepAuthorization(new URLSearchParams(query));

describe('COROS sleep authorization callback', () => {
  beforeEach(() => {
    tokenRequests.mockReset();
    vi.stubGlobal('fetch', vi.fn(corosServer));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('accepts its state once', async () => {
    await pendingSleep();
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=connected');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).toHaveBeenCalledTimes(1);
  });

  it('refuses a state older than 15 minutes', async () => {
    await pendingSleep(Date.now() - 16 * 60_000);
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).not.toHaveBeenCalled();
  });

  it('refuses another state and keeps the pending one', async () => {
    await pendingSleep();
    expect(await callback('state=forged&code=c')).toBe('/coros?sleep=expired');
    expect(await callback('code=c')).toBe('/coros?sleep=expired');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=connected');
  });

  it('spends the state when COROS sends no code', async () => {
    await pendingSleep();
    expect(await callback('state=one-time&error=access_denied')).toBe('/coros?sleep=denied');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).not.toHaveBeenCalled();
  });
});
