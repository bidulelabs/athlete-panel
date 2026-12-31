import { pairAgent } from '../support/agent-pair';
import { seedProviders } from '../support/providers';
import { activityZip, outdoorFit } from '../fixtures/garmin-archive';
import {
  ownerMatches,
  saveMatches,
  readRecordedAsset,
} from '../../plugins/race-analysis/race-links';
import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readRuntimePluginEnabled, setPluginActivation } from '../../packages/host/src/plugins';
import {
  claimJob,
  enqueue,
  workerHeartbeat,
  workerFailure,
  type Job,
} from '../../packages/host/src/jobs';
import { loadWorkspace } from '../../instance/services';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { setActivitySport } from '../../plugins/activity-records/set-sport';
import {
  changeRideSources,
  dismissRideLink,
  rideLinkNotices,
  rideSources,
} from '../../plugins/activity-records/ride-sources';
import { pairImportedGarminRides } from '../../plugins/activity-records/public/server';
import { resolveRide, saveRide, rideMatches } from '../../plugins/activity-records/trainer';
import { mutate, undoChange } from '../../plugins/training/service';
import {
  configure,
  disconnect,
  getConfiguration,
  garminRaceAccess,
  setKeyExpiry,
  runGarminJob,
  status,
  sync,
  coveragePage,
  scheduleRecent,
  pause,
  downloadGarminRaceFile,
} from '../../plugins/garmin/service';
import {
  addDays,
  createSyncCursor,
  currentGarminDate,
  type GarminSyncCursor,
} from '../../plugins/garmin/sync';
import { GARMIN_HEALTH_HISTORY_START } from '../../plugins/garmin/history-policy';
import { HEALTH_STREAMS } from '../../plugins/garmin/normalize';
import { GARMIN_ORIGIN, GARMIN_TOKEN_PATH } from '../../plugins/garmin/transport';
import {
  applyProposal,
  contextForToken,
  raceMatchesForToken,
  reviewProposal,
  revokeGrant,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { readHistory } from '../../plugins/agent-bridge/history';

const archiveQueued = vi.hoisted(() => vi.fn<(id: string) => void>());
// Pacing has dedicated transport unit coverage. Keep this DB suite deterministic and fast.
vi.mock('../../plugins/garmin/transport', async (original) => {
  const module = await original<typeof import('../../plugins/garmin/transport')>();
  return {
    ...module,
    createGarminClient: (options: Parameters<typeof module.createGarminClient>[0]) => {
      const client = module.createGarminClient({ ...options, requestIntervalMs: 0 });
      return {
        ...client,
        downloadActivity(...args: Parameters<typeof client.downloadActivity>) {
          const pending = client.downloadActivity(...args);
          archiveQueued(args[0]);
          return pending;
        },
      };
    },
  };
});

const suppliedUrl = isolatedDatabaseUrl();
const key = 'synthetic-personal-key-never-valid';
const day = '2026-10-24';
const activityRow = (overrides: Record<string, unknown> = {}) => ({
  activityId: '9007199254740993123',
  ownerId: '555',
  activityName: 'Synthetic ride',
  activityType: { typeKey: 'road_biking' },
  startTimeGMT: `${day} 06:00:00`,
  startTimeLocal: `${day} 08:00:00`,
  duration: 3600,
  distance: 20000,
  ...overrides,
});
const token = () =>
  `synthetic.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.not-a-signature`;
const response = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

describe('durable Garmin worker with synthetic Personal API', () => {
  let activities: Record<string, unknown>[];
  let sleepRows: Record<string, unknown>[];
  let tokenFailure: number | null;
  let nextFailure: { status: number; headers?: HeadersInit } | null;
  let blockActivity: (() => Promise<Response>) | null;
  let honorActivityDates: boolean;
  let emptyHistoricalIdentity: boolean;
  let activityArchive: Buffer<ArrayBuffer>;
  let fetcher: ReturnType<typeof vi.fn>;
  const originalEncryption = process.env.ENCRYPTION_KEY;

  beforeAll(async () => {
    await closeDatabase();
    process.env.DATABASE_URL = suppliedUrl!;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    await migrate();
    await seedProviders('garmin');
  });
  beforeEach(async () => {
    await connection()`truncate activity_records.trainer_matches,activity_records.trainer_rides,race_analysis.reference_efforts, race_analysis.pacing, race_analysis.race_weather, race_analysis.review_pacing, race_analysis.courses, race_analysis.assets, activity_records.routes, host.jobs, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals, agent_bridge.planning_reads,host.grants, host.changes, host.idempotency, athlete.records, training.records, activity_records.records, garmin.coverage, garmin.scan_state, garmin.scheduler, garmin.activity_matches`;
    await connection()`delete from host.settings where key in ('garmin','garminToken','maintenance')`;
    activities = [activityRow()];
    sleepRows = [];
    tokenFailure = null;
    nextFailure = null;
    blockActivity = null;
    honorActivityDates = false;
    emptyHistoricalIdentity = false;
    activityArchive = Buffer.alloc(0);
    fetcher = vi.fn(async (input: URL | string, init: RequestInit) => {
      const url = new URL(input);
      // Fail closed: every request is intercepted, no fallback to the network exists.
      if (url.origin !== GARMIN_ORIGIN)
        throw new Error('Unexpected external origin in synthetic test');
      if (url.pathname === GARMIN_TOKEN_PATH) {
        expect(init.method).toBe('POST');
        return tokenFailure ? response('sensitive upstream body', tokenFailure) : response(token());
      }
      expect(init.method).toBe('GET');
      if (nextFailure) {
        const failure = nextFailure;
        nextFailure = null;
        return response('sensitive upstream body', failure.status, failure.headers);
      }
      if (url.pathname.includes('/activities/search/')) {
        if (blockActivity) return blockActivity();
        const start = Number(url.searchParams.get('start') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 99);
        const from = url.searchParams.get('startDate');
        const to = url.searchParams.get('endDate');
        const inRange = activities.filter((row) => {
          const date = String(row.startTimeLocal).slice(0, 10);
          return !honorActivityDates || !from || !to || (date >= from && date <= to);
        });
        return response(inRange.slice(start, start + limit));
      }
      if (url.pathname.startsWith('/download-service/files/activity/'))
        return new Response(activityArchive, {
          headers: { 'content-type': 'application/x-zip-compressed' },
        });
      if (url.pathname.includes('dailySleepSummaries')) return response(sleepRows);
      if (url.pathname.includes('/dailysummaries')) return response({ data: [] });
      if (url.pathname.includes('/hrv/')) {
        if (emptyHistoricalIdentity && url.pathname.endsWith('/2019-03-20'))
          return response({ hrvSummaries: [] });
        return response({ userProfilePk: '555', hrvSummaries: [] });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await closeDatabase();
    if (originalEncryption === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = originalEncryption;
  });

  it('edits the date on a legacy connection without rotating the key or rescheduling imports', async () => {
    await configure({ key });
    const sql = connection();
    await sql`update host.settings set value = value - 'keyExpiryDate' where key = 'garmin'`;
    const original = (await getConfiguration())!;
    const jobs = await sql`select * from host.jobs order by id`;
    const { keyGeneration, keyExpiryDate } = await status(false);
    expect(keyExpiryDate).toBeNull();
    await setKeyExpiry({ keyGeneration, keyExpiryDate: '2001-05-15' });
    expect(await getConfiguration()).toEqual({ ...original, keyExpiryDate: '2001-05-15' });
    expect(await sql`select * from host.jobs order by id`).toEqual(jobs);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(setKeyExpiry({ keyGeneration, keyExpiryDate: '2026-02-30' })).rejects.toThrow();
    // A past reminder date still permits a worker step, which must retain the saved date.
    await takeStep();
    expect(await status(false)).toMatchObject({ verified: true, keyExpiryDate: '2001-05-15' });
    await setKeyExpiry({ keyGeneration, keyExpiryDate: null });
    expect((await status(false)).keyExpiryDate).toBeNull();
  });

  it('rejects an impossible expiry date when connecting or replacing a key', async () => {
    const invalid = { key: 'synthetic-replacement', keyExpiryDate: '2026-02-30' };
    const dateError = { issues: [{ path: ['keyExpiryDate'] }] };
    await expect(configure(invalid)).rejects.toMatchObject(dateError);
    expect(await getConfiguration()).toBeNull();

    await configure({ key, keyExpiryDate: '2027-05-15' });
    const original = await getConfiguration();
    await expect(configure(invalid)).rejects.toMatchObject(dateError);
    expect(await getConfiguration()).toEqual(original);
  });

  it('saves expiry with its key, binds retries to the date and rejects edits for replaced keys', async () => {
    const input = { key, keyExpiryDate: '2027-05-15', idempotencyKey: randomUUID() };
    await configure(input);
    const original = (await getConfiguration())!;
    await configure(input);
    await expect(configure({ ...input, keyExpiryDate: null })).rejects.toMatchObject({
      code: 'idempotency_conflict',
    });
    await expect(configure({ key: 'short', keyExpiryDate: '2027-04-01' })).rejects.toThrow();
    expect(await getConfiguration()).toEqual(original);
    expect((await status(false)).keyExpiryDate).toBe(input.keyExpiryDate);
    await configure({ key: 'synthetic-replacement' });
    await expect(
      setKeyExpiry({ keyGeneration: original.generation, keyExpiryDate: input.keyExpiryDate }),
    ).rejects.toMatchObject({ code: 'STALE_REVISION' });
    const replaced = await status(false);
    expect(replaced.keyExpiryDate).toBeNull();
    await setKeyExpiry({
      keyGeneration: replaced.keyGeneration,
      keyExpiryDate: input.keyExpiryDate,
    });
    await disconnect();
    expect(await getConfiguration()).toMatchObject({ keyExpiryDate: null });
    expect(await status(false)).toMatchObject({ connected: false, keyExpiryDate: null });
    await expect(
      setKeyExpiry({ keyGeneration: replaced.keyGeneration, keyExpiryDate: input.keyExpiryDate }),
    ).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('logs the type of an unexpected import failure, not its message', async () => {
    await bootstrap();
    // A recovery task that does not parse fails outside the known Garmin errors.
    await connection()`update host.jobs set payload=payload || '{"recovery":{}}'::jsonb where plugin_id='garmin'`;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { saved } = await takeStep();
      expect(saved.status).toBe('failed');
      expect(log.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
        {
          level: 'error',
          event: 'garmin_import_failed',
          job: saved.id,
          kind: saved.kind,
          type: 'ZodError',
        },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  async function takeStep(): Promise<{ job: Job; saved: Record<string, any> }> {
    await connection()`update host.jobs set next_run_at=now() where status='queued'`;
    let job = await claimJob(randomUUID());
    while (job?.kind === 'garmin-match-activities') {
      await runGarminJob(job);
      job = await claimJob(randomUUID());
    }
    expect(job).not.toBeNull();
    await runGarminJob(job!);
    const [saved] = await connection()`select * from host.jobs where id=${job!.id}`;
    return { job: job!, saved };
  }
  async function bootstrap() {
    await configure({ key, earliestDate: '2026-10-01' });
    const cursor = createSyncCursor({
      today: day,
      earliestHealthDate: '2026-10-01',
      timeZone: 'Europe/Paris',
    });
    const config = (await getConfiguration())!;
    await connection()`update host.jobs set payload=${connection().json({ cursor, generation: config.generation })} where plugin_id='garmin'`;
    const first = await takeStep();
    expect(first.saved.payload.cursor.phase).toBe('recent-activities');
    expect((await getConfiguration())?.accountId).toBe('555');
    return first;
  }
  async function scheduleCursor(overrides: Partial<GarminSyncCursor>) {
    const config = (await getConfiguration())!;
    const cursor = {
      ...createSyncCursor({
        today: day,
        earliestHealthDate: '2026-10-01',
        accountId: '555',
        timeZone: 'Europe/Paris',
        mode: 'recent',
      }),
      ...overrides,
    };
    await transaction(async (tx) => {
      await tx`update host.jobs set status='completed' where plugin_id='garmin' and kind='garmin-recent'`;
      await enqueue(tx, 'garmin', 'garmin-recent', { cursor, generation: config.generation }, 30);
    });
  }

  it('connects without a date and defaults full history to the internal boundary', async () => {
    await configure({ key });
    expect((await getConfiguration())?.earliestDate).toBe(GARMIN_HEALTH_HISTORY_START);
    const [job] = await connection()`select id,payload from host.jobs where kind='garmin-history'`;
    expect(job.payload.cursor.earliestHealthDate).toBe(GARMIN_HEALTH_HISTORY_START);
    expect(job.payload.cursor).not.toHaveProperty('activityFrom');
    expect((await sync({ mode: 'full' })).id).toBe(job.id);
  });

  it('keeps an active history review across an unchanged recent worker rescan', async () => {
    activities = [
      activityRow(),
      activityRow({ activityId: '9007199254740993124' }),
      activityRow({ activityId: '9007199254740993125' }),
    ];
    await bootstrap();
    await takeStep();
    await takeStep();
    await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin'`;
    await connection()`update garmin.coverage set scanned_at='2024-01-01T00:00:00Z' where scanned_at is not null`;
    const { token: grantToken } = await pairAgent({
      label: 'Unchanged sync review',
      role: 'Analyse',
    });
    const first = await readHistory(grantToken, 'records', { category: 'activities', limit: 1 });
    expect(first.nextCursor).not.toBeNull();
    const input = { ...first.query, reviewToken: first.reviewToken, cursor: first.nextCursor! };
    const expected = await readHistory(grantToken, 'records', input);
    const coverageBefore = await readHistory(grantToken, 'records', {
      category: 'coverage',
      reviewToken: first.reviewToken,
    });
    await scheduleCursor({ phase: 'recent-activities' });
    for (let page = 0; page < 2; page++) {
      expect((await takeStep()).saved.status).toBe('queued');
      expect((await readHistory(grantToken, 'records', input)).records).toEqual(expected.records);
      expect(
        (
          await readHistory(grantToken, 'records', {
            category: 'coverage',
            reviewToken: first.reviewToken,
          })
        ).records,
      ).toEqual(coverageBefore.records);
    }
    expect((await coveragePage({ filter: 'all' })).rows[0].lastScannedAt).not.toBe(
      '2024-01-01T00:00:00.000Z',
    );
  });

  it('schedules recent imports at the hourly boundary and preserves active retry work', async () => {
    await configure({ key });
    await scheduleRecent();
    const [first] = await connection()`select id from host.jobs where kind='garmin-recent'`;
    const started = Date.parse('2026-10-25T12:00:00.000Z');
    await connection()`update host.jobs set status='completed',created_at=${new Date(started)} where id=${first.id}`;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started + 3_599_999);
    await scheduleRecent();
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(1);

    clock.mockReturnValue(started + 3_600_000);
    await Promise.all([scheduleRecent(), scheduleRecent()]);
    const queued =
      await connection()`select * from host.jobs where kind='garmin-recent' and status='queued'`;
    expect(queued).toHaveLength(1);
    expect(queued[0].payload.cursor.mode).toBe('recent');
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(2);

    const retryAt = new Date(started + 10_800_000);
    await connection()`update host.jobs set created_at=${new Date(started)},next_run_at=${retryAt},attempts=2,error='Synthetic throttling' where id=${queued[0].id}`;
    clock.mockReturnValue(started + 7_200_000);
    await scheduleRecent();
    const active =
      await connection()`select id,next_run_at,attempts from host.jobs where kind='garmin-recent' and status='queued'`;
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: queued[0].id, next_run_at: retryAt, attempts: 2 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps automatic imports disabled when disconnected or paused', async () => {
    await scheduleRecent();
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(0);
    await configure({ key });
    await pause({ paused: true });
    await scheduleRecent();
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(0);
    await pause({ paused: false });
    await scheduleRecent();
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(1);
    await disconnect();
    await scheduleRecent();
    expect(
      await connection()`select id from host.jobs where kind='garmin-recent' and status in ('queued','running')`,
    ).toHaveLength(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('schedules a new recent import an hour after the last one failed', async () => {
    await bootstrap();
    await scheduleRecent();
    const [failing] =
      await connection()`update host.jobs set attempts=7 where kind='garmin-recent' returning id,created_at`;
    nextFailure = { status: 503 };
    const { saved } = await takeStep();
    expect(saved).toMatchObject({ id: failing.id, status: 'failed' });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(failing.created_at.getTime() + 3_599_999);
    await scheduleRecent();
    expect(await connection()`select id from host.jobs where kind='garmin-recent'`).toHaveLength(1);

    clock.mockReturnValue(failing.created_at.getTime() + 3_600_000);
    await scheduleRecent();
    const recent =
      await connection()`select id,status,payload from host.jobs where kind='garmin-recent' order by created_at`;
    expect(recent.map((job) => [job.id, job.status])).toEqual([
      [failing.id, 'failed'],
      [expect.any(String), 'queued'],
    ]);
    expect(recent[1].payload.cursor.mode).toBe('recent');
  });

  describe('daily check for late uploads', () => {
    const activitySearchRequests = () =>
      fetcher.mock.calls
        .map(([url]) => new URL(String(url)))
        .filter((url) => url.pathname.includes('/activities/search/'));
    async function connectedWithNothingToRecover() {
      await bootstrap();
      await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin'`;
      await connection()`update garmin.scan_state set unavailable=true`;
    }

    async function runOnlyTheLateUploadCheck() {
      await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin' and kind<>'garmin-late-uploads'`;
      let saved;
      do saved = (await takeStep()).saved;
      while (saved.status !== 'completed');
    }

    it('imports an activity uploaded 12 days late, with activities requests only', async () => {
      await connectedWithNothingToRecover();
      const today = currentGarminDate('UTC');
      const uploadedLate = addDays(today, -12);
      const plannedId = await plannedRide(false, uploadedLate);
      honorActivityDates = true;
      activities = [
        activityRow({
          activityId: '4242',
          startTimeGMT: `${uploadedLate} 06:00:00`,
          startTimeLocal: `${uploadedLate} 08:00:00`,
        }),
      ];
      await connection()`update host.jobs set created_at=created_at - interval '2 hours' where kind='garmin-recent'`;
      fetcher.mockClear();
      await scheduleRecent();
      let recent;
      do recent = (await takeStep()).saved;
      while (recent.kind === 'garmin-recent' && recent.status !== 'completed');
      expect(activitySearchRequests().map((url) => url.searchParams.get('startDate'))).toEqual([
        null,
        addDays(today, -6),
      ]);
      expect((await loadWorkspace()).activities).toHaveLength(0);

      fetcher.mockClear();
      await takeStep();
      const { saved } = await takeStep();
      expect(saved).toMatchObject({ kind: 'garmin-late-uploads', status: 'completed' });
      const requests = fetcher.mock.calls.map(([url]) => new URL(String(url)));
      expect(requests.map((url) => url.pathname)).toEqual(
        Array(2).fill('/activitylist-service/activities/search/activities'),
      );
      expect(requests[0].searchParams.get('startDate')).toBe(addDays(today, -30));
      expect(requests[0].searchParams.get('endDate')).toBe(today);
      const imported = (await loadWorkspace()).activities;
      expect(imported).toHaveLength(1);
      expect(imported[0]).toMatchObject({ localDate: uploadedLate, revision: 1 });
      await matchStep();
      expect(
        (await loadWorkspace()).workouts.find((workout) => workout.id === plannedId)?.completion,
      ).toMatchObject({ source: 'garmin', linkMethod: 'automatic', performedDate: uploadedLate });
    });

    it('finds an activity recorded 30 days ago that arrived after the previous day check', async () => {
      await connectedWithNothingToRecover();
      const today = currentGarminDate('UTC');
      const recordedThirtyDaysAgo = addDays(today, -30);
      honorActivityDates = true;
      activities = [
        activityRow({
          activityId: '4343',
          startTimeGMT: `${recordedThirtyDaysAgo} 06:00:00`,
          startTimeLocal: `${recordedThirtyDaysAgo} 08:00:00`,
        }),
      ];
      await scheduleRecent();
      await runOnlyTheLateUploadCheck();
      expect((await loadWorkspace()).activities).toMatchObject([
        { localDate: recordedThirtyDaysAgo },
      ]);
    });

    it('runs for an account verified through health data that has no activities', async () => {
      activities = [];
      await connectedWithNothingToRecover();
      await connection()`update host.jobs set created_at=created_at - interval '2 hours' where kind='garmin-recent'`;
      await scheduleRecent();
      await runOnlyTheLateUploadCheck();
      const [check] =
        await connection()`select status,error from host.jobs where kind='garmin-late-uploads'`;
      expect(check).toEqual({ status: 'completed', error: null });
      expect((await getConfiguration())?.lastError).toBeNull();
      expect(
        await connection()`select stream from garmin.coverage where status='failed' and stream='identity'`,
      ).toHaveLength(0);
      expect((await loadWorkspace()).activities).toHaveLength(0);
    });

    async function replaceKeyWhileCheckIsQueued() {
      activities = [];
      await connectedWithNothingToRecover();
      await connection()`update host.jobs set created_at=created_at - interval '2 hours' where kind='garmin-recent'`;
      await scheduleRecent();
      await configure({ key: 'replacement-synthetic-personal-key' });
    }

    it('runs for a key replaced after it was queued, once another job verified that key', async () => {
      await replaceKeyWhileCheckIsQueued();
      await connection()`update host.jobs set status='paused' where kind='garmin-late-uploads'`;
      await takeStep();
      const replaced = (await getConfiguration())!;
      expect(replaced.verifiedGeneration).toBe(replaced.generation);
      await connection()`update host.jobs set status='queued' where kind='garmin-late-uploads'`;
      fetcher.mockClear();
      await runOnlyTheLateUploadCheck();
      const [check] =
        await connection()`select status,error from host.jobs where kind='garmin-late-uploads'`;
      expect(check).toEqual({ status: 'completed', error: null });
      expect((await getConfiguration())?.lastError).toBeNull();
      expect(
        fetcher.mock.calls
          .map(([url]) => new URL(String(url)).pathname)
          .filter((path) => path !== GARMIN_TOKEN_PATH),
      ).toEqual(['/activitylist-service/activities/search/activities']);
    });

    it('verifies a key replaced after it was queued through health data when it runs first', async () => {
      await replaceKeyWhileCheckIsQueued();
      expect((await getConfiguration())?.verifiedGeneration).not.toBe(
        (await getConfiguration())?.generation,
      );
      await runOnlyTheLateUploadCheck();
      const [check] =
        await connection()`select status,error from host.jobs where kind='garmin-late-uploads'`;
      expect(check).toEqual({ status: 'completed', error: null });
      const replaced = (await getConfiguration())!;
      expect(replaced).toMatchObject({ lastError: null, accountId: '555' });
      expect(replaced.verifiedGeneration).toBe(replaced.generation);
      expect(
        await connection()`select stream from garmin.coverage where status='failed' and stream='identity'`,
      ).toHaveLength(0);
    });

    it('does not duplicate or change an activity the next daily check finds again', async () => {
      await connectedWithNothingToRecover();
      const today = currentGarminDate('UTC');
      const uploadedLate = addDays(today, -12);
      activities = [
        activityRow({
          activityId: '4242',
          startTimeGMT: `${uploadedLate} 06:00:00`,
          startTimeLocal: `${uploadedLate} 08:00:00`,
        }),
      ];
      await scheduleRecent();
      await runOnlyTheLateUploadCheck();
      const imported = (await loadWorkspace()).activities;
      const changesBefore = await connection()`select id from host.changes`;
      expect(imported).toHaveLength(1);

      await connection()`update host.jobs set created_at=created_at - interval '1 day' where kind='garmin-late-uploads'`;
      await scheduleRecent();
      await runOnlyTheLateUploadCheck();
      expect(
        await connection()`select id from host.jobs where kind='garmin-late-uploads'`,
      ).toHaveLength(2);
      expect((await loadWorkspace()).activities).toEqual(imported);
      expect(await connection()`select id from host.changes`).toEqual(changesBefore);
    });

    it('queues one check per day once the account is verified, and none while paused', async () => {
      const lateChecks = () =>
        connection()`select id,status,priority from host.jobs where kind='garmin-late-uploads' order by created_at`;
      await configure({ key });
      await scheduleRecent();
      expect(await lateChecks()).toHaveLength(0);

      await connectedWithNothingToRecover();
      await Promise.all([scheduleRecent(), scheduleRecent()]);
      await scheduleRecent();
      expect(await lateChecks()).toEqual([
        { id: expect.any(String), status: 'queued', priority: 15 },
      ]);

      await connection()`update host.jobs set status='completed' where kind='garmin-late-uploads'`;
      await scheduleRecent();
      expect(await lateChecks()).toHaveLength(1);
      await connection()`update host.jobs set status='failed' where kind='garmin-late-uploads'`;
      await scheduleRecent();
      expect(await lateChecks()).toHaveLength(1);

      await connection()`update host.jobs set created_at=created_at - interval '1 day' where kind='garmin-late-uploads'`;
      await pause({ paused: true });
      await scheduleRecent();
      expect(await lateChecks()).toHaveLength(1);
      await pause({ paused: false });
      await scheduleRecent();
      expect((await lateChecks()).map((job) => job.status)).toEqual(['failed', 'queued']);

      await connection()`update host.jobs set created_at=created_at - interval '1 day' where kind='garmin-late-uploads'`;
      await scheduleRecent();
      expect(await lateChecks()).toHaveLength(2);
    });
  });

  it('waits 1, 1, 2, 4, 8, 16 then 24 hours after recent imports fail in a row', async () => {
    await configure({ key });
    const started = Date.parse('2026-10-25T12:00:00.000Z');
    const clock = vi.spyOn(Date, 'now');
    let createdAt = started;
    for (const [failures, waitHours] of [
      [1, 1],
      [2, 2],
      [3, 4],
      [4, 8],
      [5, 16],
      [6, 24],
      [7, 24],
    ]) {
      clock.mockReturnValue(createdAt);
      await scheduleRecent();
      await connection()`update host.jobs set status='failed',error='lease_expired',created_at=${new Date(createdAt)} where kind='garmin-recent' and status='queued'`;
      expect(
        await connection()`select id from host.jobs where kind='garmin-recent' and status='failed'`,
      ).toHaveLength(failures);
      clock.mockReturnValue(createdAt + waitHours * 3_600_000 - 1);
      await scheduleRecent();
      expect(
        await connection()`select id from host.jobs where kind='garmin-recent' and status='queued'`,
      ).toHaveLength(0);
      createdAt += waitHours * 3_600_000;
    }
    clock.mockReturnValue(createdAt);
    await scheduleRecent();
    await connection()`update host.jobs set status='completed',created_at=${new Date(createdAt)} where kind='garmin-recent' and status='queued'`;
    clock.mockReturnValue(createdAt + 3_600_000);
    await scheduleRecent();
    expect(
      await connection()`select id from host.jobs where kind='garmin-recent' and status='queued'`,
    ).toHaveLength(1);
  });

  it('does not reschedule a recent import while it is still running after a failure', async () => {
    await configure({ key });
    const started = Date.parse('2026-10-25T12:00:00.000Z');
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,created_at) values(${randomUUID()},'garmin','garmin-recent','failed','{}',${new Date(started)})`;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started + 3_600_000);
    await scheduleRecent();
    const running =
      await connection()`update host.jobs set status='running',lease_owner='worker',lease_until=now()+interval '3 minutes',created_at=${new Date(started + 3_600_000)} where kind='garmin-recent' and status='queued' returning id`;
    expect(running).toHaveLength(1);
    clock.mockReturnValue(started + 10 * 3_600_000);
    await Promise.all([scheduleRecent(), scheduleRecent()]);
    expect(
      await connection()`select id,status from host.jobs where kind='garmin-recent' and status<>'failed'`,
    ).toEqual([{ id: running[0]!.id, status: 'running' }]);
  });

  it.each([
    [
      'a revoked key',
      () => {
        nextFailure = { status: 401 };
        tokenFailure = 401;
      },
      "Garmin couldn't accept this key. Create or check your Personal API key, then try again.",
    ],
    [
      'another Garmin account',
      () => {
        activities = [activityRow({ ownerId: '999' })];
      },
      'This instance is already linked to another Garmin account. Use a key for the same account.',
    ],
  ])('stops recent imports after %s until the owner acts', async (_reason, fail, message) => {
    await bootstrap();
    await scheduleRecent();
    const [failing] =
      await connection()`select id,created_at from host.jobs where kind='garmin-recent'`;
    fail();
    const { saved } = await takeStep();
    expect(saved).toMatchObject({ id: failing.id, status: 'failed' });
    vi.spyOn(Date, 'now').mockReturnValue(failing.created_at.getTime() + 48 * 3_600_000);
    await scheduleRecent();
    expect(
      await connection()`select id from host.jobs where kind='garmin-recent' and id<>${failing.id}`,
    ).toHaveLength(0);
    expect(await status(false)).toMatchObject({ paused: true, status: message });
  });

  it('expands legacy history without replacing credentials or resetting progress', async () => {
    const first = await bootstrap();
    await connection()`update host.settings set value=jsonb_set(value,'{earliestDate}','"2026-01-01"'::jsonb) where key='garmin'`;
    const before = (await getConfiguration())!;
    const { saved } = await takeStep();
    const result = await sync({ mode: 'full', from: '2026-01-01' }); // stale UI field is ignored
    expect(result.id).toBe(first.job.id);
    const [after] = await connection()`select payload from host.jobs where id=${result.id}`;
    expect(after.payload.cursor).toEqual({
      ...saved.payload.cursor,
      earliestHealthDate: GARMIN_HEALTH_HISTORY_START,
    });
    expect(await getConfiguration()).toEqual({
      ...before,
      earliestDate: GARMIN_HEALTH_HISTORY_START,
    });
    expect((await loadWorkspace()).activities).toHaveLength(1);
  });

  it('starts an expanded job after a completed legacy import without touching imported data', async () => {
    await bootstrap();
    await takeStep();
    const before = await loadWorkspace();
    await connection()`update host.jobs set status='completed' where plugin_id='garmin'`;
    await connection()`update host.settings set value=jsonb_set(value,'{earliestDate}','"2026-01-01"'::jsonb) where key='garmin'`;
    const result = await sync({ mode: 'full' });
    const [job] = await connection()`select payload from host.jobs where id=${result.id}`;
    expect(job.payload.cursor).toMatchObject({
      phase: 'identity',
      earliestHealthDate: GARMIN_HEALTH_HISTORY_START,
    });
    expect(await loadWorkspace()).toEqual(before);
    await expect(sync({ mode: 'full', to: day })).rejects.toMatchObject({ code: 'invalid_range' });
  });

  it.each([false, true])(
    'does not let an in-flight response overwrite an expanded checkpoint (failure=%s)',
    async (failed) => {
      await bootstrap();
      await connection()`update host.jobs set next_run_at=now() where status='queued'`;
      const job = (await claimJob('worker-before-expansion'))!;
      let release!: (value: Response) => void;
      let requested!: () => void;
      const started = new Promise<void>((resolve) => {
        requested = resolve;
      });
      blockActivity = async () => {
        requested();
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      };
      const pending = runGarminJob(job);
      await started;
      expect((await sync({ mode: 'full' })).id).toBe(job.id);
      release(failed ? response('private upstream detail', 500) : response(activities));
      await pending;
      const [saved] =
        await connection()`select status,payload,error,lease_owner from host.jobs where id=${job.id}`;
      expect(saved).toMatchObject({ status: 'queued', error: null, lease_owner: null });
      expect(saved.payload.cursor).toEqual({
        ...job.payload.cursor,
        earliestHealthDate: GARMIN_HEALTH_HISTORY_START,
      });
      expect((await loadWorkspace()).activities).toHaveLength(0);
      expect((await getConfiguration())?.lastError).toBeNull();
    },
  );

  it('commits imported records, account binding and checkpoint together with encrypted credentials', async () => {
    await bootstrap();
    const { saved } = await takeStep();
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      externalId: '555:9007199254740993123',
      revision: 1,
      durationSeconds: 3600,
      localDate: day,
      provenance: { sourceAccountId: '555', source: 'activities' },
    });
    expect(saved.payload.cursor.activityOffset).toBe(1);
    expect(saved.status).toBe('queued');
    const stored =
      await connection()`select key,value from host.settings where key in ('garmin','garminToken')`;
    expect(JSON.stringify(stored)).not.toContain(key);
    expect(JSON.stringify(stored)).not.toContain('not-a-signature');
    expect(await status()).toMatchObject({ connected: true, verified: true });
  });

  it('refreshes a Trainer completion on Garmin correction and separates a reclassified watch activity', async () => {
    await bootstrap();
    await takeStep();
    const watch = (await loadWorkspace()).activities[0]!;
    const id = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Indoor',
            sport: 'cycling',
            schedule: { kind: 'independent', date: day },
          },
        },
      ],
    });
    const owner = { actor: 'owner' } as const;
    const enabled = await readRuntimePluginEnabled('trainer-control');
    await setPluginActivation({ id: 'trainer-control', enabled: true });
    try {
      const ride = await saveRide(
        {
          idempotencyKey: randomUUID(),
          workout: { id, expectedRevision: 1 },
          title: 'Indoor',
          startedAt: watch.startedAt,
          durationSeconds: 3550,
          partial: false,
          averagePowerWatts: 211,
          heartSamples: [],
        },
        owner,
      );
      await resolveRide(
        {
          idempotencyKey: randomUUID(),
          trainer: { id: ride.id, expectedRevision: 1 },
          watch: { id: watch.id, expectedRevision: watch.revision },
          combine: true,
        },
        owner,
      );
      const replay = async (row: ReturnType<typeof activityRow>) => {
        activities = [row];
        await scheduleCursor({ phase: 'recent-activities' });
        await takeStep();
        return loadWorkspace();
      };
      expect((await loadWorkspace()).workouts[0]?.completion).toMatchObject({
        activityId: ride.id,
        distanceMeters: 20000,
      });
      // Garmin can withdraw a measurement on a correction while retaining the activity.
      const withoutDistance = await replay(activityRow({ distance: null }));
      expect(withoutDistance.activities).toMatchObject([{ id: ride.id, distanceMeters: null }]);
      expect(withoutDistance.workouts[0]?.completion).toMatchObject({
        activityId: ride.id,
        distanceMeters: null,
        durationSeconds: 3550,
      });
      const corrected = await replay(activityRow({ distance: 22100 }));
      expect(corrected.activities).toMatchObject([
        { id: ride.id, distanceMeters: 22100, averagePowerWatts: 211 },
      ]);
      expect(corrected.workouts[0]?.completion).toMatchObject({
        activityId: ride.id,
        distanceMeters: 22100,
        durationSeconds: 3550,
      });
      const separate = await replay(activityRow({ activityType: { typeKey: 'running' } }));
      expect(separate.activities.find((a) => a.id === watch.id)).toMatchObject({
        sport: 'running',
      });
      expect(separate.workouts[0]?.completion).toMatchObject({
        activityId: ride.id,
        distanceMeters: null,
      });
    } finally {
      await setPluginActivation({ id: 'trainer-control', enabled });
    }
  });

  it('replays the same import without duplicates and refreshes linked actuals on provider correction', async () => {
    await bootstrap();
    await takeStep();
    const before = (await loadWorkspace()).activities[0];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    let state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0].revision).toBe(1);
    const workoutId = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            title: 'Planned ride',
            sport: 'cycling',
            schedule: { kind: 'independent', date: day },
          },
        },
        {
          action: 'workout.complete',
          id: workoutId,
          expectedRevision: 1,
          values: {
            status: 'partial',
            performedDate: day,
            reason: 'Fatigue',
            notes: 'Preserve this annotation',
            rpe: 7,
          },
        },
        { action: 'workout.link', id: workoutId, expectedRevision: 1, activityId: before.id },
      ],
    });
    const { token } = await pairAgent({
      label: 'Plan around ride',
      workoutDates: { from: day, to: day },
    });
    const { contextDigest } = await contextForToken(token);
    activities = [
      activityRow({
        duration: 4200,
        distance: 22000,
        trainingStressScore: 0,
        intensityFactor: 1.1,
        normPower: 230,
        activityType: { typeKey: 'gravel_cycling' },
      }),
    ];
    await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin'`;
    await sync({ mode: 'full', from: day, to: day, scope: 'activities' });
    fetcher.mockClear();
    await takeStep();
    await takeStep();
    await takeStep();
    expect(fetcher.mock.calls.every(([url]) => String(url).includes('/activities/search/'))).toBe(
      true,
    );
    state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      id: before.id,
      revision: 2,
      durationSeconds: 4200,
      trainingStressScore: 0,
      intensityFactor: 1.1,
      normalizedPowerWatts: 230,
      sportSubgroup: 'gravel_cycling',
    });
    expect(state.workouts[0].completion).toMatchObject({
      source: 'garmin',
      status: 'partial',
      reason: 'Fatigue',
      notes: 'Preserve this annotation',
      rpe: 7,
      durationSeconds: 4200,
      distanceMeters: 22000,
    });
    expect(state.workouts[0].revision).toBe(2);
    await expect(
      submitProposal(token, {
        commands: [{ action: 'plan.create', values: { title: 'Ride plan', startDate: day } }],
        summary: 'Plan around ride',
        contextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  });

  it('fills elevation loss, max heart rate and zones on an older activity through an activities refresh', async () => {
    await bootstrap();
    await takeStep();
    await connection()`update activity_records.records set data = data - 'elevationLossMeters' - 'maxHeartRateBpm' - 'heartRateZoneSeconds' where kind='activity'`;
    const before = (await loadWorkspace()).activities[0];
    expect(before).not.toHaveProperty('elevationLossMeters');
    const workoutId = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            title: 'Planned ride',
            sport: 'cycling',
            schedule: { kind: 'independent', date: day },
          },
        },
        { action: 'workout.link', id: workoutId, expectedRevision: 1, activityId: before.id },
      ],
    });
    const refreshActivities = async () => {
      await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin'`;
      await sync({ mode: 'full', from: day, to: day, scope: 'activities' });
      await takeStep();
      await takeStep();
      await takeStep();
      return loadWorkspace();
    };

    let state = await refreshActivities();
    expect(state.activities[0]).toMatchObject({
      id: before.id,
      revision: before.revision + 1,
      elevationLossMeters: null,
      maxHeartRateBpm: null,
      heartRateZoneSeconds: null,
    });
    expect(state.workouts[0].revision).toBe(1);

    activities = [
      activityRow({
        elevationLoss: 640,
        maxHR: 181,
        hrTimeInZone_1: 900,
        hrTimeInZone_2: 1800,
        hrTimeInZone_3: 700,
        hrTimeInZone_4: 200,
        hrTimeInZone_5: 0,
      }),
    ];
    state = await refreshActivities();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      id: before.id,
      revision: before.revision + 2,
      elevationLossMeters: 640,
      maxHeartRateBpm: 181,
      heartRateZoneSeconds: [900, 1800, 700, 200, 0],
    });
    expect(state.workouts[0].revision).toBe(1);

    activities = [activityRow({ duration: 4200 })];
    state = await refreshActivities();
    expect(state.workouts[0]).toMatchObject({
      revision: 2,
      completion: { durationSeconds: 4200 },
    });
  });

  it.each(['activities', 'health', 'both'] as const)(
    'rejects unbounded %s refreshes before changing recovery state or queuing work',
    async (scope) => {
      await bootstrap();
      const jobs = await connection()`select * from host.jobs order by id`;
      const scans = await connection()`select * from garmin.scan_state order by stream`;
      for (const dates of [{}, { from: day }])
        await expect(sync({ mode: 'full', scope, ...dates })).rejects.toMatchObject({
          code: 'invalid_range',
        });
      expect(await connection()`select * from host.jobs order by id`).toEqual(jobs);
      expect(await connection()`select * from garmin.scan_state order by stream`).toEqual(scans);
    },
  );

  it.each([{ stream: 'sleep' }, { scope: 'health' }])(
    'uses current health for old-period identity and credential re-verification: %j',
    async (selection) => {
      await bootstrap();
      await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null`;
      emptyHistoricalIdentity = true;
      const requested = await sync({
        mode: 'full',
        from: '2019-03-01',
        to: '2019-03-20',
        ...selection,
      });
      fetcher.mockClear();
      const first = await takeStep();
      expect(first.saved.id).toBe(requested.id);
      expect(first.saved.payload.cursor).toMatchObject({
        phase: 'recent-health',
        today: '2019-03-20',
      });
      await connection()`update host.settings set value=value || ${connection().json({ generation: randomUUID() })} where key='garmin'`;
      const second = await takeStep();
      expect(second.saved.error).toBeNull();
      expect(second.saved.payload.cursor.today).toBe('2019-03-20');
      const paths = fetcher.mock.calls.map(([url]) => new URL(String(url)));
      expect(paths.some((url) => url.pathname.includes('/activities/'))).toBe(false);
      const probes = paths.filter((url) => url.pathname.includes('/hrv/'));
      expect(probes).toHaveLength(2);
      expect(probes.every((url) => url.pathname.endsWith('/' + currentGarminDate()))).toBe(true);
      expect(
        paths.some(
          (url) =>
            url.pathname.includes('dailySleepSummaries') &&
            url.searchParams.get('endDate') === '2019-03-20',
        ),
      ).toBe(true);
    },
  );

  it.each(['activities', 'health', 'both'] as const)(
    'resumes matching %s refreshes, rejects conflicting scope and limits credential re-verification',
    async (scope) => {
      await bootstrap();
      await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null`;
      const input = { mode: 'full', from: day, to: day, scope };
      const first = await sync(input);
      expect((await sync(input)).id).toBe(first.id);
      await connection()`update host.jobs set status='disabled' where id=${first.id}`;
      expect(await sync(input)).toEqual({ id: first.id, status: 'disabled' });
      await expect(
        sync({ ...input, scope: scope === 'activities' ? 'health' : 'activities' }),
      ).rejects.toMatchObject({ code: 'import_busy' });
      await expect(sync({ ...input, stream: 'activities' })).rejects.toMatchObject({
        code: 'invalid_range',
      });
      await expect(sync({ mode: 'recent', scope })).rejects.toMatchObject({
        code: 'invalid_range',
      });
      await connection()`update host.jobs set status='queued' where id=${first.id}`;
      const { saved } = await takeStep();
      await connection()`update host.jobs set status='failed',attempts=8 where id=${first.id}`;
      expect((await sync(input)).id).toBe(first.id);
      expect(
        (await connection()`select payload from host.jobs where id=${first.id}`)[0].payload,
      ).toEqual(saved.payload);
      // A replaced generation must reverify within scope before resuming the stored data phase.
      await connection()`update host.settings set value=value || ${connection().json({ generation: randomUUID() })} where key='garmin'`;
      fetcher.mockClear();
      await takeStep();
      const paths = fetcher.mock.calls
        .map(([url]) => new URL(String(url)).pathname)
        .filter((path) => path !== GARMIN_TOKEN_PATH);
      expect(paths.length).toBeGreaterThan(0);
      if (scope === 'activities')
        expect(paths.every((path) => path.includes('/activities/search/'))).toBe(true);
      if (scope === 'health')
        expect(paths.every((path) => !path.includes('/activities/search/'))).toBe(true);
    },
  );

  it.each([200, 500])(
    'discards a %s response already in flight when reconciliation is retired',
    async (responseStatus) => {
      const first = await bootstrap();
      let release!: (response: Response) => void;
      let started!: () => void;
      const pending = new Promise<void>((resolve) => {
        started = resolve;
      });
      blockActivity = () =>
        new Promise<Response>((resolve) => {
          release = resolve;
          started();
        });
      await connection()`update host.jobs set next_run_at=now() where id=${first.job.id}`;
      const job = (await claimJob('inflight'))!;
      const running = runGarminJob(job);
      await pending;
      // Model a request dispatched by the previous handler before the retirement policy took effect.
      await connection()`update host.jobs set kind='garmin-reconcile' where id=${job.id}`;
      const configBefore = await getConfiguration();
      await scheduleRecent();
      release(response(responseStatus === 200 ? activities : 'upstream failure', responseStatus));
      await running;
      expect((await connection()`select status from host.jobs where id=${job.id}`)[0].status).toBe(
        'cancelled',
      );
      expect((await loadWorkspace()).activities).toHaveLength(0);
      expect(await connection()`select * from garmin.coverage`).toHaveLength(0);
      expect(await getConfiguration()).toEqual(configBefore);
    },
  );

  it('finds a moved unlinked activity by stable identity without reading the complete imported history', async () => {
    await bootstrap();
    await takeStep();
    const before = (await loadWorkspace()).activities[0];
    activities = [
      activityRow({
        startTimeGMT: '2026-11-04 06:00:00',
        startTimeLocal: '2026-11-04 07:00:00',
        duration: 4200,
      }),
    ];
    await scheduleCursor({
      phase: 'recent-activities',
      today: '2026-11-04',
      windowEnd: '2026-11-04',
    });
    const fullRead = vi.spyOn(recordsRepository, 'list');
    try {
      const { saved } = await takeStep();
      expect(saved.status).toBe('queued');
      expect(fullRead).not.toHaveBeenCalled();
    } finally {
      fullRead.mockRestore();
    }
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      id: before.id,
      externalId: before.externalId,
      revision: 2,
      localDate: '2026-11-04',
      durationSeconds: 4200,
    });
  });

  it('imports selected sleep metrics with null/zero distinction and stable metric identities', async () => {
    await bootstrap();
    sleepRows = [
      {
        calendarDate: day,
        sleepTimeSeconds: 28800,
        deepSleepSeconds: 0,
        lightSleepSeconds: 22000,
        remSleepSeconds: null,
        sleepScores: { overall: { value: 80 } },
      },
    ];
    await scheduleCursor({ phase: 'recent-health', healthStreamIndex: 0, windowEnd: day });
    await takeStep();
    let state = await loadWorkspace();
    expect(state.health).toHaveLength(6);
    expect(state.health.find((record) => record.metric === 'sleepDeepSeconds')?.value).toBe(0);
    expect(state.health.find((record) => record.metric === 'sleepRemSeconds')?.value).toBeNull();
    expect(new Set(state.health.map((record) => record.externalId)).size).toBe(6);
    await scheduleCursor({ phase: 'recent-health', healthStreamIndex: 0, windowEnd: day });
    await takeStep();
    state = await loadWorkspace();
    expect(state.health).toHaveLength(6);
    expect(state.health.every((record) => record.revision === 1)).toBe(true);
    expect(
      (await status()).coverage.some(
        (record) => record.stream === 'sleep' && record.status === 'partial',
      ),
    ).toBe(true);
  });

  it('keeps links through cycling subtype updates and rolls back a different main sport', async () => {
    await bootstrap();
    await takeStep();
    const activity = (await loadWorkspace()).activities[0];
    const workoutId = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            title: 'Confirmed cycling session',
            sport: 'cycling',
            sportSubgroup: 'road_biking',
            schedule: { kind: 'independent', date: day },
          },
        },
        { action: 'workout.link', id: workoutId, expectedRevision: 1, activityId: activity.id },
      ],
    });
    activities = [activityRow({ activityType: { typeKey: 'gravel_cycling' } })];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    const before = await loadWorkspace();
    expect(before.activities[0]).toMatchObject({
      id: activity.id,
      sportSubgroup: 'gravel_cycling',
    });
    expect(before.workouts[0]).toMatchObject({
      sportSubgroup: 'road_biking',
      completion: { activityId: activity.id, linkMethod: 'manual' },
    });
    activities = [activityRow({ activityType: { typeKey: 'running' } })];
    await scheduleCursor({ phase: 'recent-activities' });
    const { job, saved } = await takeStep();
    expect(saved.status).toBe('failed');
    expect(saved.payload.cursor).toEqual(job.payload.cursor);
    expect(await loadWorkspace()).toEqual(before);
    expect((await status()).lastError).toMatch(/link|validation/i);
  });

  it('commits valid neighbours with rejection diagnostics and clears them after a repaired scan', async () => {
    await bootstrap();
    activities = [
      activityRow(),
      activityRow({ activityId: '9007199254740993124', startTimeGMT: 'invalid' }),
    ];
    const { saved } = await takeStep();
    expect(saved.status).toBe('queued');
    expect(saved.payload.cursor.activityOffset).toBe(2);
    expect((await loadWorkspace()).activities).toHaveLength(1);
    const rejected = await coveragePage({ filter: 'rejected' });
    expect(rejected.rows[0]).toMatchObject({
      status: 'partial',
      scanState: 'in-progress',
      rejectedRecords: 1,
    });
    expect(rejected.rows[0].diagnostics[0].fields).toEqual(['startTimeGMT']);
    expect(JSON.stringify(rejected.rows[0].diagnostics)).not.toContain('Synthetic ride');
    await takeStep();
    expect((await coveragePage({ filter: 'rejected' })).rows[0].scanState).toBe('scanned');
    await connection()`update host.jobs set status='completed',lease_owner=null,lease_until=null where plugin_id='garmin'`;
    activities[1] = activityRow({ activityId: '9007199254740993124' });
    await sync({
      mode: 'full',
      from: rejected.rows[0].from,
      to: rejected.rows[0].to,
      stream: 'activities',
    });
    await takeStep();
    await takeStep();
    // A partial replacement does not erase the prior completed scan's diagnostics.
    expect((await coveragePage({ filter: 'rejected' })).rows[0].rejectedRecords).toBe(1);
    await takeStep();
    expect((await coveragePage({ filter: 'rejected' })).total).toBe(0);
    expect((await loadWorkspace()).activities).toHaveLength(2);
  });

  it('persists throttled retry timing without advancing the checkpoint or exposing responses', async () => {
    await bootstrap();
    nextFailure = { status: 429, headers: { 'Retry-After': '125' } };
    const started = Date.now();
    const { job, saved } = await takeStep();
    expect(saved.status).toBe('queued');
    expect(saved.attempts).toBe(1);
    expect(saved.payload.cursor).toEqual(job.payload.cursor);
    expect(new Date(saved.next_run_at).getTime()).toBeGreaterThanOrEqual(started + 124000);
    expect(saved.error).not.toContain('sensitive');
    expect((await loadWorkspace()).activities).toHaveLength(0);
  });

  it('records the exact failed sleep window and resumes it without restarting historical traversal', async () => {
    const first = await bootstrap();
    const config = (await getConfiguration())!;
    const cursor: GarminSyncCursor = {
      ...first.saved.payload.cursor,
      phase: 'history-health',
      earliestHealthDate: '2026-01-01',
      windowEnd: '2026-08-22',
      healthStreamIndex: 0,
    };
    await connection()`update host.jobs set payload=${connection().json({ cursor, generation: config.generation })} where id=${first.job.id}`;
    nextFailure = { status: 400 };
    const failed = await takeStep();
    expect(failed.saved.status).toBe('failed');
    expect(failed.saved.payload.cursor).toEqual(cursor);
    const failedCoverage =
      await connection()`select stream,start_date::text as "from",end_date::text as "to",status,missing_days,unknown_metrics from garmin.coverage`;
    expect(failedCoverage).toEqual([
      {
        stream: 'sleep',
        from: '2026-07-26',
        to: '2026-08-22',
        status: 'failed',
        missing_days: 28,
        unknown_metrics: 168,
      },
    ]);
    const sleepCall = fetcher.mock.calls.find(([url]) =>
      String(url).includes('dailySleepSummaries'),
    );
    expect(new URL(String(sleepCall?.[0])).searchParams.get('startDate')).toBe('2026-07-26');
    expect(new URL(String(sleepCall?.[0])).searchParams.get('endDate')).toBe('2026-08-22');

    // A prior matching failure must not displace the most recent saved checkpoint.
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,updated_at) values(${randomUUID()},'garmin','garmin-history','failed',${connection().json({ cursor: { ...cursor, phase: 'history-activities' }, generation: config.generation })},now()-interval '1 day')`;
    const resumed = await sync({ mode: 'full', from: '2026-01-01' });
    expect(resumed).toEqual({ id: first.job.id, status: 'queued' });
    const [queued] =
      await connection()`select payload,attempts,error from host.jobs where id=${resumed.id}`;
    expect(queued.payload.cursor).toEqual({
      ...cursor,
      earliestHealthDate: GARMIN_HEALTH_HISTORY_START,
    });
    expect(queued.attempts).toBe(0);
    expect(queued.error).toBeNull();

    // Backward compatibility: the old phase-key row must disappear on this same window's success.
    await connection()`insert into garmin.coverage(stream,start_date,end_date,status,error) values('history-health','2026-01-01','2026-08-22','failed','Synthetic legacy error')`;
    sleepRows = [
      {
        id: null,
        calendarDate: null,
        sleepTimeSeconds: null,
        sleepStartTimestampGMT: null,
        sleepEndTimestampGMT: null,
        deviceRemCapable: true,
        retro: false,
        sleepNeed: {},
        nextSleepNeed: {},
        napTimeSeconds: 0,
        dailyNapDTOS: [],
      },
      {
        calendarDate: '2026-08-22',
        sleepTimeSeconds: 28800,
        deepSleepSeconds: 0,
        lightSleepSeconds: 22000,
        remSleepSeconds: null,
        awakeSleepSeconds: 0,
        sleepScores: { overall: { value: 80 } },
      },
    ];
    const successful = await takeStep();
    expect(successful.job.id).toBe(first.job.id);
    expect(successful.saved.payload.cursor).toMatchObject({
      phase: 'history-health',
      windowEnd: '2026-08-22',
      healthStreamIndex: 1,
    });
    expect((await getConfiguration())?.lastError).toBeNull();
    const coverage =
      await connection()`select stream,start_date::text as "from",end_date::text as "to",status,records,error,missing_days,unknown_metrics from garmin.coverage`;
    expect(coverage).toEqual([
      {
        stream: 'sleep',
        from: '2026-07-26',
        to: '2026-08-22',
        status: 'partial',
        records: 6,
        error: null,
        missing_days: 27,
        unknown_metrics: 163,
      },
    ]);
    expect((await loadWorkspace()).health).toHaveLength(6);
    expect(
      (await loadWorkspace()).health.find((record) => record.metric === 'sleepRemSeconds')?.value,
    ).toBeNull();
  });

  it('reuses only the matching targeted scope and rejects a different active range', async () => {
    await bootstrap();
    await connection()`update host.jobs set status='completed' where plugin_id='garmin'`;
    const original = await sync({ mode: 'full', from: '2026-07-01', to: '2026-08-31' });
    await connection()`update host.jobs set status='failed',attempts=8,error='Synthetic exhaustion',payload=jsonb_set(payload,'{cursor,phase}','"history-health"'::jsonb) where id=${original.id}`;
    const [before] = await connection()`select payload from host.jobs where id=${original.id}`;
    const different = await sync({ mode: 'full', from: '2026-06-01', to: '2026-08-31' });
    expect(different.id).not.toBe(original.id);
    await expect(
      sync({ mode: 'full', from: '2026-07-01', to: '2026-08-31' }),
    ).rejects.toMatchObject({ code: 'import_busy' });
    await connection()`update host.jobs set status='completed' where id=${different.id}`;
    const resumed = await sync({ mode: 'full', from: '2026-07-01', to: '2026-08-31' });
    expect(resumed.id).toBe(original.id);
    expect(
      (await connection()`select payload from host.jobs where id=${original.id}`)[0].payload,
    ).toEqual(before.payload);
    expect(await sync({ mode: 'full', from: '2026-07-01', to: '2026-08-31' })).toEqual(resumed);
    await expect(
      sync({ mode: 'full', from: '2026-07-01', to: '2026-08-30' }),
    ).rejects.toMatchObject({ code: 'import_busy' });
    await expect(sync({ mode: 'full', from: '2026-07-01' })).rejects.toMatchObject({
      code: 'import_busy',
    });
  });

  it('does not resume a failed recent import whose end date belongs to an older week', async () => {
    await bootstrap();
    const config = (await getConfiguration())!;
    const staleId = randomUUID();
    const cursor = {
      ...createSyncCursor({
        today: '2020-01-10',
        earliestHealthDate: '2019-01-01',
        mode: 'recent',
        accountId: '555',
      }),
      phase: 'recent-health',
    };
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload) values(${staleId},'garmin','garmin-recent','failed',${connection().json({ cursor, generation: config.generation })})`;
    const fresh = await sync({ mode: 'recent', from: '2019-01-01' });
    expect(fresh.id).not.toBe(staleId);
    expect((await connection()`select status from host.jobs where id=${staleId}`)[0].status).toBe(
      'failed',
    );
    expect(
      (await connection()`select payload from host.jobs where id=${fresh.id}`)[0].payload.cursor
        .today,
    ).not.toBe('2020-01-10');
  });

  it('removes credentials while retaining history, then blocks a replacement key for another account', async () => {
    await bootstrap();
    await takeStep();
    const initial = (await loadWorkspace()).activities;
    await disconnect();
    expect((await status()).connected).toBe(false);
    expect(
      await connection()`select value from host.settings where key='garminToken'`,
    ).toHaveLength(0);
    expect((await loadWorkspace()).activities).toEqual(initial);
    activities = [activityRow({ ownerId: '999' })];
    await configure({ key: 'different-synthetic-personal-key', earliestDate: '2026-10-01' });
    await takeStep();
    expect((await getConfiguration())?.paused).toBe(true);
    expect((await getConfiguration())?.accountId).toBe('555');
    expect((await loadWorkspace()).activities).toEqual(initial);
  });

  it('rejects expired/revoked credentials while preserving durable imported data', async () => {
    await bootstrap();
    await takeStep();
    const initial = (await loadWorkspace()).activities;
    tokenFailure = 401;
    await configure({ key: 'revoked-synthetic-personal-key', earliestDate: '2026-10-01' });
    await takeStep();
    expect((await getConfiguration())?.paused).toBe(true);
    expect((await loadWorkspace()).activities).toEqual(initial);
    expect((await status()).lastError).not.toContain('sensitive');
  });

  it('removes a legacy cutoff on key replacement while preserving the active checkpoint', async () => {
    await bootstrap();
    await takeStep();
    const [before] =
      await connection()`select id,payload from host.jobs where kind='garmin-history' and status='queued'`;
    expect(before.payload.cursor.activityOffset).toBe(1);
    await configure({ key: 'replacement-synthetic-personal-key', earliestDate: '2020-01-01' });
    const [after] =
      await connection()`select id,payload from host.jobs where kind='garmin-history' and status='queued'`;
    expect(after.id).toBe(before.id);
    expect(after.payload.cursor.activityOffset).toBe(1);
    expect(after.payload.cursor.earliestHealthDate).toBe(GARMIN_HEALTH_HISTORY_START);
    expect((await loadWorkspace()).activities).toHaveLength(1);
  });

  it('discards a successful response after losing the worker lease', async () => {
    await bootstrap();
    await connection()`update host.jobs set next_run_at=now() where status='queued'`;
    const job = (await claimJob('worker-old'))!;
    let release!: (response: Response) => void;
    let requested!: () => void;
    const started = new Promise<void>((resolve) => {
      requested = resolve;
    });
    blockActivity = async () => {
      requested();
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    const running = runGarminJob(job);
    await started;
    await connection()`update host.jobs set lease_owner='worker-new' where id=${job.id}`;
    release(response(activities));
    await running;
    expect((await loadWorkspace()).activities).toHaveLength(0);
    const [saved] = await connection()`select * from host.jobs where id=${job.id}`;
    expect(saved.lease_owner).toBe('worker-new');
    expect(saved.payload.cursor).toEqual(job.payload.cursor);
  });

  it('discards a failed response after losing the worker lease without changing connection status', async () => {
    await bootstrap();
    await connection()`update host.jobs set next_run_at=now() where status='queued'`;
    const job = (await claimJob('worker-old'))!;
    let release!: (response: Response) => void;
    let requested!: () => void;
    const started = new Promise<void>((resolve) => {
      requested = resolve;
    });
    blockActivity = async () => {
      requested();
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    const running = runGarminJob(job);
    await started;
    await connection()`update host.jobs set lease_owner='worker-new' where id=${job.id}`;
    release(response('sensitive failed response', 500));
    await running;
    expect((await getConfiguration())?.lastError).toBeNull();
    expect(await connection()`select * from garmin.coverage where status='failed'`).toHaveLength(0);
    const [saved] = await connection()`select * from host.jobs where id=${job.id}`;
    expect(saved.lease_owner).toBe('worker-new');
  });
  it('keeps old failed coverage discoverable and counts unavailable windows truthfully', async () => {
    await configure({ key });
    const sql = connection();
    await sql`update host.settings set value=value || jsonb_build_object('verifiedGeneration',value->>'generation') where key='garmin'`;
    await sql`insert into garmin.coverage(stream,start_date,end_date,status) values ('history-health','2001-01-01','2001-01-28','failed'),('sleep','2001-02-01','2001-02-28','unavailable')`;
    await sql`insert into garmin.coverage(stream,start_date,end_date,status) select 'history-health','2025-01-01'::date+day,'2025-01-01'::date+day,'no-data' from generate_series(0,300) day`;
    const result = await status();
    expect(result.coverageSummary).toMatchObject({ windows: 303, failed: 1, unavailable: 1 });
    expect(result.status).toContain('needs attention');
    expect(result.coverage.some((row) => row.status === 'failed')).toBe(false);
    expect(await coveragePage({ filter: 'failed' })).toMatchObject({
      total: 1,
      rows: [{ from: '2001-01-01', status: 'failed' }],
    });
    expect((await coveragePage({ filter: 'all', offset: 300 })).rows).toHaveLength(3);
    await expect(coveragePage({ offset: -1 })).rejects.toThrow();
  });

  it('persists repeated worker failure and clears it only after a successful iteration', async () => {
    const id = randomUUID();
    await workerHeartbeat(id);
    await workerFailure(id);
    await workerFailure(id);
    const [failed] = await connection()`select value from host.settings where key='worker'`;
    expect(failed.value).toMatchObject({ state: 'failed', consecutiveFailures: 2 });
    expect(failed.value.lastSuccess).toBeTruthy();
    await workerHeartbeat(id);
    const [healthy] = await connection()`select value from host.settings where key='worker'`;
    expect(healthy.value).toMatchObject({ state: 'healthy', consecutiveFailures: 0 });
    await connection()`delete from host.settings where key='worker'`;
  });
  async function plannedRide(manual = false, date = day) {
    const id = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Matching ride',
            sport: 'cycling',
            schedule: { kind: 'independent', date },
            durationSeconds: 4000,
          },
        },
      ],
    });
    if (manual)
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.complete',
            id,
            expectedRevision: 1,
            values: {
              status: 'partial',
              performedDate: date,
              durationSeconds: 2400,
              distanceMeters: 15000,
              rpe: 6,
              reason: 'Shortened',
              notes: 'Keep my notes',
            },
          },
        ],
      });
    return id;
  }
  async function matchStep() {
    const job = await claimJob(randomUUID());
    expect(job?.kind).toBe('garmin-match-activities');
    await runGarminJob(job!);
    return job!;
  }
  const owner = { actor: 'owner' } as const;
  async function recordTrainer(id: string) {
    const wasEnabled = await readRuntimePluginEnabled('trainer-control');
    await setPluginActivation({ id: 'trainer-control', enabled: true });
    try {
      return await saveRide(
        {
          idempotencyKey: randomUUID(),
          workout: { id, expectedRevision: 1 },
          title: 'Indoor test',
          startedAt: day + 'T06:00:00Z',
          durationSeconds: 3600,
          partial: false,
          averagePowerWatts: 210,
          heartSamples: [],
        },
        owner,
      );
    } finally {
      await setPluginActivation({ id: 'trainer-control', enabled: wasEnabled });
    }
  }

  it.each(['trainer', 'garmin'] as const)(
    'automatically combines one ride with %s first and remembers Undo',
    async (first) => {
      await bootstrap();
      const id = await plannedRide(first === 'garmin');
      if (first === 'trainer') expect((await recordTrainer(id)).link).toBe('linked');
      await takeStep();
      expect(await rideLinkNotices({}, owner)).toEqual([]);
      await takeStep();
      await matchStep();
      if (first === 'garmin') expect((await recordTrainer(id)).link).toBe('linked');
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(1);
      expect(state.activities[0]).toMatchObject({
        provider: 'trainer',
        distanceMeters: 20000,
        averagePowerWatts: 210,
      });
      const [notice] = await rideLinkNotices({}, owner);
      expect(notice).toMatchObject({ original: first, workout: { id } });
      expect(state.workouts[0]?.completion).toMatchObject({
        source: 'trainer',
        activityId: notice!.trainer.id,
        distanceMeters: 20000,
      });
      if (first === 'garmin') {
        expect(state.workouts[0]?.completion).toMatchObject({ notes: 'Keep my notes', rpe: 6 });
        await dismissRideLink({ noticeId: notice!.noticeId, idempotencyKey: randomUUID() }, owner);
        expect(await rideLinkNotices({}, owner)).toEqual([]);
        expect((await rideSources({ workout: notice!.workout }, owner)).choices).toMatchObject([
          { original: 'garmin', state: 'linked' },
        ]);
      }
      const { workout, trainer, garmin } = notice!;
      const undo = {
        workout,
        trainer,
        garmin,
        expectedState: 'linked',
        action: first === 'trainer' ? 'remove-garmin' : 'remove-trainer',
        idempotencyKey: randomUUID(),
      };
      await changeRideSources(undo, owner);
      await changeRideSources(undo, owner);
      expect(await rideLinkNotices({}, owner)).toEqual([]);
      const after = await loadWorkspace();
      expect(after.activities).toHaveLength(2);
      expect(after.workouts[0]?.completion).toMatchObject({
        source: first,
        activityId: notice![first].id,
        linkMethod: 'automatic',
        distanceMeters: first === 'trainer' ? null : 20000,
      });
      if (first === 'garmin')
        expect(after.workouts[0]?.completion).toMatchObject({ notes: 'Keep my notes', rpe: 6 });
      await transaction((tx) => pairImportedGarminRides(tx, day, [garmin.id]));
      activities = [activityRow({ duration: 3650 })];
      await scheduleCursor({ phase: 'recent-activities' });
      await takeStep();
      await takeStep();
      expect((await loadWorkspace()).activities).toHaveLength(2);
      expect(
        (
          await rideSources(
            { workout: { id, expectedRevision: (await loadWorkspace()).workouts[0]!.revision } },
            owner,
          )
        ).choices[0]?.state,
      ).toBe('separate');
    },
  );

  it('protects Garmin-first Undo from another watch even after dismissal', async () => {
    await bootstrap();
    const id = await plannedRide(true);
    await takeStep();
    await takeStep();
    await matchStep();
    await recordTrainer(id);
    const [notice] = await rideLinkNotices({}, owner);
    const { workout, trainer, garmin, noticeId } = notice!;
    await dismissRideLink({ noticeId, idempotencyKey: randomUUID() }, owner);
    const apple = {
      ...(await loadWorkspace()).activities[0]!,
      provider: 'apple-health' as const,
      id: randomUUID(),
      externalId: 'another-watch',
      revision: 1,
    };
    await transaction((tx) => recordsRepository.save('activity', apple, tx));
    expect(await rideMatches({ from: day, to: day }, owner)).toEqual([]);
    await expect(
      resolveRide(
        {
          trainer,
          watch: { id: apple.id, expectedRevision: 1 },
          combine: true,
          idempotencyKey: randomUUID(),
        },
        owner,
      ),
    ).rejects.toMatchObject({ code: 'ALREADY_LINKED' });
    expect((await rideSources({ workout }, owner)).choices[0]?.canKeepGarmin).toBe(true);
    await changeRideSources(
      {
        workout,
        trainer,
        garmin,
        expectedState: 'linked',
        action: 'remove-trainer',
        idempotencyKey: randomUUID(),
      },
      owner,
    );
    const after = await loadWorkspace();
    expect(after.workouts[0]?.completion).toMatchObject({
      activityId: garmin.id,
      source: 'garmin',
      notes: 'Keep my notes',
    });
    expect(after.activities).toHaveLength(3);
    expect(
      (await rideMatches({ from: day, to: day }, owner)).some((pair) => pair.watch.id === apple.id),
    ).toBe(true);
  });

  it('holds ambiguous duplicates on separate pages for review even with another cycling workout', async () => {
    await bootstrap();
    const id = await plannedRide();
    await recordTrainer(id);
    const other = await plannedRide();
    let page = 0;
    blockActivity = async () =>
      response(page < 2 ? [activityRow({ activityId: String(301 + page++) })] : []);
    await takeStep();
    await takeStep();
    await takeStep();
    await matchStep();
    expect(await rideLinkNotices({}, owner)).toEqual([]);
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(3);
    expect(state.workouts.find((w) => w.id === other)?.completion).toBeNull();
    expect(state.workouts.find((w) => w.id === id)?.completion?.source).toBe('trainer');
  });

  it('does not assign a near miss to another workout on the same day', async () => {
    await bootstrap();
    const id = await plannedRide();
    await recordTrainer(id);
    const other = await plannedRide();
    activities = [activityRow({ duration: 3200 })];
    await takeStep();
    await takeStep();
    await matchStep();
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(2);
    expect(state.workouts.find((w) => w.id === other)?.completion).toBeNull();
    expect(await rideLinkNotices({}, owner)).toEqual([]);
  });

  it('respects a Keep separate decision while matching is pending', async () => {
    await bootstrap();
    const id = await plannedRide();
    const ride = await recordTrainer(id);
    const other = await plannedRide();
    await takeStep();
    const current = await loadWorkspace();
    const w = current.workouts.find((item) => item.id === id)!;
    const watch = current.activities.find((a) => a.provider === 'garmin')!;
    await changeRideSources(
      {
        workout: { id, expectedRevision: w.revision },
        trainer: { id: ride.id, expectedRevision: 1 },
        garmin: { id: watch.id, expectedRevision: 1 },
        expectedState: 'suggested',
        action: 'keep-separate',
        idempotencyKey: randomUUID(),
      },
      owner,
    );
    await takeStep();
    await matchStep();
    const after = await loadWorkspace();
    expect(after.activities).toHaveLength(2);
    expect(after.workouts.find((item) => item.id === other)?.completion?.activityId).toBe(watch.id);
    expect(await rideLinkNotices({}, owner)).toEqual([]);
  });

  it('matches newly discovered older sessions during initial history, without reenrolling stored rows', async () => {
    await bootstrap();
    const date = '2015-04-12'; // Older than both the recent window and the health-history boundary.
    const id = await plannedRide(false, date);
    activities = [];
    await takeStep();
    for (const _stream of HEALTH_STREAMS) await takeStep();
    const [history] = await connection()`select payload from host.jobs where kind='garmin-history'`;
    expect(history.payload.cursor).toMatchObject({ mode: 'initial', phase: 'history-activities' });
    activities = [
      activityRow({ startTimeGMT: `${date} 06:00:00`, startTimeLocal: `${date} 08:00:00` }),
    ];
    await takeStep();
    expect(await connection()`select phase,ready from garmin.activity_matches`).toEqual([
      { phase: 'history-activities', ready: false },
    ]);
    expect((await loadWorkspace()).workouts.find((w) => w.id === id)?.completion).toBeNull();
    await takeStep();
    await matchStep();
    expect((await loadWorkspace()).workouts.find((w) => w.id === id)?.completion).toMatchObject({
      source: 'garmin',
      linkMethod: 'automatic',
      performedDate: date,
    });
    const [audit] = await connection()`select id from host.changes where actor='system'`;
    await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
    activities[0]!.duration = 3700;
    await scheduleCursor({ mode: 'initial', phase: 'history-activities' });
    await takeStep();
    await takeStep();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(0);
    const state = await loadWorkspace();
    expect(state.workouts.find((w) => w.id === id)?.completion).toBeNull();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]?.durationSeconds).toBe(3700);
    expect(await connection()`select id from host.changes where actor='system'`).toHaveLength(1);
  });
  it('links a new generic run to a Road run only once, after the scan closes', async () => {
    await bootstrap();
    activities = [activityRow({ activityType: { typeKey: 'running' } })];
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            title: 'Road run',
            sport: 'running',
            sportSubgroup: 'street_running',
            schedule: { kind: 'independent', date: day },
          },
        },
      ],
    });
    await takeStep();
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    await takeStep();
    await matchStep();
    const state = await loadWorkspace();
    expect(state.activities).toMatchObject([{ sport: 'running', sportSubgroup: null }]);
    expect(state.workouts).toMatchObject([
      {
        sportSubgroup: 'street_running',
        completion: {
          source: 'garmin',
          activityId: state.activities[0]!.id,
          linkMethod: 'automatic',
        },
      },
    ]);
    expect(await connection()`select id from host.changes where actor='system'`).toHaveLength(1);
  });
  it('links only after pagination closes, audits independently, and restores manual values on undo', async () => {
    await bootstrap();
    const id = await plannedRide(true);
    await takeStep();
    expect((await loadWorkspace()).workouts.find((w) => w.id === id)?.completion?.source).toBe(
      'manual',
    );
    await takeStep();
    const job = await matchStep();
    const state = await loadWorkspace();
    expect(state.workouts[0]?.completion).toMatchObject({
      source: 'garmin',
      linkMethod: 'automatic',
      status: 'partial',
      durationSeconds: 3600,
      distanceMeters: 20000,
      rpe: 6,
      reason: 'Shortened',
      notes: 'Keep my notes',
    });
    const [audit] = await connection()`select * from host.changes where actor='system'`;
    expect(audit.changes).toHaveLength(1);
    expect(audit.changes[0].entity).toBe('workout');
    await runGarminJob(job); // stale duplicate claim cannot repeat the mutation
    expect(await connection()`select id from host.changes where actor='system'`).toHaveLength(1);
    await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).workouts[0]?.completion).toMatchObject({
      source: 'manual',
      durationSeconds: 2400,
      notes: 'Keep my notes',
    });
    expect((await loadWorkspace()).activities).toHaveLength(1);
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    await takeStep();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(0);
    expect((await loadWorkspace()).workouts[0]?.completion?.source).toBe('manual');
  });
  it('keeps two same-day sessions on separate provider pages ambiguous, across worker restart', async () => {
    await bootstrap();
    await plannedRide();
    let page = 0;
    blockActivity = async () =>
      response(page < 2 ? [activityRow({ activityId: String(700 + page++) })] : []);
    await takeStep();
    await closeDatabase(); // staging and cursor survive a new connection/worker
    await takeStep();
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    await takeStep();
    await matchStep();
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(0);
  });
  it('resolves an unresolved Garmin Other when the athlete explicitly chooses Other', async () => {
    activities = [
      activityRow({ activityType: { typeKey: 'other', typeId: 999, parentTypeId: 17 } }),
    ];
    await bootstrap();
    await takeStep();
    const original = (await loadWorkspace()).activities[0]!;
    const other = { sport: 'other', sportSubgroup: null };
    expect(original).toMatchObject({ ...other, sportResolution: 'unresolved' });
    const edit = await setActivitySport({
      id: original.id,
      expectedRevision: original.revision,
      selection: other,
      idempotencyKey: randomUUID(),
    });
    expect(edit.revision).toBe(original.revision + 1);
    expect((await loadWorkspace()).activities[0]).toMatchObject({
      ...other,
      sportResolution: 'resolved',
      importedSport: { ...other, sportResolution: 'unresolved' },
    });
    expect(
      await setActivitySport({
        id: original.id,
        expectedRevision: edit.revision,
        selection: other,
        idempotencyKey: randomUUID(),
      }),
    ).toEqual(edit);
    await setActivitySport({
      id: original.id,
      expectedRevision: edit.revision,
      selection: null,
      idempotencyKey: randomUUID(),
    });
    expect((await loadWorkspace()).activities[0]).toEqual({
      ...original,
      revision: edit.revision + 1,
    });
  });

  it('honors a ski tour correction during a pending Garmin match and merges later provider facts', async () => {
    const selection = { sport: 'winter_sports', sportSubgroup: 'backcountry_skiing' };
    const hike = activityRow({
      activityType: { typeKey: 'hiking', typeId: 3, parentTypeId: 17 },
      activityName: 'North ridge',
      duration: 7200,
    });
    activities = [hike];
    await bootstrap();
    const workoutId = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            sport: 'winter_sports',
            title: 'Winter outing',
            schedule: { kind: 'independent', date: day },
          },
        },
      ],
    });
    await takeStep();
    const { id } = (await loadWorkspace()).activities[0]!;
    await setActivitySport({ id, expectedRevision: 1, selection, idempotencyKey: randomUUID() });
    await takeStep();
    await matchStep();
    const state = await loadWorkspace();
    expect(state.workouts[0]?.completion).toBeNull();
    expect(state.activities[0]).toMatchObject({
      id,
      revision: 2,
      title: 'North ridge',
      ...selection,
      garminActivityType: { typeKey: 'hiking', typeId: '3', parentTypeId: '17' },
      importedSport: { sport: 'hiking' },
    });
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [{ action: 'workout.link', id: workoutId, expectedRevision: 1, activityId: id }],
    });
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    expect((await loadWorkspace()).activities[0]?.revision).toBe(2);
    activities = [
      {
        ...hike,
        activityName: 'North ridge traverse',
        activityType: { typeKey: 'backcountry_skiing', typeId: 203, parentTypeId: 165 },
        duration: 7300,
      },
    ];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    const updated = await loadWorkspace();
    expect(updated.activities).toHaveLength(1);
    expect(updated.activities[0]).toMatchObject({
      id,
      title: 'North ridge traverse',
      revision: 3,
      ...selection,
      importedSport: selection,
      garminActivityType: { typeKey: 'backcountry_skiing', typeId: '203', parentTypeId: '165' },
    });
    expect(updated.workouts[0]?.completion).toMatchObject({
      activityId: id,
      durationSeconds: 7300,
    });
    await setActivitySport({
      id,
      expectedRevision: 3,
      selection,
      idempotencyKey: randomUUID(),
    });
    const reset = await loadWorkspace();
    expect(reset.activities[0]).toMatchObject({ id, ...selection, revision: 4 });
    expect(reset.activities[0]).not.toHaveProperty('importedSport');
    expect(reset.workouts[0]).toEqual(updated.workouts[0]);
  });

  it('discards rejected scans and cancelled imports without speculative links', async () => {
    await bootstrap();
    await plannedRide();
    activities.push(activityRow({ activityId: '901', startTimeGMT: 'invalid' }));
    await takeStep();
    await takeStep();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(0);
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    activities = [activityRow({ activityId: '902' })];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(1);
    await disconnect();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(0);
  });
  it('retains eligibility across an import failure and pause, and never relinks an explicit unlink', async () => {
    await bootstrap();
    const id = await plannedRide();
    await takeStep();
    nextFailure = { status: 503 };
    await takeStep();
    expect(await connection()`select * from garmin.activity_matches`).toHaveLength(1);
    await pause({ paused: true });
    await pause({ paused: false });
    await takeStep();
    await matchStep();
    activities = [activityRow({ duration: 3700 })];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    await takeStep();
    const linked = (await loadWorkspace()).workouts.find((w) => w.id === id)!;
    expect(linked.completion).toMatchObject({ linkMethod: 'automatic', durationSeconds: 3700 });
    expect(await connection()`select id from host.changes where actor='system'`).toHaveLength(1);
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [{ action: 'workout.unlink', id, expectedRevision: linked.revision }],
    });
    activities = [activityRow({ duration: 3900 })];
    await scheduleCursor({ phase: 'recent-activities' });
    await takeStep();
    await takeStep();
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    expect((await loadWorkspace()).activities[0]?.durationSeconds).toBe(3900);
  });
  it.each(['unlink', 'undo'] as const)(
    'honors manual %s across a delayed scan and worker restart',
    async (action) => {
      await bootstrap();
      const id = await plannedRide();
      await takeStep();
      const activity = (await loadWorkspace()).activities[0]!;
      const linked = await mutate({
        idempotencyKey: randomUUID(),
        commands: [{ action: 'workout.link', id, expectedRevision: 1, activityId: activity.id }],
      });
      if (action === 'undo') await undoChange({ id: linked.id, idempotencyKey: randomUUID() });
      else
        await mutate({
          idempotencyKey: randomUUID(),
          commands: [{ action: 'workout.unlink', id, expectedRevision: 2 }],
        });
      // Simulate a long pause. Matching must retain the importing job's original lower bound,
      // not its latest update time, matching job creation, or an arbitrary recent-history cutoff.
      await connection()`update host.jobs set created_at=now()-interval '31 days' where kind='garmin-history'`;
      await connection()`update host.changes set created_at=now()-interval '30 days'`;
      await closeDatabase();
      await takeStep();
      await matchStep();
      expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
      expect(await connection()`select id from host.changes where actor='system'`).toHaveLength(0);
    },
  );
  describe('race activity archive', () => {
    const routeRequests = () =>
      fetcher.mock.calls
        .map(([input]) => new URL(input))
        .filter((url) => url.pathname.startsWith('/download-service/'));

    it.each([true, undefined])(
      'imports only on confirmation and reuses GPS while paused after a refresh (hint %s)',
      async (hint) => {
        const raceId = randomUUID();
        const date = '2024-06-02';
        await mutate({
          idempotencyKey: randomUUID(),
          commands: [
            {
              action: 'event.create',
              values: { id: raceId, title: 'Synthetic race', kind: 'race', date },
            },
          ],
        });
        activities = [
          activityRow({
            activityType: { typeKey: 'running' },
            hasPolyline: hint,
            startTimeGMT: date + ' 06:00:00',
            startTimeLocal: date + ' 08:00:00',
          }),
        ];
        await bootstrap();
        await takeStep();
        const [run] = (await loadWorkspace()).activities;
        expect(run).toMatchObject({
          externalId: '555:9007199254740993123',
        });
        expect(run?.garminRouteAvailable).toBe(hint);
        const attempt = hint ? 'provider' : 'tryGarmin';
        const confirm = async () => {
          const [row] = await ownerMatches({ raceIds: [raceId] });
          return saveMatches({
            idempotencyKey: randomUUID(),
            commands: [
              {
                action: 'raceLink.set',
                operation: row!.activityId ? 'relink' : 'link',
                raceId,
                matchDigest: row!.matchDigest,
                expectedRaceRevision: row!.expectedRaceRevision,
                expectedLinkRevision: row!.expectedLinkRevision,
                activityId: run!.id,
                expectedActivityRevision: row!.candidates[0]!.revision,
                route: row!.candidates[0]!.garminGps!.action!,
              },
            ],
          });
        };
        expect(await ownerMatches({ raceIds: [raceId] })).toMatchObject([
          {
            candidates: [
              {
                id: run!.id,
                routeAvailable: !!hint,
                garminGps: { action: attempt, evidence: hint ? 'hint' : 'unknown' },
              },
            ],
          },
        ]);
        expect(routeRequests()).toHaveLength(0);
        expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(0);
        await configure({ key: 'synthetic-replacement-key' });
        await connection()`update host.settings set value = jsonb_set(value, '{verifiedGeneration}', value->'generation') where key='garmin'`;
        await connection()`delete from host.settings where key='garminToken'`;
        activityArchive = activityZip(outdoorFit());
        fetcher.mockClear();
        const result = await confirm();
        expect(fetcher.mock.calls.map(([input]) => new URL(input).pathname)).toEqual([
          GARMIN_TOKEN_PATH,
          '/download-service/files/activity/9007199254740993123',
        ]);
        expect(routeRequests()[0]!.search).toBe('');
        expect(
          await connection()`select key from host.settings where key='garminToken'`,
        ).toHaveLength(1);
        const saved = await connection()`select activity_id,gpx from activity_records.routes`;
        expect(saved).toHaveLength(1);
        expect(saved[0]!.activity_id).toBe(run!.id);
        expect(saved[0]!.gpx.match(/<trkpt /g)).toHaveLength(30);
        const asset = await transaction((tx) => readRecordedAsset(raceId, tx));
        expect(asset!.analysis.pointCount).toBe(30);
        expect(asset!.analysis.distanceMeters).toBeCloseTo(3225, -1);
        await undoChange({ id: result.id, idempotencyKey: randomUUID() });
        activities = [
          activityRow({
            activityType: { typeKey: 'running' },
            startTimeGMT: date + ' 06:00:00',
            startTimeLocal: date + ' 08:00:00',
          }),
        ];
        await scheduleCursor({ phase: 'recent-activities' });
        await takeStep();
        expect((await loadWorkspace()).activities[0]!.garminRouteAvailable).toBeUndefined();
        await pause({ paused: true });
        expect(await ownerMatches({ raceIds: [raceId] })).toMatchObject([
          {
            candidates: [
              {
                id: run!.id,
                routeAvailable: true,
                garminGps: { action: 'provider', evidence: 'cached', availability: 'local' },
              },
            ],
          },
        ]);
        await confirm();
        expect(routeRequests()).toHaveLength(1);
        expect(await connection()`select activity_id,gpx from activity_records.routes`).toEqual(
          saved,
        );
      },
    );

    async function proposedDownload() {
      const raceId = randomUUID();
      const date = '2024-06-02';
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'event.create',
            values: { id: raceId, title: 'Queued race', kind: 'race', date },
          },
          {
            action: 'racePlan.create',
            values: { eventId: raceId, courseId: null, startTime: '07:00' },
          },
        ],
      });
      activities = [
        activityRow({
          activityType: { typeKey: 'running' },
          hasPolyline: true,
          startTimeGMT: date + ' 06:00:00',
          startTimeLocal: date + ' 08:00:00',
        }),
      ];
      await bootstrap();
      await takeStep();
      const { token, grant } = await pairAgent({
        label: 'Synthetic race archive',
        pastRaces: { from: date, to: date, raceIds: [raceId] },
      });
      const { races, contextDigest } = await raceMatchesForToken(token);
      const row = races[0]!;
      const candidate = row.candidates[0]!;
      const { id, digest } = await submitProposal(token, {
        contextDigest,
        summary: 'Save a confirmed GPS recording',
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'raceLink.set',
            operation: 'link',
            raceId,
            route: 'provider',
            expectedRaceRevision: row.expectedRaceRevision,
            expectedLinkRevision: row.expectedLinkRevision,
            activityId: candidate.id,
            expectedActivityRevision: candidate.revision,
            matchDigest: row.matchDigest,
          },
        ],
      });
      const review = await reviewProposal({ id, digest });
      expect(review.conflicts).toEqual([]);
      fetcher.mockClear();
      archiveQueued.mockClear();
      return {
        grant,
        confirm: () =>
          applyProposal({
            id,
            digest,
            idempotencyKey: randomUUID(),
            reviewedContextDigest: review.currentContextDigest,
          }),
      };
    }

    it.each(['expiry', 'revocation', 'pause'])(
      'does not send an archive request after %s in the queue',
      async (reason) => {
        const { grant, confirm } = await proposedDownload();
        let release!: () => void;
        const stalled = new Promise<Response>((resolve) => {
          release = () => resolve(new Response(null, { status: 204 }));
        });
        fetcher.mockReturnValueOnce(stalled);
        const blocker = downloadGarminRaceFile('555:1');
        await vi.waitFor(() => expect(routeRequests()).toHaveLength(1));
        const queued = confirm();
        try {
          await vi.waitFor(() => expect(archiveQueued).toHaveBeenCalledWith('9007199254740993123'));
          if (reason === 'revocation') await revokeGrant({ id: grant.id });
          else if (reason === 'pause') await pause({ paused: true });
          else
            await connection()`update host.grants set expires_at=clock_timestamp() where id=${grant.id}`;
        } finally {
          release();
        }
        await expect(queued).rejects.toMatchObject(
          reason === 'pause'
            ? { code: 'stale_context', status: 409 }
            : { code: 'invalid_grant', status: 403 },
        );
        await expect(blocker).resolves.toBeNull();
        expect(routeRequests().map((url) => url.pathname)).toEqual([
          '/download-service/files/activity/1',
        ]);
        expect((await loadWorkspace()).raceLinks).toEqual([]);
        expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(0);
      },
    );

    it('dispatches the retry and saves once when approval remains live', async () => {
      const { confirm } = await proposedDownload();
      activityArchive = activityZip(outdoorFit());
      nextFailure = { status: 401 };
      await confirm();
      expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
        '/download-service/files/activity/9007199254740993123',
        GARMIN_TOKEN_PATH,
        '/download-service/files/activity/9007199254740993123',
      ]);
      expect((await loadWorkspace()).raceLinks).toHaveLength(1);
      expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(1);
    });

    it('checks consent again after a token exchange and before retrying a rejected archive', async () => {
      const { grant, confirm } = await proposedDownload();
      fetcher.mockResolvedValueOnce(response('expired', 401)).mockImplementationOnce(async () => {
        await revokeGrant({ id: grant.id });
        return response(token());
      });
      await expect(confirm()).rejects.toMatchObject({ code: 'invalid_grant', status: 403 });
      expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
        '/download-service/files/activity/9007199254740993123',
        GARMIN_TOKEN_PATH,
      ]);
      expect((await loadWorkspace()).raceLinks).toEqual([]);
    });

    it('refuses a replacement key until the worker has verified it against the account', async () => {
      await bootstrap();
      await configure({ key: 'synthetic-replacement-key' });
      fetcher.mockClear();
      await expect(downloadGarminRaceFile('555:9007199254740993123')).rejects.toMatchObject({
        code: 'garmin_unavailable',
        status: 409,
      });
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('refuses an activity of another account, or without an account, before calling Garmin', async () => {
      await bootstrap();
      fetcher.mockClear();
      for (const externalId of [
        '777:9007199254740993123',
        '9007199254740993123',
        '555:abc',
        '555:',
      ])
        await expect(downloadGarminRaceFile(externalId)).rejects.toMatchObject({
          code: 'garmin_unavailable',
          status: 409,
        });
      expect(routeRequests()).toHaveLength(0);
    });

    it('returns nothing for a missing original file', async () => {
      await bootstrap();
      expect(await downloadGarminRaceFile('555:1')).toBeNull();
    });

    it('refuses without calling Garmin when the import is not connected or is paused', async () => {
      await expect(downloadGarminRaceFile('555:1')).rejects.toMatchObject({
        code: 'garmin_unavailable',
        status: 409,
      });
      await bootstrap();
      fetcher.mockClear();
      await pause({ paused: true });
      await expect(downloadGarminRaceFile('555:1')).rejects.toMatchObject({
        code: 'garmin_unavailable',
        status: 409,
      });
      expect(routeRequests()).toHaveLength(0);
    });

    it('reports Garmin as unavailable without passing on what Garmin answered', async () => {
      await bootstrap();
      nextFailure = { status: 500 };
      const failure = await downloadGarminRaceFile('555:1').catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: 'garmin_unavailable', status: 502 });
      expect(JSON.stringify(failure)).not.toContain('sensitive upstream body');
      expect((failure as Error).message).not.toContain('sensitive upstream body');
    });

    it('redacts malformed archive data and propagates the Garmin cooldown', async () => {
      await bootstrap();
      activityArchive = Buffer.from('private-watch-name');
      await expect(downloadGarminRaceFile('555:1')).rejects.toMatchObject({
        code: 'garmin_unavailable',
        status: 502,
      });
      nextFailure = { status: 429, headers: { 'Retry-After': '90' } };
      await expect(downloadGarminRaceFile('555:1')).rejects.toMatchObject({
        code: 'rate_limited',
        status: 429,
        details: { retryAfterSeconds: 90 },
      });
      const blocked = await transaction(garminRaceAccess);
      expect(blocked.status('555:1')).toBe('rateLimited');
      expect(blocked.status('556:1')).toBe('unavailable');
      expect(blocked.retryAt).toBeTruthy();
      expect((await transaction(garminRaceAccess)).retryAt).toEqual(blocked.retryAt);
      await expect(downloadGarminRaceFile('555:2')).rejects.toMatchObject({
        code: 'rate_limited',
        status: 429,
      });
      expect(routeRequests()).toHaveLength(2);
    });
  });
});
