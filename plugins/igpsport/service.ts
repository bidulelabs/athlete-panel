import { randomUUID } from 'node:crypto';
import {
  operationContracts,
  type IgpsportRun,
  type IgpsportStatus,
} from '@athlete-panel/contracts';
import { canonical, encrypt } from '../../packages/host/src/crypto';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { AppError, RateLimitError, assert } from '../../packages/host/src/errors';
import { enqueue, type Job } from '../../packages/host/src/jobs';
import { importRideFile, RideImportError } from './import';
import {
  clearConfiguration,
  connectionStatus,
  getConfiguration,
  knownRideIds,
  markConnected,
  readStoredPassword,
  readStoredSession,
  recordError,
  recordRun,
  resetConnectionState,
  saveConfiguration,
  sealSession,
  setPaused,
  status,
  storeSession,
  type Configuration,
} from './repository';
import {
  MAX_PAGES_PER_RUN,
  MAX_RIDES_PER_RUN,
  nextCursor,
  parseDownloadUrl,
  parseRideList,
  parseSyncCursor,
  RIDE_PAGE_SIZE,
  SYNC_WAIT_HOURS_BY_FAILURES,
  type SyncCursor,
} from './sync';
import { createIgpsportClient, IgpsportError, type IgpsportClient } from './transport';

function clientFor(config: Configuration, signal?: AbortSignal): IgpsportClient {
  return createIgpsportClient({
    credentials: { account: config.account, password: readStoredPassword(config) },
    session: readStoredSession(config),
    onSession: (session) => transaction((tx) => storeSession(tx, config.generation, session)),
    signal,
  });
}

/** Provider failures are reported by code; a response body never reaches the owner. */
function ownerError(error: unknown): never {
  if (error instanceof IgpsportError) {
    if (error.code === 'rate_limited')
      throw new RateLimitError(
        Math.ceil((error.retryAfterMs ?? 60_000) / 1000),
        'iGPSPORT is limiting requests. Nothing was saved.',
      );
    throw new AppError(
      error.code,
      error.message,
      error.code === 'credentials_rejected' ? 401 : 502,
    );
  }
  throw error;
}

export async function connect(body: unknown) {
  const input = operationContracts.igpsport.connect.input.parse(body);
  const generation = randomUUID();
  const probe = createIgpsportClient({
    credentials: { account: input.account, password: input.password },
  });
  const session = await probe.signIn(input.password).catch(ownerError);
  // With a refresh token the password is never written anywhere.
  const keepPassword = session.refreshToken === null;
  assert(
    !keepPassword || input.allowStoredPassword,
    'password_required',
    'iGPSPORT issued no refresh token for this account, so keeping the sync running needs the password stored on this server. Connect again and accept that to continue.',
    409,
  );
  const config: Configuration = {
    generation,
    account: input.account.trim(),
    authMode: keepPassword ? 'stored-password' : 'refresh-token',
    encryptedSession: sealSession(session),
    ...(keepPassword ? { encryptedPassword: encrypt(input.password) } : {}),
  };
  return transaction(async (tx) => {
    await saveConfiguration(tx, config);
    await markConnected(tx, config.account, config.authMode);
    // Preserve ride identities so reconnecting never re-imports known rides.
    await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null
      where plugin_id='igpsport' and status in ('queued','paused','disabled')`;
    await enqueue(
      tx,
      'igpsport',
      'igpsport-sync',
      { cursor: { page: 1, mode: 'history' }, generation },
      20,
    );
    return { status: await connectionStatus(tx), passwordRetained: keepPassword };
  });
}

export async function syncNow(body: unknown) {
  operationContracts.igpsport.sync.input.parse(body ?? {});
  return transaction(async (tx) => {
    const config = await getConfiguration(tx);
    assert(config, 'disconnected', 'Connect iGPSPORT first.');
    const state = await connectionStatus(tx);
    assert(!state.paused, 'paused', 'Resume iGPSPORT import first.');
    const id = await enqueue(
      tx,
      'igpsport',
      'igpsport-sync',
      { cursor: { page: 1, mode: 'recent' }, generation: config.generation },
      30,
    );
    return { id, status: 'queued' };
  });
}

export async function pause(body: unknown) {
  const { paused } = operationContracts.igpsport.pause.input.parse(body);
  return transaction(async (tx) => {
    const config = await getConfiguration(tx);
    assert(config, 'disconnected', 'Connect iGPSPORT first.');
    await setPaused(tx, paused);
    if (paused)
      await tx`update host.jobs set status='paused',lease_owner=null,lease_until=null
        where plugin_id='igpsport' and status='queued'`;
    else
      await tx`update host.jobs set status='queued',lease_owner=null,lease_until=null,next_run_at=now()
        where plugin_id='igpsport' and status='paused'`;
    return { paused };
  });
}

/** Removes the credentials and stops sync. Imported rides and their routes stay. */
export async function disconnect(body: unknown) {
  operationContracts.igpsport.disconnect.input.parse(body ?? {});
  return transaction(async (tx) => {
    await clearConfiguration(tx);
    await resetConnectionState(tx);
    await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null
      where plugin_id='igpsport' and status in ('queued','running','paused','disabled')`;
    return connectionStatus(tx);
  });
}

function emptyRun(): Omit<IgpsportRun, 'finishedAt'> {
  return { imported: 0, updated: 0, skipped: 0, failed: 0, issues: [] };
}

