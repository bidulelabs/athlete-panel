import {
  igpsportAuthModeSchema,
  igpsportRunSchema,
  type IgpsportConnection,
  type IgpsportRun,
  type IgpsportStatus,
} from '@athlete-panel/contracts';
import { z } from 'zod';
import {
  connection,
  readTransaction,
  type Transaction,
} from '../../packages/host/src/db';
import { decrypt, encrypt } from '../../packages/host/src/crypto';
import type { IgpsportSession } from './transport';

/**
 * Credentials live in the encrypted host setting, never in this plugin's schema,
 * so a dump of `igpsport.*` carries no secret. `authMode` records whether the
 * owner's password had to be kept: with a refresh token it is discarded.
 */
const configurationSchema = z
  .object({
    generation: z.string(),
    account: z.string().min(3).max(255),
    authMode: igpsportAuthModeSchema,
    encryptedPassword: z.string().optional(),
    encryptedSession: z.string().optional(),
  })
  .strict();
export type Configuration = z.infer<typeof configurationSchema>;

const sessionSchema = z
  .object({
    accessToken: z.string().min(16),
    refreshToken: z.string().min(16).nullable(),
    expiresAt: z.number().finite(),
    memberId: z.string().nullable(),
  })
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

export function readStoredPassword(config: Configuration): string | null {
  if (!config.encryptedPassword) return null;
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
  auth_mode: string | null;
  paused: boolean;
  last_sync_at: Date | null;
  imported_from: string | null;
  imported_to: string | null;
  last_run: unknown;
  last_error: string | null;
};

function parseRun(value: unknown): IgpsportRun | null {
  return value === null || value === undefined ? null : igpsportRunSchema.parse(value);
}

export async function readIgpsportConnection(
  sql: Transaction | ReturnType<typeof connection> = connection(),
): Promise<IgpsportConnection> {
  const [row] = await sql<ConnectionRow[]>`
    select account_label,auth_mode,paused,last_sync_at,imported_from::text,imported_to::text,
      last_run,last_error from igpsport.connection where singleton`;
  const [config] = await sql<
    { value: unknown }[]
  >`select value from host.settings where key='igpsport'`;
  return {
    connected: Boolean(config),
    accountLabel: row?.account_label ?? null,
    authMode: igpsportAuthModeSchema.nullable().parse(row?.auth_mode ?? null),
    paused: row?.paused ?? false,
    lastSyncAt: row?.last_sync_at?.toISOString() ?? null,
  };
}

export async function connectionStatus(tx: Transaction): Promise<IgpsportStatus> {
  const [row] = await tx<ConnectionRow[]>`
    select account_label,auth_mode,paused,last_sync_at,imported_from::text,imported_to::text,
      last_run,last_error from igpsport.connection where singleton`;
  const [rides] = await tx<{ count: number }[]>`select count(*)::int from igpsport.rides`;
  const [pending] = await tx<{ count: number }[]>`
    select count(*)::int from host.jobs
    where plugin_id='igpsport' and status in ('queued','running')`;
  return {
    ...(await readIgpsportConnection(tx)),
    importedFrom: row?.imported_from ?? null,
    importedTo: row?.imported_to ?? null,
    knownRides: rides?.count ?? 0,
    syncing: (pending?.count ?? 0) > 0,
    lastRun: parseRun(row?.last_run),
    error: row?.last_error ?? null,
  };
}

export const status = () => readTransaction(connectionStatus);

export async function markConnected(
  tx: Transaction,
  accountLabel: string,
  authMode: IgpsportStatus['authMode'],
) {
  await tx`update igpsport.connection
    set account_label=${accountLabel},auth_mode=${authMode},paused=false,last_error=null
    where singleton`;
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
  activity_id: string;
  fit_identity: string | null;
  fit_digest: string | null;
  local_date: string | null;
  issue: string | null;
};

export async function rideIdentities(tx: Transaction, rideIds: string[]) {
  if (!rideIds.length) return new Map<string, RideIdentity>();
  const rows = await tx<RideIdentity[]>`
    select ride_id,activity_id,fit_identity,fit_digest,local_date::text,issue
    from igpsport.rides where ride_id=any(${rideIds}::text[])`;
  return new Map(rows.map((row) => [row.ride_id, row]));
}

/** Resolves the ride a recording already belongs to, whatever route imported it. */
export async function rideByFitIdentity(tx: Transaction, fitIdentity: string | null) {
  if (!fitIdentity) return null;
  const [row] = await tx<RideIdentity[]>`
    select ride_id,activity_id,fit_identity,fit_digest,local_date::text,issue
    from igpsport.rides where fit_identity=${fitIdentity}`;
  return row ?? null;
}

export async function knownRideIds(tx: Transaction, rideIds: string[]) {
  const rows = rideIds.length
    ? await tx<{ ride_id: string }[]>`
        select ride_id from igpsport.rides where ride_id=any(${rideIds}::text[]) and issue is null`
    : [];
  return new Set(rows.map((row) => row.ride_id));
}

export async function saveRideIdentity(
  tx: Transaction,
  record: Omit<RideIdentity, 'issue'> & { issue?: string | null },
) {
  await tx`insert into igpsport.rides(ride_id,activity_id,fit_identity,fit_digest,local_date,issue)
    values(${record.ride_id},${record.activity_id},${record.fit_identity},${record.fit_digest},
      ${record.local_date}::date,${record.issue ?? null})
    on conflict(ride_id) do update set fit_identity=excluded.fit_identity,
      fit_digest=excluded.fit_digest,local_date=excluded.local_date,issue=excluded.issue`;
}

/** Re-keys a ride that was imported by hand before sync learned its provider id. */
export async function forgetRideId(tx: Transaction, rideId: string) {
  await tx`delete from igpsport.rides where ride_id=${rideId}`;
}

export async function clearRides(tx: Transaction) {
  await tx`delete from igpsport.rides`;
}

export async function resetConnectionState(tx: Transaction) {
  await tx`update igpsport.connection set account_label=null,auth_mode=null,paused=false,
    last_sync_at=null,imported_from=null,imported_to=null,last_run=null,last_error=null
    where singleton`;
}
