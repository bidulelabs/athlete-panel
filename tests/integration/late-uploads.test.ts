import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { enqueueLateUploadCheckOncePerDay } from '../../plugins/activity-records/public/server';

const url = isolatedDatabaseUrl();
const calendarDayInParis = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(instant);

const enqueueForAnotherProvider = (today: string) =>
  transaction((tx) =>
    enqueueLateUploadCheckOncePerDay(tx, {
      pluginId: 'sample-provider',
      kind: 'sample-provider-late-uploads',
      today,
      localDateOf: calendarDayInParis,
      payload: { from: '2026-11-12' },
      priority: 20,
    }),
  );
const sampleJobs = () =>
  connection()`select status,priority,payload from host.jobs where kind='sample-provider-late-uploads' order by created_at`;

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
  await seedProviders('garmin');
});
beforeEach(async () => {
  await connection()`truncate host.jobs`;
});
afterAll(closeDatabase);

it('queues one check per calendar day of the provider', async () => {
  const today = calendarDayInParis(new Date());
  await enqueueForAnotherProvider(today);
  await enqueueForAnotherProvider(today);
  expect(await sampleJobs()).toEqual([
    { status: 'queued', priority: 20, payload: { from: '2026-11-12' } },
  ]);

  await connection()`update host.jobs set status='completed'`;
  await enqueueForAnotherProvider(today);
  expect(await sampleJobs()).toHaveLength(1);

  await connection()`update host.jobs set created_at=created_at - interval '1 day'`;
  await enqueueForAnotherProvider(today);
  expect((await sampleJobs()).map((job) => job.status)).toEqual(['completed', 'queued']);
});

it('judges the day in the provider timezone, not in UTC', async () => {
  await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,created_at) values(gen_random_uuid(),'sample-provider','sample-provider-late-uploads','completed','{}','2026-12-10T23:30:00Z')`;
  await enqueueForAnotherProvider('2026-12-11');
  expect(await sampleJobs()).toHaveLength(1);

  await connection()`update host.jobs set created_at='2026-12-10T21:30:00Z'`;
  await enqueueForAnotherProvider('2026-12-11');
  expect((await sampleJobs()).map((job) => job.status)).toEqual(['completed', 'queued']);
});
