import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { status } from '../../plugins/coros/service';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await connection()`truncate host.jobs`;
});
afterAll(closeDatabase);

it('shows the latest COROS job, not an older failure', async () => {
  const insert = (state: string, age: string) =>
    connection()`insert into host.jobs(id,plugin_id,kind,status,payload,updated_at)
      values(${randomUUID()},'coros','coros-recent',${state},'{}',now()-${age}::interval)`;
  await insert('failed', '1 hour');
  await insert('completed', '1 minute');
  expect((await status()).job?.status).toBe('completed');
});
