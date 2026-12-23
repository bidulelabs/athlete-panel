import {
  igpsportRunSchema,
  type IgpsportConnection,
  type IgpsportRun,
  type IgpsportStatus,
} from '@athlete-panel/contracts';
import { z } from 'zod';
import { connection, readTransaction, type Transaction } from '../../packages/host/src/db';
import { decrypt, encrypt } from '../../packages/host/src/crypto';
import type { IgpsportSession } from './transport';

/**
 * The account password and the minted session live in the encrypted host setting,
 * never in this plugin's schema, so a dump of `igpsport.*` carries no credential.
 * `generation` changes on every connect, so a session or job left over from a
 * previous credential is ignored instead of being written back.
 */
const configurationSchema = z
  .object({
    generation: z.string(),
    account: z.string().min(3).max(255),
    encryptedPassword: z.string(),
    encryptedSession: z.string().optional(),
  })
  .strict();
export type Configuration = z.infer<typeof configurationSchema>;

const sessionSchema = z
  .object({ accessToken: z.string().min(16), expiresAt: z.number().finite() })
  .strict();

export async function getConfiguration(
  sql: Transaction | ReturnType<typeof connection> = connection(),
): Promise<Configuration | null> {
  const [row] = await sql<
    { value: unknown }[]
  >`select value from host.settings where key='igpsport'`;
  return row ? configurationSchema.parse(row.value) : null;
}

export async function saveConfiguration(tx: Transaction, config: Configuration) {
  await tx`insert into host.settings(key,value) values('igpsport',${tx.json(config)})
    on conflict(key) do update set value=excluded.value`;
}

export async function clearConfiguration(tx: Transaction) {
  await tx`delete from host.settings where key='igpsport'`;
}

export function readStoredSession(config: Configuration): IgpsportSession | null {
  if (!config.encryptedSession) return null;
  try {
    return sessionSchema.parse(JSON.parse(decrypt(config.encryptedSession)));
  } catch {
    // A session that cannot be read is replaced by signing in again.
    return null;
  }
}

/** Null when the stored password cannot be decrypted, which stops sync instead of looping. */
export function readStoredPassword(config: Configuration): string | null {
  try {
    return decrypt(config.encryptedPassword);
  } catch {
    return null;
  }
}

export function sealSession(session: IgpsportSession): string {
  return encrypt(JSON.stringify(session));
}

export async function storeSession(tx: Transaction, generation: string, session: IgpsportSession) {
  const config = await getConfiguration(tx);
  // A rotated credential invalidates a session minted for the previous one.
  if (!config || config.generation !== generation) return;
  await saveConfiguration(tx, { ...config, encryptedSession: sealSession(session) });
}

type ConnectionRow = {
  account_label: string | null;
  paused: boolean;
  last_sync_at: Date | null;
  imported_from: string | null;
  imported_to: string | null;
  last_run: unknown;
  last_error: string | null;
};

const connectionColumns = (sql: Transaction | ReturnType<typeof connection>) =>
  sql<ConnectionRow[]>`
    select account_label,paused,last_sync_at,imported_from::text,imported_to::text,
      last_run,last_error from igpsport.connection where singleton`;

function parseRun(value: unknown): IgpsportRun | null {
  return value === null || value === undefined ? null : igpsportRunSchema.parse(value);
}

export async function readIgpsportConnection(
  sql: Transaction | ReturnType<typeof connection> = connection(),
): Promise<IgpsportConnection> {
  const [row] = await connectionColumns(sql);
  const [config] = await sql<
    { value: unknown }[]
  >`select value from host.settings where key='igpsport'`;
  return {
    connected: Boolean(config),
    accountLabel: row?.account_label ?? null,
    paused: row?.paused ?? false,
    lastSyncAt: row?.last_sync_at?.toISOString() ?? null,
  };
}

export async function connectionStatus(tx: Transaction): Promise<IgpsportStatus> {
  const [row] = await connectionColumns(tx);
  const [rides] = await tx<{ imported: number; unimported: number }[]>`
    select count(*) filter (where activity_id is not null)::int as imported,
      count(*) filter (where activity_id is null)::int as unimported
    from igpsport.rides`;
  const [pending] = await tx<{ count: number }[]>`
    select count(*)::int from host.jobs
    where plugin_id='igpsport' and status in ('queued','running')`;
  return {
    ...(await readIgpsportConnection(tx)),
    importedFrom: row?.imported_from ?? null,
    importedTo: row?.imported_to ?? null,
    knownRides: rides?.imported ?? 0,
    unimportedRides: rides?.unimported ?? 0,
    syncing: (pending?.count ?? 0) > 0,
    lastRun: parseRun(row?.last_run),
    error: row?.last_error ?? null,
  };
}

export const status = () => readTransaction(connectionStatus);

export async function markConnected(tx: Transaction, accountLabel: string) {
  await tx`update igpsport.connection
    set account_label=${accountLabel},paused=false,last_error=null where singleton`;
}

export async function setPaused(tx: Transaction, paused: boolean) {
  await tx`update igpsport.connection set paused=${paused} where singleton`;
}

export async function recordError(tx: Transaction, message: string | null) {
  await tx`update igpsport.connection set last_error=${message} where singleton`;
}

export async function recordRun(
  tx: Transaction,
  run: IgpsportRun,
  from: string | null,
  to: string | null,
) {
  await tx`update igpsport.connection
    set last_run=${tx.json(run)},
      last_sync_at=now(),
      imported_from=least(imported_from,${from}::date),
      imported_to=greatest(imported_to,${to}::date)
    where singleton`;
}

