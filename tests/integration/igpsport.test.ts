import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandInput } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { decrypt } from '../../packages/host/src/crypto';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import type { Job } from '../../packages/host/src/jobs';
import {
  importedActivitiesById,
  listActivitiesWithRoute,
  readPowerStream,
} from '../../plugins/activity-records/public/server';
import records from '../../plugins/activity-records/server';
import { importRideFile } from '../../plugins/igpsport/import';
import {
  getConfiguration,
  readStoredPassword,
  rideIdentity,
} from '../../plugins/igpsport/repository';
import igpsport from '../../plugins/igpsport/server';
import { connect, disconnect, runIgpsportJob, scheduleSync } from '../../plugins/igpsport/service';
import { MAX_PAGES_PER_RUN, MAX_RIDE_ATTEMPTS, RIDE_PAGE_SIZE } from '../../plugins/igpsport/sync';
import { mutate } from '../../plugins/training/service';
import {
  igpsportLogin,
  igpsportEnvelope,
  igpsportRideList,
  igpsportRideRow,
  rideFit,
} from '../fixtures/igpsport';
import { isolatedDatabaseUrl } from '../support/test-database';

const databaseUrl = isolatedDatabaseUrl();
const origin = 'https://athlete.example';
const owner = { actor: 'owner' } as const;
const account = 'rider@example.test';
const password = 'synthetic-password-never-real';
const rideDay = '2026-10-24';

