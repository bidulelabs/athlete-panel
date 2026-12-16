import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { randomUUID } from 'node:crypto';
import { encrypt } from '../../packages/host/src/crypto';
import type { Job } from '../../packages/host/src/jobs';
import { disconnect, saveSetting, sleepDisconnect } from '../../plugins/coros/service';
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