export type RideIdentity = {
  ride_id: string;
  activity_id: string | null;
  fit_identity: string | null;
  fit_digest: string | null;
  local_date: string | null;
  attempts: number;
  issue: string | null;
};

export async function rideIdentity(tx: Transaction, rideId: string) {
  const [row] = await tx<RideIdentity[]>`
    select ride_id,activity_id,fit_identity,fit_digest,local_date::text,attempts,issue
    from igpsport.rides where ride_id=${rideId}`;
  return row ?? null;
}

/** Resolves the ride a recording already belongs to, whatever route imported it. */
export async function rideByFitIdentity(tx: Transaction, fitIdentity: string | null) {
  if (!fitIdentity) return null;
  const [row] = await tx<RideIdentity[]>`
    select ride_id,activity_id,fit_identity,fit_digest,local_date::text,attempts,issue
    from igpsport.rides where fit_identity=${fitIdentity}`;
  return row ?? null;
}

/**
 * Rides sync no longer needs to fetch: already imported, or attempted as often as
 * the policy allows. Excluding the second group would retry a permanently broken
 * ride on every run and never reach the rest of the history.
 */
export async function settledRideIds(tx: Transaction, rideIds: string[], maxAttempts: number) {
  const rows = rideIds.length
    ? await tx<{ ride_id: string }[]>`
        select ride_id from igpsport.rides
        where ride_id=any(${rideIds}::text[])
          and (activity_id is not null or attempts>=${maxAttempts})`
    : [];
  return new Set(rows.map((row) => row.ride_id));
}

export async function saveRideIdentity(
  tx: Transaction,
  record: Omit<RideIdentity, 'attempts' | 'issue'>,
) {
  await tx`insert into igpsport.rides(ride_id,activity_id,fit_identity,fit_digest,local_date,
      attempts,issue)
    values(${record.ride_id},${record.activity_id},${record.fit_identity},${record.fit_digest},
      ${record.local_date}::date,0,null)
    on conflict(ride_id) do update set activity_id=excluded.activity_id,
      fit_identity=excluded.fit_identity,fit_digest=excluded.fit_digest,
      local_date=excluded.local_date,attempts=0,issue=null`;
}

/** Counts one spent attempt and keeps the reason, so the page can name the ride. */
export async function recordRideFailure(
  tx: Transaction,
  rideId: string,
  issue: string,
  pass: string,
) {
  await tx`insert into igpsport.rides(ride_id,attempts,issue,listed_pass)
    values(${rideId},1,${issue},${pass})
    on conflict(ride_id) do update set attempts=igpsport.rides.attempts+1,issue=excluded.issue,
      listed_pass=excluded.listed_pass`;
}

/**
 * Records that this walk over the ride list saw these rides. Only rows already known
 * are stamped: a ride the account lists and sync imports or refuses writes its own row,
 * and counting every listed ride as known would misreport what is waiting to import.
 */
export async function markRidesListed(tx: Transaction, rideIds: string[], pass: string) {
  if (!rideIds.length) return;
  await tx`update igpsport.rides set listed_pass=${pass}
    where ride_id=any(${rideIds}::text[])`;
}

/** Re-keys a ride that was imported over USB before sync learned its provider id. */
export async function forgetRideId(tx: Transaction, rideId: string) {
  await tx`delete from igpsport.rides where ride_id=${rideId}`;
}

/**
 * How many rides still have retries left: unimported, attempted at least once and not
 * yet at the bound. While any exists, a recent pass keeps reading pages instead of
 * stopping at the first one that needs nothing, so a ride that failed on an older
 * page is reached again before its attempts lapse.
 */
export async function outstandingRideCount(tx: Transaction, maxAttempts: number) {
  const [row] = await tx<{ count: string }[]>`select count(*) from igpsport.rides
    where activity_id is null and attempts>0 and attempts<${maxAttempts}`;
  return Number(row?.count ?? 0);
}

/**
 * Forgets the retry records of rides this pass did not list, called once it has read
 * the listing's last page and so has seen every ride the account still holds — across
 * as many runs as that walk took. A ride deleted at iGPSPORT before its attempts ran
 * out would otherwise stay outstanding for good, and every later recent pass would walk
 * the whole history looking for it. Only unimported rides with a provider id are
 * forgotten: an imported ride keeps its identity, so it is never fetched twice, and a
 * ride listed again starts over with its attempts.
 */
export async function forgetMissingRides(tx: Transaction, pass: string, maxAttempts: number) {
  const rows = await tx<{ ride_id: string }[]>`delete from igpsport.rides
    where activity_id is null and attempts>0 and attempts<${maxAttempts}
      and ride_id ~ '^[1-9][0-9]{0,18}$'
      and (listed_pass is null or listed_pass<>${pass})
    returning ride_id`;
  return rows.length;
}

/**
 * Clears the attempt bound on rides that never produced an activity, so reconnecting
 * retries them. A ride can exhaust its attempts on a fault that was never its own —
 * a download host the allowlist refused, a field the provider renamed — and the
 * identities of imported rides are kept, so nothing already imported comes back.
 */
export async function resetRideAttempts(tx: Transaction) {
  await tx`update igpsport.rides set attempts=0,issue=null where activity_id is null`;
}

export async function clearRides(tx: Transaction) {
  await tx`delete from igpsport.rides`;
}

export async function resetConnectionState(tx: Transaction) {
  await tx`update igpsport.connection set account_label=null,paused=false,
    last_sync_at=null,imported_from=null,imported_to=null,last_run=null,last_error=null
    where singleton`;
}