const save = (...commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fitResponse = (bytes: Uint8Array) =>
  new Response(new Uint8Array(bytes).buffer, {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  });

/**
 * Answers the four endpoints the plugin may call. Every ride is a synthetic FIT;
 * no iGPSPORT host is ever reached from a test.
 */
type ProviderHooks = {
  listStatus?: number;
  /** Answers for pageNo 1, 2, …: a row count to serve, or an HTTP status to refuse with. */
  pages?: { rows?: number[]; status?: number }[];
  beforeDownload?: (id: number) => Promise<void>;
};

function provider(
  rides: { id: number; bytes?: Uint8Array; link?: 'none' | 'broken' | 'denied' | 'offsite' }[],
  hooks: ProviderHooks = {},
) {
  const seen: string[] = [];
  const fetch = vi.fn(async (input: URL | RequestInfo) => {
    const url = input instanceof URL ? input : new URL(String(input));
    seen.push(url.pathname);
    const path = url.pathname;
    if (path === '/service/auth/account/login') return json(igpsportLogin());
    if (path.endsWith('/queryMyActivity')) {
      if (hooks.listStatus)
        return new Response(JSON.stringify({ code: hooks.listStatus }), {
          status: hooks.listStatus,
          headers: { 'content-type': 'application/json', 'retry-after': '90' },
        });
      const page = Number(url.searchParams.get('pageNo'));
      const answer = hooks.pages?.[page - 1];
      if (answer?.status) return json({ code: answer.status }, answer.status);
      if (answer?.rows)
        return json(igpsportRideList(answer.rows.map((id) => igpsportRideRow(id, rideDay))));
      if (hooks.pages) return json(igpsportRideList([]));
      return json(
        igpsportRideList(page === 1 ? rides.map((ride) => igpsportRideRow(ride.id, rideDay)) : []),
      );
    }
    const id = Number(path.split('/').at(-1));
    const ride = rides.find((entry) => entry.id === id);
    if (!ride) return json({ code: 40_004, message: 'unknown ride' });
    if (path.includes('/queryActivityDetail/'))
      return json(
        igpsportEnvelope({
          rideId: id,
          ...(ride.link === 'none'
            ? {}
            : ride.link === 'offsite'
              ? { fitUrl: `https://rides.elsewhere.test/rides/${id}.fit` }
              : { fitUrl: `https://download.igpsport.com/rides/${id}.fit` }),
        }),
      );
    if (path.includes('/getDownloadUrl/'))
      return json(igpsportEnvelope(`https://download.igpsport.com/rides/${id}.fit`));
    return json({ code: 40_000, message: 'unexpected' });
  });
  const download = vi.fn(async (input: URL | RequestInfo) => {
    const url = input instanceof URL ? input : new URL(String(input));
    seen.push(url.pathname);
    const id = Number(url.pathname.split('/').at(-1)?.replace('.fit', ''));
    const ride = rides.find((entry) => entry.id === id);
    if (!ride || ride.link === 'broken') return json({ code: 40_004 }, 404);
    // What an expired presigned link answers: about the link, not about the account.
    if (ride.link === 'denied') return json({ message: 'AccessDenied' }, 403);
    await hooks.beforeDownload?.(id);
    return fitResponse(ride.bytes ?? rideFit({ serialNumber: 1_000_000 + id }));
  });
  vi.stubGlobal('fetch', (async (input: URL | RequestInfo) => {
    const url = input instanceof URL ? input : new URL(String(input));
    return url.hostname === 'prod.en.igpsport.com' ? fetch(input) : download(input);
  }) as typeof globalThis.fetch);
  return { seen };
}

const connectAccount = () => connect({ account, password, allowStoredPassword: true });

/**
 * Claims the queued sync job the way the worker would. The worker's own claim filters
 * by the enabled composition, and this plugin ships disabled until the owner enables it.
 */
async function claimSyncJob(): Promise<Job> {
  const [row] = await connection()<Job[]>`
    update host.jobs set status='running',lease_owner='synthetic-worker',
      lease_until=now()+interval '3 minutes'
    where plugin_id='igpsport' and kind='igpsport-sync' and status='queued' returning *`;
  if (!row) throw new Error('No queued iGPSPORT sync job to claim.');
  return { ...row, lease_owner: 'synthetic-worker' };
}

const jobRow = () =>
  connection()<
    { status: string; attempts: number; error: string | null; next_run_at: Date }[]
  >`select status,attempts,error,next_run_at from host.jobs where plugin_id='igpsport'`;

const latestSync = () =>
  connection()<{ status: string; payload: { cursor?: unknown } }[]>`
    select status,payload from host.jobs where plugin_id='igpsport' and kind='igpsport-sync'
    order by created_at desc limit 1`;

const syncState = () =>
  connection()<{ status: string; payload: { cursor?: unknown } }[]>`
    select status,payload from host.jobs where plugin_id='igpsport' and kind='igpsport-sync'`;

const importUsb = (bytes: Uint8Array) =>
  transaction((tx) => importRideFile(tx, { ride: { rideId: null, title: null }, bytes }));
const findRide = (rideId: string) => transaction((tx) => rideIdentity(tx, rideId));
const recordingKey = 'file:device:3456789012:2026-10-24T05:59:00.000Z';
const savedRouteIds = async () =>
  (
    await connection()<{ activity_id: string }[]>`select activity_id from activity_records.routes`
  ).map((row) => row.activity_id);
const storedStream = (activityId: string) => transaction((tx) => readPowerStream(tx, activityId));
const storedCurveIds = async () =>
  (
    await connection()<{ activity_id: string }[]>`
      select activity_id from activity_records.power_curves`
  ).map((row) => row.activity_id);

describe('iGPSPORT ride imports', () => {
  beforeAll(async () => {
    await closeDatabase();
    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('APP_ORIGIN', origin);
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    await migrate();
    await seedProviders('igpsport');
  });
  beforeEach(async () => {
    const sql = connection();
    await sql`truncate igpsport.rides,activity_records.routes,activity_records.records,
      activity_records.power_streams,activity_records.power_curves,
      training.records,athlete.records,host.idempotency,host.changes`;
    await sql`update igpsport.connection set account_label=null,paused=false,last_sync_at=null,
      imported_from=null,imported_to=null,last_run=null,last_error=null where singleton`;
    await sql`delete from host.jobs where plugin_id='igpsport'`;
    await sql`delete from host.settings where key='igpsport'`;
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('keeps the account password encrypted at rest and erases it on disconnect', async () => {
    provider([{ id: 7781 }]);
    const status = await connectAccount();
    expect(status).toMatchObject({ connected: true, accountLabel: account, paused: false });
    const [row] = await connection()<
      { value: { encryptedPassword: string; account: string } }[]
    >`select value from host.settings where key='igpsport'`;
    const stored = JSON.stringify(row?.value);
    expect(stored).not.toContain(password);
    expect(stored).not.toContain('synthetic-access-token');
    const configuration = await getConfiguration();
    expect(readStoredPassword(configuration!)).toBe(password);
    expect(decrypt(row!.value.encryptedPassword)).toBe(password);
    // Connecting without accepting the stored password never reaches the provider.
    await connection()`delete from host.settings where key='igpsport'`;
    await expect(connect({ account, password, allowStoredPassword: false })).rejects.toMatchObject({
      code: 'password_required',
    });
    expect(await getConfiguration()).toBeNull();
  });

  it('imports a listed ride once and leaves the history cursor ready to resume', async () => {
    provider([{ id: 7781 }, { id: 7782 }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    const state = await igpsport.operations.status();
    expect(state).toMatchObject({
      knownRides: 2,
      unimportedRides: 0,
      importedFrom: rideDay,
      importedTo: rideDay,
      error: null,
      lastRun: { imported: 2, updated: 0, skipped: 0, failed: 0, issues: [] },
    });
    const activities = (await loadWorkspace()).activities;
    expect(activities).toHaveLength(2);
    expect(activities[0]).toMatchObject({
      provider: 'igpsport',
      localDate: rideDay,
      dateSource: 'provider',
      sport: 'cycling',
      sportSubgroup: 'road_biking',
      distanceMeters: 58_400,
      averagePowerWatts: 207,
      igpsport: { deviceName: 'iGPSPORT iGS630', routeAvailable: true },
    });
    // A short page is the end of the history, so the next run watches the newest page.
    const [job] = await syncState();
    expect(job).toMatchObject({ status: 'done', payload: { cursor: { page: 1, mode: 'recent' } } });
    // The saved track is available to the owner through the shared route contract.
    const gpx = await records.operations['download-gpx']({ id: activities[0]!.id }, owner);
    expect(JSON.stringify(gpx)).toContain('trkpt');
  });

  it('resolves one recording to one activity whichever route brought it', async () => {
    const bytes = rideFit();
    const first = await importUsb(bytes);
    expect(first).toMatchObject({ outcome: 'imported', localDate: rideDay, routeStored: true });
    // The same bytes again change nothing at all.
    expect(await importUsb(bytes)).toMatchObject({
      outcome: 'unchanged',
      activityId: first.activityId,
    });
    expect((await loadWorkspace()).activities).toHaveLength(1);
    expect(await findRide(recordingKey)).toMatchObject({ activity_id: first.activityId });

    // Sync then finds the provider's own ride for that recording.
    provider([{ id: 7781, bytes }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    const activities = (await loadWorkspace()).activities;
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ id: first.activityId, externalId: '7781' });
    // The ride is now keyed by the provider id, and the interim key is gone.
    expect(await findRide('7781')).toMatchObject({ activity_id: first.activityId });
    expect(await findRide(recordingKey)).toBeNull();
    // Re-importing over USB afterwards still lands on the same activity.
    expect(await importUsb(bytes)).toMatchObject({
      outcome: 'unchanged',
      activityId: first.activityId,
    });
    expect((await loadWorkspace()).activities).toHaveLength(1);
  });

  it('matches a ride a failed sync attempt had already listed, instead of duplicating it', async () => {
    const bytes = rideFit();
    provider([{ id: 7781, bytes, link: 'broken' }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    expect(await igpsport.operations.status()).toMatchObject({
      knownRides: 0,
      unimportedRides: 1,
      lastRun: { imported: 0, failed: 1 },
    });
    expect((await igpsport.operations.status()).lastRun?.issues[0]).toContain('ride 7781');
    // The owner imports that ride over USB while the account route still cannot serve it.
    const imported = await importUsb(bytes);
    expect((await loadWorkspace()).activities).toHaveLength(1);
    // A later attempt recognises the recording and keeps the one activity.
    vi.unstubAllGlobals();
    provider([{ id: 7781, bytes }]);
    await connection()`update host.jobs set status='queued',lease_owner=null,lease_until=null
      where plugin_id='igpsport'`;
    await runIgpsportJob(await claimSyncJob());
    const activities = (await loadWorkspace()).activities;
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ id: imported.activityId, externalId: '7781' });
    expect(await igpsport.operations.status()).toMatchObject({ unimportedRides: 0 });
  });

  it('stops retrying a ride the provider never hands over', async () => {
    provider([{ id: 7781, link: 'broken' }]);
    await connectAccount();
    for (let attempt = 0; attempt < MAX_RIDE_ATTEMPTS; attempt++) {
      await connection()`update host.jobs set status='queued',lease_owner=null,lease_until=null
        where plugin_id='igpsport'`;
      await runIgpsportJob(await claimSyncJob());
    }
    const identity = await findRide('7781');
    expect(identity).toMatchObject({ activity_id: null, attempts: MAX_RIDE_ATTEMPTS });
    expect(identity?.issue).toBeTruthy();
    // With the ride settled, the next pass walks on instead of spending the run on it.
    await connection()`update host.jobs set status='queued',lease_owner=null,lease_until=null
      where plugin_id='igpsport'`;
    await runIgpsportJob(await claimSyncJob());
    expect(await igpsport.operations.status()).toMatchObject({ unimportedRides: 1 });
    expect((await findRide('7781'))?.attempts).toBe(MAX_RIDE_ATTEMPTS);
  });

  it('holds the job back after a rate limit instead of requeueing it at once', async () => {
    provider([{ id: 7781 }], { listStatus: 429 });
    await connectAccount();
    const before = Date.now();
    await runIgpsportJob(await claimSyncJob());
    const [job] = await jobRow();
    expect(job).toMatchObject({ status: 'queued', attempts: 1, error: 'rate_limited' });
    // The provider asked for 90 seconds, so the worker may not claim it before then.
    expect(job!.next_run_at.getTime() - before).toBeGreaterThan(80_000);
    expect((await igpsport.operations.status()).error).toBeTruthy();
  });

  it('stops the run when the owner disconnects while a ride is downloading', async () => {
    let disconnected = false;
    provider([{ id: 7781 }, { id: 7782 }], {
      beforeDownload: async () => {
        if (disconnected) return;
        disconnected = true;
        await disconnect({});
      },
    });
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    // The ride already in flight finishes; the next one is never fetched.
    expect((await loadWorkspace()).activities).toHaveLength(1);
    expect(await getConfiguration()).toBeNull();
    const [job] = await jobRow();
    expect(job?.status).toBe('cancelled');
  });

  it('offers an imported track to race matching and past efforts', async () => {
    provider([{ id: 7781 }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    const withRoute = await transaction((tx) =>
      listActivitiesWithRoute(tx, [{ from: null, to: null }]),
    );
    expect(withRoute.map((activity) => activity.provider)).toEqual(['igpsport']);
  });

  it("stops the run on a fault that is not the ride's, without spending its attempts", async () => {
    // The allowlist refuses the download host: that would refuse every ride alike.
    provider([{ id: 7781, link: 'offsite' }, { id: 7782 }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    expect(await findRide('7781')).toBeNull();
    expect(await igpsport.operations.status()).toMatchObject({
      knownRides: 0,
      error: expect.any(String),
    });
    const [job] = await jobRow();
    expect(job).toMatchObject({ status: 'failed', error: 'download_host_rejected' });
    // Once the link is right again, both rides import; neither was written off.
    vi.unstubAllGlobals();
    provider([{ id: 7781 }, { id: 7782 }]);
    await connection()`update host.jobs set status='queued',lease_owner=null,lease_until=null,
      next_run_at=now() where plugin_id='igpsport'`;
    await runIgpsportJob(await claimSyncJob());
    expect((await loadWorkspace()).activities).toHaveLength(2);
  });

  it('gives unimported rides their attempts back when the account is connected again', async () => {
    const bytes = rideFit();
    provider([{ id: 7781, bytes, link: 'broken' }]);
    await connectAccount();
    for (let attempt = 0; attempt < MAX_RIDE_ATTEMPTS; attempt++) {
      await connection()`update host.jobs set status='queued',lease_owner=null,lease_until=null
        where plugin_id='igpsport'`;
      await runIgpsportJob(await claimSyncJob());
    }
    expect((await findRide('7781'))?.attempts).toBe(MAX_RIDE_ATTEMPTS);
    // The provider serves the file again and the owner reconnects.
    vi.unstubAllGlobals();
    provider([{ id: 7781, bytes }]);
    await connectAccount();
    expect(await findRide('7781')).toMatchObject({ attempts: 0, issue: null });
    await runIgpsportJob(await claimSyncJob());
    expect((await loadWorkspace()).activities).toHaveLength(1);
  });

  it('resumes the history where it stopped instead of watching only the newest page', async () => {
    const settled = Array.from({ length: RIDE_PAGE_SIZE }, (_, index) => 9000 + index);
    provider([], { pages: [{ rows: settled }, { status: 403 }] });
    await connectAccount();
    // These rides are already accounted for, so the first page costs no download.
    await connection()`insert into igpsport.rides(ride_id,attempts,issue)
      select id::text,${MAX_RIDE_ATTEMPTS},'synthetic' from unnest(${settled}::int[]) as id`;
    await runIgpsportJob(await claimSyncJob());
    const [failed] = await jobRow();
    expect(failed).toMatchObject({ status: 'failed', error: 'forbidden' });
    expect(await syncState()).toMatchObject([
      { payload: { cursor: { page: 2, mode: 'history' } } },
    ]);
    // The next scheduled run carries on at page 2 rather than restarting at the newest.
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    const [queued] = await connection()<{ payload: { cursor?: unknown } }[]>`
      select payload from host.jobs where plugin_id='igpsport' and status='queued'`;
    // The pass of the interrupted walk is carried with it, so the rides it has already
    // listed stay known until it reaches the last page.
    expect(queued?.payload.cursor).toEqual({
      page: 2,
      mode: 'history',
      pass: expect.any(String),
    });
  });

  it("treats a refused ride file as that ride's problem and imports the rest", async () => {
    provider([{ id: 7781, link: 'denied' }, { id: 7782 }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    // One ride failed, the other arrived, and the account was never put in doubt.
    expect((await loadWorkspace()).activities).toHaveLength(1);
    expect((await findRide('7781'))?.attempts).toBe(1);
    expect(await igpsport.operations.status()).toMatchObject({ paused: false, connected: true });
    const [job] = await jobRow();
    expect(job).toMatchObject({ status: 'done', attempts: 0, error: null });
  });

  it('reaches a ride that failed on an older page before its attempts lapse', async () => {
    const settled = Array.from({ length: RIDE_PAGE_SIZE }, (_, index) => 9000 + index);
    provider([{ id: 7781, link: 'broken' }], { pages: [{ rows: settled }, { rows: [7781] }] });
    await connectAccount();
    // The newest page holds nothing to do: these rides were written off earlier.
    await connection()`insert into igpsport.rides(ride_id,attempts,issue)
      select id::text,${MAX_RIDE_ATTEMPTS},'synthetic' from unnest(${settled}::int[]) as id`;
    await runIgpsportJob(await claimSyncJob());
    expect((await findRide('7781'))?.attempts).toBe(1);
    expect(await syncState()).toMatchObject([
      { status: 'done', payload: { cursor: { page: 1, mode: 'recent' } } },
    ]);
    // The ride still has retries, so the next recent pass reads past the quiet page.
    vi.unstubAllGlobals();
    provider([{ id: 7781 }], { pages: [{ rows: settled }, { rows: [7781] }] });
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    await runIgpsportJob(await claimSyncJob());
    expect((await loadWorkspace()).activities).toHaveLength(1);
    expect(await findRide('7781')).toMatchObject({ attempts: 0, issue: null });
  });

  it('forgets a ride the account stops listing, so later passes stop walking the history', async () => {
    const settled = Array.from({ length: RIDE_PAGE_SIZE }, (_, index) => 9000 + index);
    provider([{ id: 7781, link: 'broken' }], { pages: [{ rows: settled }, { rows: [7781] }] });
    await connectAccount();
    await connection()`insert into igpsport.rides(ride_id,attempts,issue)
      select id::text,${MAX_RIDE_ATTEMPTS},'synthetic' from unnest(${settled}::int[]) as id`;
    await runIgpsportJob(await claimSyncJob());
    expect((await findRide('7781'))?.attempts).toBe(1);
    // The rider deletes that ride at iGPSPORT before its attempts have run out. This pass
    // reads the listing to its last page, so the ride is gone rather than outstanding.
    vi.unstubAllGlobals();
    const deleted = provider([], { pages: [{ rows: settled }, { rows: [] }] });
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    await runIgpsportJob(await claimSyncJob());
    expect(await findRide('7781')).toBeNull();
    expect(deleted.seen.filter((path) => path.endsWith('queryMyActivity'))).toHaveLength(2);
    // Nothing waits any more, so the next pass stops at the newest page instead of
    // reading the whole history on every scheduled run.
    vi.unstubAllGlobals();
    const quiet = provider([], { pages: [{ rows: settled }, { rows: [] }] });
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    await runIgpsportJob(await claimSyncJob());
    expect(quiet.seen.filter((path) => path.endsWith('queryMyActivity'))).toHaveLength(1);
  });

  it('forgets a delisted ride when the walk over the history spans several runs', async () => {
    // More rides than one run may read, so the listing's last page is only ever reached
    // by a later run: the pass, not the run, is what has seen the whole account.
    const older = Array.from(
      { length: MAX_PAGES_PER_RUN * RIDE_PAGE_SIZE },
      (_, index) => 9000 + index,
    );
    const pagesEndingWith = (last: number[]) => [
      ...Array.from({ length: MAX_PAGES_PER_RUN }, (_, page) => ({
        rows: older.slice(page * RIDE_PAGE_SIZE, (page + 1) * RIDE_PAGE_SIZE),
      })),
      { rows: last },
    ];
    provider([{ id: 7781, link: 'broken' }], { pages: pagesEndingWith([7781]) });
    await connectAccount();
    await connection()`insert into igpsport.rides(ride_id,attempts,issue)
      select id::text,${MAX_RIDE_ATTEMPTS},'synthetic' from unnest(${older}::int[]) as id`;
    await runIgpsportJob(await claimSyncJob());
    await runIgpsportJob(await claimSyncJob());
    expect((await findRide('7781'))?.attempts).toBe(1);

    // The rider deletes that ride at iGPSPORT while it still holds retries.
    vi.unstubAllGlobals();
    provider([], { pages: pagesEndingWith([]) });
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    await runIgpsportJob(await claimSyncJob());
    // This run spent its page budget without reaching the last page, so the walk is not
    // over and the ride is still waiting rather than written off.
    expect((await findRide('7781'))?.attempts).toBe(1);
    const [midway] = await latestSync();
    expect(midway).toMatchObject({
      status: 'queued',
      payload: { cursor: { page: MAX_PAGES_PER_RUN + 1, pass: expect.any(String) } },
    });

    // The next run continues the same pass and reads the last page, which ends the walk.
    await runIgpsportJob(await claimSyncJob());
    expect(await findRide('7781')).toBeNull();
    expect((await latestSync())[0]).toMatchObject({
      status: 'done',
      payload: { cursor: { page: 1, mode: 'recent' } },
    });
  });

  it('takes away the saved track when a replacement recording carries none', async () => {
    const imported = await importUsb(rideFit());
    expect(imported).toMatchObject({ outcome: 'imported', routeStored: true });
    expect(await savedRouteIds()).toEqual([imported.activityId]);
    // The same recording again, this time without a usable track: race matching and past
    // efforts read the saved row itself, so the obsolete one must go with it.
    const replaced = await importUsb(rideFit({ points: 0 }));
    expect(replaced).toMatchObject({ outcome: 'updated', activityId: imported.activityId });
    expect(await savedRouteIds()).toEqual([]);
    const [activity] = (await loadWorkspace()).activities;
    expect(activity).toMatchObject({ igpsport: { routeAvailable: false } });
    await expect(
      records.operations['download-gpx']({ id: imported.activityId }, owner),
    ).rejects.toMatchObject({ code: 'route_unavailable' });
  });

  it('starts a replacement account at the first page, mid-sync or not', async () => {
    provider([{ id: 7781 }], { pages: [{ rows: [7781] }] });
    await connectAccount();
    const running = await claimSyncJob();
    // The owner connects a different account while that job holds its lease.
    await connect({ account: 'other@example.test', password, allowStoredPassword: true });
    const [stale] = await connection()<{ status: string }[]>`
      select status from host.jobs where id=${running.id}`;
    expect(stale?.status).toBe('cancelled');
    expect(await syncState()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: 'queued',
          payload: expect.objectContaining({ cursor: { page: 1, mode: 'history' } }),
        }),
      ]),
    );
    // The worker that still held the old claim writes nothing for the new account.
    await runIgpsportJob(running);
    expect((await loadWorkspace()).activities).toHaveLength(0);
  });

  it('pauses the import when iGPSPORT refuses the stored credential', async () => {
    provider([{ id: 7781 }], { listStatus: 401 });
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    expect(await igpsport.operations.status()).toMatchObject({
      paused: true,
      error: expect.any(String),
    });
    const [job] = await jobRow();
    expect(job).toMatchObject({ status: 'paused', error: 'credentials_rejected' });
    // A paused import schedules nothing, so the password is not offered again and again.
    await connection()`update host.jobs set created_at=now()-interval '48 hours'
      where plugin_id='igpsport'`;
    await scheduleSync();
    expect(await jobRow()).toHaveLength(1);
  });

  it('links a generic ride to a Road biking workout and respects unlink on reimport', async () => {
    await save({
      action: 'workout.create',
      values: {
        title: 'Endurance ride',
        sport: 'cycling',
        sportSubgroup: 'road_biking',
        durationSeconds: 7200,
        schedule: { kind: 'independent', date: rideDay },
      },
    });
    const bytes = rideFit({ subSport: 'generic' });
    const imported = await importUsb(bytes);
    const state = await loadWorkspace();
    const workout = state.workouts[0]!;
    expect(workout.completion).toMatchObject({
      activityId: imported.activityId,
      linkMethod: 'automatic',
    });
    expect(state.activities[0]?.sportSubgroup).toBeNull();
    await save({ action: 'workout.unlink', id: workout.id, expectedRevision: workout.revision });
    await importUsb(bytes);
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
  });

  it('refuses a file that is not a ride and keeps the message free of provider text', async () => {
    await expect(
      igpsport.uploads.fit.handle({
        name: 'ride.txt',
        bytes: rideFit(),
        type: 'text/plain',
      } as never),
    ).rejects.toMatchObject({ code: 'file_type' });
    await expect(
      igpsport.uploads.fit.handle({
        name: 'ride.fit',
        bytes: new Uint8Array(64),
        type: 'application/octet-stream',
      } as never),
    ).rejects.toMatchObject({ code: 'invalid_payload' });
  });

  it('erases the credential on disconnect and keeps the imported rides', async () => {
    provider([{ id: 7781 }]);
    await connectAccount();
    await runIgpsportJob(await claimSyncJob());
    const before = await loadWorkspace();
    expect(before.activities).toHaveLength(1);
    const status = await disconnect({});
    expect(status).toMatchObject({ connected: false, accountLabel: null, knownRides: 1 });
    expect(await getConfiguration()).toBeNull();
    const [setting] = await connection()`select value from host.settings where key='igpsport'`;
    expect(setting).toBeUndefined();
    const after = await loadWorkspace();
    expect(after.activities.map((activity) => activity.id)).toEqual(
      before.activities.map((activity) => activity.id),
    );
    const stillImported = await transaction((tx) =>
      importedActivitiesById(tx, 'igpsport', [before.activities[0]!.id]),
    );
    expect(stillImported.size).toBe(1);
  });
  describe('the recording behind the ride', () => {
    it('stores every series the device recorded, and derives the power curve from it', async () => {
      const imported = await importUsb(rideFit({ laps: 3 }));
      const stream = await storedStream(imported.activityId);
      expect(stream).toMatchObject({ sampleSeconds: 1 });
      expect(stream!.watts).toHaveLength(30);
      expect(stream!.heartRateBpm!.slice(0, 3)).toEqual([140, 141, 142]);
      expect(stream!.cadenceRpm![0]).toBe(86);
      expect(stream!.speedMps!.slice(0, 2)).toEqual([8, 8.5]);
      expect(stream!.distanceMeters!.slice(0, 3)).toEqual([0, 8, 16]);
      expect(stream!.lapIndex![29]).toBe(2);
      expect(stream!.elevationMeters!.slice(0, 3)).toEqual([900, 902, 904]);
      // The ride measured watts, so the mean-maximal table a pacing plan reads exists too.
      // Until this importer existed, only a trainer ride ever reached that table.
      expect(await storedCurveIds()).toEqual([imported.activityId]);
    });

    it('keeps a ride with no power meter out of the power curve', async () => {
      const imported = await importUsb(rideFit({ power: false }));
      const stream = await storedStream(imported.activityId);
      // The session is stored for its heart rate and speed.
      expect(stream!.heartRateBpm!.slice(0, 2)).toEqual([140, 141]);
      expect(stream!.watts.every((value) => value === 0)).toBe(true);
      // But nobody measured watts on it, so it must not be read back as a ride held at nought,
      // nor counted among the metered rides a critical-power fit takes its confidence from.
      expect(await storedCurveIds()).toEqual([]);
    });

    it('replaces the stored recording when the same ride is imported again', async () => {
      const first = await importUsb(rideFit());
      expect((await storedStream(first.activityId))!.watts).toHaveLength(30);
      // A longer export of the same recording: same device, same creation moment, same ride.
      const again = await importUsb(rideFit({ points: 50 }));
      expect(again.activityId).toBe(first.activityId);
      const stream = await storedStream(first.activityId);
      expect(stream!.watts).toHaveLength(50);
      expect(stream!.heartRateBpm).toHaveLength(50);
      const rows = await connection()`select activity_id from activity_records.power_streams`;
      expect(rows).toHaveLength(1);
    });

    it('reads the stored recording back as one chart, with the route beside it', async () => {
      await save({
        action: 'profile.set',
        expectedRevision: null,
        values: { displayName: 'Synthetic athlete', units: 'metric', ftpWatts: 250 },
      });
      const imported = await importUsb(rideFit({ laps: 3 }));
      const track = await records.operations['activity-track']!({ id: imported.activityId }, owner);
      expect(track).toMatchObject({ activityId: imported.activityId, sampleSeconds: 1 });
      expect(track!.series.map((series: { key: string }) => series.key).sort()).toEqual([
        'cadence',
        'elevation',
        'heartRate',
        'power',
        'speed',
      ]);
      // The route written at import is what places the cursor on the map.
      expect(track!.route!.length).toBeGreaterThan(1);
      expect(track!.laps).toHaveLength(3);
      // Zone bounds come from the athlete's profile, never from the device.
      expect(track!.powerZones).toMatchObject({ ftpWatts: 250 });
      expect(track!.cadence).toMatchObject({ averageRpm: 86 });
    });

    it('offers no chart for an activity that has no recording', async () => {
      const imported = await importUsb(rideFit());
      await connection()`delete from activity_records.power_streams`;
      expect(
        await records.operations['activity-track']!({ id: imported.activityId }, owner),
      ).toBeNull();
    });

    it('keeps a recording away from anyone but the owner', async () => {
      const imported = await importUsb(rideFit());
      expect(() =>
        records.operations['activity-track']!({ id: imported.activityId }, { actor: 'agent' }),
      ).toThrow(/private/i);
    });

    it('drops a stale curve when the replacement ride carries no power', async () => {
      const first = await importUsb(rideFit());
      expect(await storedCurveIds()).toEqual([first.activityId]);
      // The owner re-exports the ride from a head unit that had no power meter paired.
      await importUsb(rideFit({ power: false }));
      // Yesterday's table must not be left behind to be read as this ride's.
      expect(await storedCurveIds()).toEqual([]);
    });

    it('stores nothing for a file that holds too few records to have a shape', async () => {
      const imported = await importUsb(rideFit({ points: 1 }));
      expect(await storedStream(imported.activityId)).toBeNull();
    });
  });
});
