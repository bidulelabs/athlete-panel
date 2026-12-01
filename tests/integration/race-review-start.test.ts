import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import { startReview, upload } from '../../plugins/race-analysis/service';
import { syntheticGpx } from '../fixtures/race-analysis';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,host.changes,host.idempotency,training.records cascade`;
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'event.create',
        values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: '2025-08-30' },
      },
    ],
  });
});
afterAll(closeDatabase);

const raceId = randomUUID();
const courseUpload = (expectedRevision: number, km: number) =>
  upload(
    { name: 'alpine-trail.gpx', bytes: Buffer.from(syntheticGpx({ km })) },
    { raceId, expectedRevision, idempotencyKey: randomUUID(), purpose: 'course' },
  );
const start = (expectedRevision: number, idempotencyKey = randomUUID()) => ({
  expectedRevision,
  idempotencyKey,
  command: {
    action: 'raceReview.create' as const,
    values: { id: randomUUID(), eventId: raceId, raceDate: '2025-08-30', planned: null },
  },
});
const reviewCount = async () => (await loadWorkspace()).raceReviews.length;

it('starts the review when the analysis is the one the page was built from', async () => {
  await courseUpload(0, 42);
  const started = await startReview(start(1));
  expect(started.changes).toMatchObject([{ entity: 'raceReview' }]);
  expect(await reviewCount()).toBe(1);
});

it('starts nothing when the course was replaced after the page loaded', async () => {
  await courseUpload(0, 42);
  await courseUpload(1, 43);
  const receipts = await connection()`select key from host.idempotency`;
  await expect(startReview(start(1))).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await reviewCount()).toBe(0);
  expect(await connection()`select key from host.idempotency`).toEqual(receipts);
});

it('replays the same request as one review', async () => {
  await courseUpload(0, 42);
  const request = start(1);
  const first = await startReview(request);
  expect(await startReview(request)).toEqual(first);
  expect(await reviewCount()).toBe(1);
  await expect(startReview({ ...request, expectedRevision: 2 })).rejects.toMatchObject({
    code: 'idempotency_conflict',
  });
});
