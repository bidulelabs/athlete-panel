import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { disconnect, saveSetting, sleepDisconnect } from '../../plugins/coros/service';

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