async function importOneRide(
  client: IgpsportClient,
  ride: { rideId: string; title: string | null },
  run: Omit<IgpsportRun, 'finishedAt'>,
  dates: string[],
) {
  try {
    const href = parseDownloadUrl(await client.downloadLink(ride.rideId));
    const bytes = await client.downloadFit(href);
    const result = await transaction((tx) => importRideFile(tx, { ride, bytes }));
    dates.push(result.localDate);
    if (result.outcome === 'imported') run.imported++;
    else if (result.outcome === 'updated') run.updated++;
    else run.skipped++;
  } catch (error) {
    // A rate limit stops the whole run; one unreadable ride must not.
    if (error instanceof IgpsportError && error.retryable) throw error;
    run.failed++;
    const message =
      error instanceof RideImportError || error instanceof IgpsportError
        ? error.message
        : 'This ride could not be imported. Import its FIT file by hand.';
    if (run.issues.length < 10) run.issues.push(`Ride ${ride.rideId}: ${message}`);
  }
}

/** True while this worker still owns the claim and the credential has not rotated. */
async function stillOurs(tx: Transaction, job: Job, generation: string) {
  const current = await getConfiguration(tx);
  if (!current || current.generation !== generation) return false;
  const [lease] = await tx<
    { status: string; lease_owner: string | null; lease_until: Date; payload: unknown }[]
  >`select status,lease_owner,lease_until,payload from host.jobs where id=${job.id} for update`;
  if (
    lease?.status !== 'running' ||
    lease.lease_owner !== job.lease_owner ||
    new Date(lease.lease_until).getTime() <= Date.now()
  )
    return false;
  if (canonical(lease.payload) !== canonical(job.payload)) {
    await tx`update host.jobs set status='queued',lease_owner=null,lease_until=null,next_run_at=now()
      where id=${job.id}`;
    return false;
  }
  return true;
}

export async function runIgpsportJob(job: Job) {
  const config = await getConfiguration();
  const state = await transaction(connectionStatus);
  if (!config || state.paused) {
    await transaction(async (tx) => {
      const current = await getConfiguration(tx);
      await tx`update host.jobs set status=${current ? 'paused' : 'cancelled'},
        lease_owner=null,lease_until=null
        where id=${job.id} and status='running' and lease_owner=${job.lease_owner}
          and lease_until>now()`;
    });
    return;
  }
  const cursor = parseSyncCursor(job.payload?.cursor);
  const client = clientFor(config);
  const run = emptyRun();
  const dates: string[] = [];
  let pagesRead = 0;
  let reachedEnd = false;
  let failure: string | null = null;
  try {
    while (pagesRead < MAX_PAGES_PER_RUN && run.imported + run.updated < MAX_RIDES_PER_RUN) {
      const page = parseRideList(await client.listRides(cursor.page + pagesRead, RIDE_PAGE_SIZE));
      pagesRead++;
      if (page.rides.length < RIDE_PAGE_SIZE) reachedEnd = true;
      const known = await transaction((tx) =>
        knownRideIds(
          tx,
          page.rides.map((ride) => ride.rideId),
        ),
      );
      const pending = page.rides.filter((ride) => !known.has(ride.rideId));
      // A recent pass stops at the first fully known page; history keeps walking.
      if (cursor.mode === 'recent' && !pending.length) {
        reachedEnd = true;
        break;
      }
      for (const ride of pending) {
        if (run.imported + run.updated >= MAX_RIDES_PER_RUN) break;
        await importOneRide(client, ride, run, dates);
      }
      if (reachedEnd) break;
    }
  } catch (error) {
    if (!(error instanceof IgpsportError)) throw error;
    failure = error.message;
    if (!error.retryable && error.code !== 'rate_limited') reachedEnd = true;
  }
  dates.sort();
  const settled = nextCursor(cursor, pagesRead, reachedEnd);
  await transaction(async (tx) => {
    if (!(await stillOurs(tx, job, config.generation))) return;
    if (run.imported || run.updated || run.skipped || run.failed)
      await recordRun(
        tx,
        { ...run, finishedAt: new Date().toISOString() },
        dates[0] ?? null,
        dates.at(-1) ?? null,
      );
    await recordError(tx, failure);
    const more = !reachedEnd;
    await tx`update host.jobs set status=${more ? 'queued' : 'done'},attempts=0,error=null,
      payload=${tx.json({ cursor: settled, generation: config.generation } as never)},
      next_run_at=now(),lease_owner=null,lease_until=null,updated_at=now()
      where id=${job.id} and status='running' and lease_owner=${job.lease_owner}`;
  });
}

export async function scheduleSync() {
  await transaction(async (tx) => {
    const config = await getConfiguration(tx);
    if (!config) return;
    const [row] = await tx<{ paused: boolean }[]>`
      select paused from igpsport.connection where singleton`;
    if (row?.paused) return;
    const recent = await tx<{ created_at: Date; status: string }[]>`
      select created_at,status from host.jobs
      where plugin_id='igpsport' and kind='igpsport-sync'
      order by created_at desc limit ${SYNC_WAIT_HOURS_BY_FAILURES.length}`;
    const failures = recent.findIndex((entry) => entry.status !== 'failed');
    const waitHours =
      SYNC_WAIT_HOURS_BY_FAILURES[failures === -1 ? recent.length : failures] ??
      SYNC_WAIT_HOURS_BY_FAILURES.at(-1)!;
    const latest = recent[0];
    if (latest && Date.now() - latest.created_at.getTime() < waitHours * 3_600_000) return;
    await enqueue(
      tx,
      'igpsport',
      'igpsport-sync',
      { cursor: { page: 1, mode: 'recent' }, generation: config.generation },
      15,
    );
  });
}

export const readStatus = (): Promise<IgpsportStatus> => status();
export { connection as igpsportConnection };
