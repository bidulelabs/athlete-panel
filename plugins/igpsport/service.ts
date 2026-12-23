import { randomUUID } from 'node:crypto';
import {
  operationContracts,
  type IgpsportRun,
  type IgpsportStatus,
} from '@athlete-panel/contracts';
import { canonical, encrypt } from '../../packages/host/src/crypto';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { AppError, RateLimitError, assert } from '../../packages/host/src/errors';
import { enqueue, MAX_JOB_ATTEMPTS, retryDelay, type Job } from '../../packages/host/src/jobs';
import { importRideFile, RideImportError } from './import';
import {
  clearConfiguration,
  connectionStatus,
  forgetMissingRides,
  getConfiguration,
  markConnected,
  markRidesListed,
  outstandingRideCount,
  readStoredPassword,
  readStoredSession,
  recordError,
  recordRideFailure,
  recordRun,
  resetConnectionState,
  resetRideAttempts,
  saveConfiguration,
  sealSession,
  setPaused,
  settledRideIds,
  status,
  storeSession,
  type Configuration,
} from './repository';
import {
  MAX_PAGES_PER_RUN,
  MAX_RIDE_ATTEMPTS,
  MAX_RIDES_PER_RUN,
  nextCursor,
  parseRideList,
  parseSyncCursor,
  rideFitLink,
  rideLabel,
  RIDE_PAGE_SIZE,
  SYNC_WAIT_HOURS_BY_FAILURES,
  type RideRow,
} from './sync';
import {
  CONNECTION_FAULT_CODES,
  createIgpsportClient,
  IgpsportError,
  type IgpsportClient,
} from './transport';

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

/**
 * Signs in once to prove the credential, then keeps the account password encrypted
 * for later sign-ins. The account route issues no refresh token, so there is no
 * credential that could replace the password; the owner accepts that on every
 * connect and can remove it again with Disconnect.
 */
