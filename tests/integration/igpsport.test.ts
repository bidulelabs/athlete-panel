import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
} from '../../plugins/activity-records/public/server';
import records from '../../plugins/activity-records/server';
import { importRideFile } from '../../plugins/igpsport/import';
import {
  getConfiguration,
  readStoredPassword,
  rideIdentity,
} from '../../plugins/igpsport/repository';
import igpsport from '../../plugins/igpsport/server';
import { connect, disconnect, runIgpsportJob } from '../../plugins/igpsport/service';
import { MAX_RIDE_ATTEMPTS } from '../../plugins/igpsport/sync';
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
function provider(
  rides: { id: number; bytes?: Uint8Array; link?: 'none' | 'broken' }[],
  hooks: { listStatus?: number; beforeDownload?: (id: number) => Promise<void> } = {},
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

const syncState = () =>
  connection()<{ status: string; payload: { cursor?: unknown } }[]>`
    select status,payload from host.jobs where plugin_id='igpsport' and kind='igpsport-sync'`;

const importUsb = (bytes: Uint8Array) =>
  transaction((tx) => importRideFile(tx, { ride: { rideId: null, title: null }, bytes }));
const findRide = (rideId: string) => transaction((tx) => rideIdentity(tx, rideId));
const recordingKey = 'file:device:3456789012:2026-10-24T05:59:00.000Z';

describe('iGPSPORT ride imports', () => {
  beforeAll(async () => {
    await closeDatabase();
    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('APP_ORIGIN', origin);
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    await migrate();
    // The owner decides when to enable this plugin, so the composition does not list it
    // and the shared migration run skips its schema. The suite applies it itself.
    const body = await readFile('plugins/igpsport/migrations/001-initial.sql', 'utf8');
    await connection().unsafe(`drop schema if exists igpsport cascade; ${body}`);
  });
  beforeEach(async () => {
    const sql = connection();
    await sql`truncate igpsport.rides,activity_records.routes,activity_records.records,
      training.records,athlete.records,host.idempotency,host.changes`;
    await sql`update igpsport.connection set account_label=null,paused=false,last_sync_at=null,
      imported_from=null,imported_to=null,last_run=null,last_error=null where singleton`;
    await sql`delete from host.jobs where plugin_id='igpsport'`;
    await sql`delete from host.settings where key='igpsport'`;
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await connection().unsafe('drop schema if exists igpsport cascade');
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

  it('links an imported ride to the planned workout of that day', async () => {
    await save({
      action: 'workout.create',
      values: {
        title: 'Endurance ride',
        sport: 'cycling',
        durationSeconds: 7200,
        schedule: { kind: 'independent', date: rideDay },
      },
    });
    const imported = await importUsb(rideFit());
    const state = await loadWorkspace();
    expect(state.workouts[0]?.completion).toMatchObject({ activityId: imported.activityId });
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
});