export async function connect(body: unknown) {
  const input = operationContracts.igpsport.connect.input.parse(body);
  assert(
    input.allowStoredPassword,
    'password_required',
    'iGPSPORT issues no refresh token, so keeping the import running needs your account password stored, encrypted, on this server. Accept that to continue, or import FIT files over USB instead.',
    409,
  );
  const generation = randomUUID();
  const probe = createIgpsportClient({
    credentials: { account: input.account, password: input.password },
  });
  const session = await probe.signIn(input.password).catch(ownerError);
  const config: Configuration = {
    generation,
    account: input.account.trim(),
    encryptedPassword: encrypt(input.password),
    encryptedSession: sealSession(session),
  };
  return transaction(async (tx) => {
    await saveConfiguration(tx, config);
    await markConnected(tx, config.account);
    // Rides left unimported by a fault that was never theirs get their attempts back.
    await resetRideAttempts(tx);
    // Ride identities are preserved, so reconnecting never re-imports known rides.
    // A running job is cancelled as well: host enqueue would otherwise hand back that
    // job with the previous account's cursor, and this one would start mid-history.
    await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null
      where plugin_id='igpsport' and status in ('queued','running','paused','disabled')`;
    await enqueue(
      tx,
      'igpsport',
      'igpsport-sync',
      { cursor: { page: 1, mode: 'history' }, generation },
      20,
    );
    return connectionStatus(tx);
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

/** Removes the stored credential and stops sync. Imported rides and their routes stay. */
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

/** Spacing between a run and the one that carries on with the next page. */
const CONTINUE_DELAY_MS = 5000;

/** A refused credential stops the schedule, as a refused Garmin key does. */
const PAUSING_CODES: ReadonlySet<string> = new Set(['credentials_rejected', 'credentials_missing']);

/** Every download and import this run has already spent, successful or not. */
const spent = (run: Omit<IgpsportRun, 'finishedAt'>) => run.imported + run.updated + run.failed;

async function importOneRide(
  client: IgpsportClient,
  ride: RideRow,
  run: Omit<IgpsportRun, 'finishedAt'>,
  dates: string[],
  pass: string,
) {
  try {
    const bytes = await client.downloadFit(await rideFitLink(client, ride.rideId));
    const result = await transaction((tx) => importRideFile(tx, { ride, bytes }));
    dates.push(result.localDate);
    if (result.outcome === 'imported') run.imported++;
    else if (result.outcome === 'updated') run.updated++;
    else run.skipped++;
  } catch (error) {
    // A rate limit or an unreachable provider stops the whole run; one unreadable ride must not.
    if (
      error instanceof IgpsportError &&
      (error.retryable || CONNECTION_FAULT_CODES.has(error.code))
    )
      throw error;
    run.failed++;
    const message =
      error instanceof RideImportError || error instanceof IgpsportError
        ? error.message
        : 'This ride could not be imported. Import its FIT file over USB.';
    if (run.issues.length < 10) run.issues.push(`${rideLabel(ride)}: ${message}`.slice(0, 400));
    // Counting the attempt keeps a permanently broken ride from blocking the history.
    await transaction((tx) => recordRideFailure(tx, ride.rideId, message.slice(0, 400), pass));
  }
}

/**
 * Read-only ownership check for the middle of a run. Disconnect cancels the job and
 * removes the credential, so without this the loop would keep downloading and importing
 * rides for an account the owner has already disconnected.
 */
async function ownershipHolds(job: Job, generation: string) {
  return transaction(async (tx) => {
    const current = await getConfiguration(tx);
    if (!current || current.generation !== generation) return false;
    const [lease] = await tx<{ status: string; lease_owner: string | null; lease_until: Date }[]>`
      select status,lease_owner,lease_until from host.jobs where id=${job.id}`;
    return (
      lease?.status === 'running' &&
      lease.lease_owner === job.lease_owner &&
      new Date(lease.lease_until).getTime() > Date.now()
    );
  });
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
  // A job enqueued for an account that has since been replaced carries a checkpoint
  // into history that is not this account's. Start that one over from page one.
  const enqueuedFor = job.payload?.generation;
  const resumed =
    typeof enqueuedFor === 'string' && enqueuedFor !== config.generation
      ? { page: 1, mode: 'history' as const }
      : parseSyncCursor(job.payload?.cursor);
  // A walk that spans several runs keeps one pass, so the rides it has listed stay
  // known until it reaches the last page.
  const cursor = { ...resumed, pass: resumed.pass ?? randomUUID() };
  const client = clientFor(config);
  const run = emptyRun();
  const dates: string[] = [];
  let pagesCompleted = 0;
  let pagesRead = 0;
  let reachedEnd = false;
  /** Set only by reading the listing's last page, which a recent pass can stop short of. */
  let readLastPage = false;
  let failure: IgpsportError | null = null;
  let abandoned = false;
  try {
    while (pagesRead < MAX_PAGES_PER_RUN && spent(run) < MAX_RIDES_PER_RUN) {
      if (!(await ownershipHolds(job, config.generation))) return;
      const page = parseRideList(
        await client.listRides(cursor.page + pagesCompleted, RIDE_PAGE_SIZE),
      );
      pagesRead++;
      const lastPage = page.rides.length < RIDE_PAGE_SIZE;
      const listed = page.rides.map((ride) => ride.rideId);
      const settled = await transaction(async (tx) => {
        await markRidesListed(tx, listed, cursor.pass);
        return settledRideIds(tx, listed, MAX_RIDE_ATTEMPTS);
      });
      const pending = page.rides.filter((ride) => !settled.has(ride.rideId));
      // A recent pass stops at the first page that needs nothing; history keeps
      // walking. A ride that failed on an older page still holds retries, so the pass
      // reads on until it is reached or its attempts are spent.
      if (cursor.mode === 'recent' && !pending.length) {
        const waiting = await transaction((tx) => outstandingRideCount(tx, MAX_RIDE_ATTEMPTS));
        if (!waiting) {
          reachedEnd = true;
          break;
        }
        pagesCompleted++;
        if (lastPage) {
          reachedEnd = true;
          readLastPage = true;
          break;
        }
        continue;
      }
      let attempted = 0;
      for (const ride of pending) {
        if (spent(run) >= MAX_RIDES_PER_RUN) break;
        // Checked before every download, so Disconnect stops the run instead of
        // only suppressing the status it would have written at the end.
        if (!(await ownershipHolds(job, config.generation))) {
          abandoned = true;
          break;
        }
        await importOneRide(client, ride, run, dates, cursor.pass);
        attempted++;
      }
      if (abandoned) return;
      // Leaving rides behind on this page means the next run starts on it again.
      if (attempted < pending.length) break;
      pagesCompleted++;
      if (lastPage) {
        reachedEnd = true;
        readLastPage = true;
        break;
      }
    }
  } catch (error) {
    if (!(error instanceof IgpsportError)) throw error;
    failure = error;
  }
  dates.sort();
  const settledCursor = nextCursor(cursor, pagesCompleted, reachedEnd);
  // A provider failure holds the job back: an outage or a rate limit must not become
  // a run that requeues itself immediately, and the escalating schedule counts failures.
  const attempts = failure ? job.attempts + 1 : 0;
  const retry = Boolean(failure?.retryable) && attempts < MAX_JOB_ATTEMPTS;
  const delayMs = failure
    ? (failure.retryAfterMs ?? retryDelay(attempts) * (0.8 + Math.random() * 0.4))
    : CONTINUE_DELAY_MS;
  await transaction(async (tx) => {
    if (!(await stillOurs(tx, job, config.generation))) return;
    if (run.imported || run.updated || run.skipped || run.failed)
      await recordRun(
        tx,
        { ...run, finishedAt: new Date().toISOString() },
        dates[0] ?? null,
        dates.at(-1) ?? null,
      );
    await recordError(tx, failure?.message ?? null);
    // This pass has now read the listing's last page, so it has seen every ride the
    // account still holds, however many runs the walk took. A ride it never listed is
    // gone from iGPSPORT: its retry record is dropped rather than keeping later passes
    // walking the whole history.
    if (readLastPage) await forgetMissingRides(tx, cursor.pass, MAX_RIDE_ATTEMPTS);
    // A credential the provider refuses will be refused again: pause instead of
    // signing in on every scheduled run, which could lock the account.
    const pausing = Boolean(failure && PAUSING_CODES.has(failure.code));
    if (pausing) await setPaused(tx, true);
    const status = pausing
      ? 'paused'
      : failure
        ? retry
          ? 'queued'
          : 'failed'
        : reachedEnd
          ? 'done'
          : 'queued';
    await tx`update host.jobs set status=${status},attempts=${attempts},
      error=${failure?.code ?? null},
      payload=${tx.json({ cursor: settledCursor, generation: config.generation } as never)},
      next_run_at=${new Date(Date.now() + delayMs)},
      lease_owner=null,lease_until=null,updated_at=now()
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
    const recent = await tx<{ created_at: Date; status: string; payload: unknown }[]>`
      select created_at,status,payload from host.jobs
      where plugin_id='igpsport' and kind='igpsport-sync'
      order by created_at desc limit ${SYNC_WAIT_HOURS_BY_FAILURES.length}`;
    const failures = recent.findIndex((entry) => entry.status !== 'failed');
    const waitHours =
      SYNC_WAIT_HOURS_BY_FAILURES[failures === -1 ? recent.length : failures] ??
      SYNC_WAIT_HOURS_BY_FAILURES.at(-1)!;
    const latest = recent[0];
    if (latest && Date.now() - latest.created_at.getTime() < waitHours * 3_600_000) return;
    // The last job's payload is the checkpoint. A history pass that stopped on a
    // failure resumes where it stopped; one that finished already left a recent cursor,
    // so starting over in recent mode would silently abandon the rest of the history.
    // An unreadable payload falls back to a full history walk, which re-reads pages
    // but imports nothing already known, rather than skipping the history.
    const payload = latest?.payload as { cursor?: unknown; generation?: unknown } | null;
    const cursor =
      payload?.generation === config.generation
        ? parseSyncCursor(payload.cursor)
        : { page: 1, mode: 'history' as const };
    await enqueue(tx, 'igpsport', 'igpsport-sync', { cursor, generation: config.generation }, 15);
  });
}

export const readStatus = (): Promise<IgpsportStatus> => status();
