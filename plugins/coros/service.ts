import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  activitySchema,
  corosRegionSchema,
  corosStatusSchema,
  dateSchema,
  healthRecordSchema,
  operationContracts,
  type Activity,
  type CorosStatus,
  type EntityChange,
  type HealthRecord,
} from '@athlete-panel/contracts';
import { loadProfile, loadWorkspace, persistChanges } from '../../instance/services';
import { canonical, decrypt, digest, encrypt } from '../../packages/host/src/crypto';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { enqueue, MAX_JOB_ATTEMPTS, retryDelay, type Job } from '../../packages/host/src/jobs';
import { importedRecordCounts, preserveSportCorrection } from '../activity-records/public/server';
import { autoLinkImportedActivities, reconcileImportedCompletion } from '../training/public/server';
import { formatDateInTimeZone } from '../training/public/shared';
import {
  authorizationUrl,
  callTool,
  discoverEndpoints,
  exchangeCode,
  parseDailyHealth,
  parseFitness,
  parseRecovery,
  parseSleepOverview,
  parseTrainingLoad,
  MCP_MARKERS,
  readMcpReply,
  pkcePair,
  refreshTokens,
  registerClient,
  type McpTokens,
} from './mcp';
import {
  compactDay,
  neighbouringExternalIds,
  normalizeAnalyseDay,
  readActivityPage,
  readAnalyseDays,
  type ImportedActivity,
  type ImportedHealthRecord,
} from './normalize';
import {
  CorosError,
  createCorosClient,
  passwordDigest,
  type CorosReader,
  type CorosSession,
} from './transport';

const PLUGIN = 'coros';
/** Activities uploaded late (watch synced days later) are caught by the hourly recent window. */
const RECENT_DAYS = 30;
// 5,000 activities: far more than any import window holds.
const MAX_ACTIVITY_PAGES = 50;
const HISTORY_WINDOW_DAYS = 28;
const DEFAULT_HISTORY_DAYS = 365;
const RECENT_INTERVAL_MS = 60 * 60 * 1000;
const MCP_DAYS = 7;
/** Job generation and record account when only the MCP is connected, which names no account. */
const MCP_ONLY = 'coros-mcp';

const configurationSchema = z.object({
  generation: z.string(),
  email: z.string(),
  region: corosRegionSchema,
  encryptedPassword: z.string(),
  earliestDate: dateSchema,
  accountId: z.string().nullable(),
  paused: z.boolean(),
  lastSync: z.string().nullable(),
  lastError: z.string().nullable(),
  historyDone: z.boolean().default(false),
});
type Configuration = z.infer<typeof configurationSchema>;

const sleepSchema = z.object({
  /** Changes with each authorization: the MCP names no account, so another one may follow. */
  generation: z.string().default(''),
  clientId: z.string().nullable(),
  redirectUri: z.string().nullable(),
  encryptedTokens: z.string().nullable(),
  pending: z
    .object({ state: z.string(), encryptedVerifier: z.string(), createdAt: z.number() })
    .nullable(),
  lastSync: z.string().nullable(),
  lastError: z.string().nullable(),
});
type SleepConfiguration = z.infer<typeof sleepSchema>;
const emptySleep = (): SleepConfiguration => ({
  generation: '',
  clientId: null,
  redirectUri: null,
  encryptedTokens: null,
  pending: null,
  lastSync: null,
  lastError: null,
});

export type Sql = Transaction;
export const sql = () => connection() as unknown as Transaction;

export async function setting<T>(tx: Sql, key: string, schema: z.ZodType<T>): Promise<T | null> {
  const [row] = await tx<{ value: unknown }[]>`select value from host.settings where key=${key}`;
  return row ? schema.parse(row.value) : null;
}
export async function saveSetting(tx: Sql, key: string, value: unknown) {
  await tx`insert into host.settings(key,value) values(${key},${tx.json(value as never)})
    on conflict(key) do update set value=excluded.value`;
}
export const getConfiguration = (tx: Sql = sql()) => setting(tx, 'coros', configurationSchema);
const getSleep = async (tx: Sql = sql()) =>
  (await setting(tx, 'corosSleep', sleepSchema)) ?? emptySleep();

/** The authorizations in force. A job started under others must not act or save for these. */
export async function authorizations(tx: Sql = sql()) {
  const [config, sleep] = [await getConfiguration(tx), await getSleep(tx)];
  return {
    hub: config?.generation ?? null,
    mcp: sleep.encryptedTokens ? sleep.generation : null,
  };
}
export type Authorizations = Awaited<ReturnType<typeof authorizations>>;

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export async function today(tx: Sql) {
  const profile = await loadProfile(tx);
  return formatDateInTimeZone(new Date(), profile?.timezone ?? 'UTC');
}

function clientFor(config: Configuration, beforeWrite?: () => Promise<void>): CorosReader {
  return createCorosClient({
    beforeWrite,
    credentials: {
      email: config.email,
      passwordMd5: decrypt(config.encryptedPassword),
      region: config.region,
    },
    tokens: {
      async load() {
        const stored = await setting(
          sql(),
          'corosToken',
          z.object({ generation: z.string(), encrypted: z.string() }),
        );
        if (stored?.generation !== config.generation) return null;
        return JSON.parse(decrypt(stored.encrypted)) as CorosSession;
      },
      async save(session) {
        await saveSetting(sql(), 'corosToken', {
          generation: config.generation,
          encrypted: encrypt(JSON.stringify(session)),
        });
      },
    },
  });
}

/** Training Hub client for sending workouts, or null when no account is connected. */
export async function trainingHubClient(
  beforeWrite: () => Promise<void>,
): Promise<CorosReader | null> {
  const config = await getConfiguration();
  return config ? clientFor(config, beforeWrite) : null;
}

// ---------- Status ----------

export async function status(tx: Sql = sql()): Promise<CorosStatus> {
  const [config, sleep] = await Promise.all([getConfiguration(tx), getSleep(tx)]);
  const counts = await importedRecordCounts(tx, 'coros');
  const [job] = await tx<{ kind: string; status: string; progress: { label?: string } | null }[]>`
    select kind,status,progress from host.jobs where plugin_id=${PLUGIN}
    and kind in ('coros-recent','coros-history') and status<>'cancelled' order by updated_at desc limit 1`;
  return corosStatusSchema.parse({
    connected: !!config,
    email: config?.email ?? null,
    region: config?.region ?? null,
    paused: config?.paused ?? false,
    earliestDate: config?.earliestDate ?? null,
    lastSync: config?.lastSync ?? null,
    lastError: config?.lastError ?? null,
    historyDone: config?.historyDone ?? false,
    sleep: {
      connected: !!sleep.encryptedTokens,
      lastSync: sleep.lastSync,
      lastError: sleep.lastError,
    },
    ...counts,
    job: job ? { kind: job.kind, status: job.status, label: job.progress?.label ?? null } : null,
  });
}

// ---------- Owner operations ----------

export async function configure(body: unknown) {
  const input = operationContracts.coros.configure.input.parse(body);
  const passwordMd5 = passwordDigest(input.password);
  // Check the credentials before saving anything, so a typo never pauses an existing import.
  const probe = createCorosClient({
    credentials: { email: input.email, passwordMd5, region: input.region },
  });
  let accountId: string;
  try {
    accountId = await probe.userId();
  } catch (error) {
    throw publicError(error);
  }
  return transaction(async (tx) => {
    const old = await getConfiguration(tx);
    assert(
      !old?.accountId || old.accountId === accountId,
      'account_mismatch',
      'These credentials belong to a different COROS account. Disconnect first.',
      409,
    );
    const config: Configuration = {
      generation: randomBytes(16).toString('hex'),
      email: input.email,
      region: input.region,
      encryptedPassword: encrypt(passwordMd5),
      earliestDate:
        input.earliestDate ?? old?.earliestDate ?? addDays(await today(tx), -DEFAULT_HISTORY_DAYS),
      accountId,
      paused: false,
      lastSync: old?.lastSync ?? null,
      lastError: null,
      historyDone: old?.historyDone ?? false,
    };
    await saveSetting(tx, 'coros', config);
    await tx`delete from host.settings where key='corosToken'`;
    // Entries the connected MCP sent must stay known, or the Training Hub would send them again.
    if (!old && !(await getSleep(tx)).encryptedTokens)
      await tx`delete from host.settings where key='corosWorkouts'`;
    await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null
      where plugin_id=${PLUGIN} and status in ('queued','paused','failed')`;
    await enqueue(tx, PLUGIN, 'coros-recent', { generation: config.generation }, 30);
    if (!config.historyDone)
      await enqueue(
        tx,
        PLUGIN,
        'coros-history',
        { generation: config.generation, from: config.earliestDate, to: await today(tx) },
        10,
      );
    return status(tx);
  });
}

export async function sync(body: unknown) {
  const input = operationContracts.coros.sync.input.parse(body);
  return transaction(async (tx) => {
    const config = await getConfiguration(tx);
    assert(config, 'not_connected', 'Connect COROS first.', 409);
    assert(!config.paused, 'paused', 'Resume COROS sync first.', 409);
    if (input.mode === 'recent') {
      await enqueue(tx, PLUGIN, 'coros-recent', { generation: config.generation }, 30);
    } else {
      const to = input.to ?? (await today(tx));
      const from = input.from ?? config.earliestDate;
      assert(from <= to, 'invalid_range', 'The start date must come before the end date.');
      await enqueue(tx, PLUGIN, 'coros-history', { generation: config.generation, from, to }, 20);
    }
    return status(tx);
  });
}

export async function pause(body: unknown) {
  const { paused } = operationContracts.coros.pause.input.parse(body);
  return transaction(async (tx) => {
    const config = await getConfiguration(tx);
    assert(config, 'not_connected', 'Connect COROS first.', 409);
    await saveSetting(tx, 'coros', { ...config, paused });
    await tx`update host.jobs set status=${paused ? 'paused' : 'queued'},next_run_at=now()
      where plugin_id=${PLUGIN} and status=${paused ? 'queued' : 'paused'}`;
    return status(tx);
  });
}

/** Removes credentials and stops sync; imported history stays. */
export async function disconnect() {
  return transaction(async (tx) => {
    // The sent-workout tracking points into this account's calendar: kept, it could make a
    // later account delete entries it never received.
    await tx`delete from host.settings where key in ('coros','corosToken','corosSleep','corosWorkouts')`;
    await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null
      where plugin_id=${PLUGIN} and status in ('queued','running','paused','failed')`;
    return status(tx);
  });
}

// ---------- Sleep authorization (official COROS MCP) ----------

function redirectUri() {
  const origin = process.env.APP_ORIGIN;
  assert(origin, 'origin_unconfigured', 'APP_ORIGIN is required to connect sleep data.', 503);
  return new URL('/api/coros/oauth', origin).toString();
}

export async function sleepAuthorize() {
  const uri = redirectUri();
  const endpoints = await discoverEndpoints().catch((error: unknown) => {
    throw publicError(error);
  });
  const current = await getSleep();
  const clientId =
    current.clientId && current.redirectUri === uri
      ? current.clientId
      : await registerClient(endpoints, uri).catch((error: unknown) => {
          throw publicError(error);
        });
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(24).toString('base64url');
  await transaction(async (tx) =>
    saveSetting(tx, 'corosSleep', {
      ...(await getSleep(tx)),
      clientId,
      redirectUri: uri,
      pending: { state, encryptedVerifier: encrypt(verifier), createdAt: Date.now() },
    }),
  );
  return { url: authorizationUrl(endpoints, { clientId, redirectUri: uri, state, challenge }) };
}

/** Compares digests, which have one length, in constant time. */
const sameSecret = (given: string | null, expected: string) =>
  given !== null && timingSafeEqual(Buffer.from(digest(given)), Buffer.from(digest(expected)));

/** OAuth redirect target. Returns the path to send the browser back to. */
// The browser comes back from COROS without the SameSite=Strict session cookie, so the
// one-time state, created by an owner operation, is what authorizes this request.
export async function completeSleepAuthorization(params: URLSearchParams) {
  const state = params.get('state');
  const { sleep, pending } = await transaction(async (tx) => {
    const current = await getSleep(tx);
    const valid =
      current.pending &&
      sameSecret(state, current.pending.state) &&
      Date.now() - current.pending.createdAt <= 15 * 60_000;
    if (!valid) return { sleep: current, pending: null };
    await saveSetting(tx, 'corosSleep', { ...current, pending: null });
    return { sleep: current, pending: current.pending };
  });
  if (!state || !pending) return '/coros?sleep=expired';
  const code = params.get('code');
  if (!code || !sleep.clientId || !sleep.redirectUri) return '/coros?sleep=denied';
  const endpoints = await discoverEndpoints();
  const tokens = await exchangeCode(endpoints, {
    clientId: sleep.clientId,
    code,
    redirectUri: sleep.redirectUri,
    verifier: decrypt(pending.encryptedVerifier),
  });
  await transaction(async (tx) => {
    // Another account may have signed in: nothing sent through the previous one can be trusted.
    await forgetMcpWorkouts(tx);
    await saveSetting(tx, 'corosSleep', {
      ...(await getSleep(tx)),
      generation: randomBytes(16).toString('hex'),
      encryptedTokens: encrypt(JSON.stringify(tokens)),
      pending: null,
      lastError: null,
    });
    const config = await getConfiguration(tx);
    if (!config?.paused)
      await enqueue(tx, PLUGIN, 'coros-recent', { generation: config?.generation ?? MCP_ONLY }, 30);
  });
  return '/coros?sleep=connected';
}

/**
 * Keeps only the Training Hub entries: the next MCP authorization may be another account. The
 * forgotten ones are listed for removal in the COROS app, since they may be sent again.
 */
async function forgetMcpWorkouts(tx: Sql) {
  await tx`update host.settings set value=value||jsonb_build_object(
      'workouts',(
        select coalesce(jsonb_object_agg(id,entry),'{}'::jsonb)
        from jsonb_each(value->'workouts') as w(id,entry) where entry->>'channel'='hub'),
      'orphans',(value->'orphans')||(
        select coalesce(jsonb_agg(jsonb_build_object('date',entry->'date','title',entry->'title')),'[]'::jsonb)
        from jsonb_each(value->'workouts') as w(id,entry)
        where entry->>'channel'<>'hub' and entry->>'idInPlan' is not null and entry->>'date' is not null))
    where key='corosWorkouts'`;
}

export async function sleepDisconnect() {
  return transaction(async (tx) => {
    const current = await getSleep(tx);
    await saveSetting(tx, 'corosSleep', { ...current, encryptedTokens: null, pending: null });
    await forgetMcpWorkouts(tx);
    return status(tx);
  });
}

export async function sleepAccessToken(): Promise<string | null> {
  const sleep = await getSleep();
  if (!sleep.encryptedTokens || !sleep.clientId) return null;
  const tokens = JSON.parse(decrypt(sleep.encryptedTokens)) as McpTokens;
  if (tokens.expiresAt - Date.now() > 5 * 60_000) return tokens.accessToken;
  if (!tokens.refreshToken)
    throw new CorosError(
      'credentials_rejected',
      'COROS sleep authorization expired. Reconnect it.',
    );
  const renewed = await refreshTokens(await discoverEndpoints(), {
    clientId: sleep.clientId,
    refreshToken: tokens.refreshToken,
  });
  const next = { ...renewed, refreshToken: renewed.refreshToken ?? tokens.refreshToken };
  return transaction(async (tx) => {
    const current = await getSleep(tx);
    // Disconnected or reconnected meanwhile: saving would bring the previous account back.
    if (!current.encryptedTokens || current.generation !== sleep.generation) return null;
    await saveSetting(tx, 'corosSleep', {
      ...current,
      encryptedTokens: encrypt(JSON.stringify(next)),
    });
    return next.accessToken;
  });
}

async function fetchSleep(accountId: string, endDate: string): Promise<ImportedHealthRecord[]> {
  const token = await sleepAccessToken();
  if (!token) return [];
  const startDate = addDays(endDate, -(MCP_DAYS - 1));
  const overview = await callTool(token, 'querySleepOverview', {
    startDate: compactDay(startDate),
    endDate: compactDay(endDate),
  });
  const daily = await callTool(token, 'queryDailyHealthData', { days: MCP_DAYS });
  // Fitness and recovery are today's values only: their history builds up one day at a time.
  const fitness = await callTool(token, 'queryEvoLab', { section: 'overview' });
  const recovery = await callTool(token, 'queryEvoLab', { section: 'recovery' });
  const load = await callTool(token, 'queryEvoLab', { section: 'trainingLoad', days: MCP_DAYS });
  return [
    ...readMcpReply(
      overview,
      parseSleepOverview(overview, accountId),
      MCP_MARKERS.sleepOverview,
      'a sleep overview',
    ),
    ...readMcpReply(
      daily,
      parseDailyHealth(daily, accountId),
      MCP_MARKERS.dailyHealth,
      'daily health',
    ),
    ...readMcpReply(
      fitness,
      parseFitness(fitness, endDate, accountId),
      MCP_MARKERS.fitness,
      'a fitness assessment',
    ),
    ...readMcpReply(
      recovery,
      parseRecovery(recovery, endDate, accountId),
      MCP_MARKERS.recovery,
      'a recovery status',
    ),
    ...readMcpReply(
      load,
      parseTrainingLoad(load, accountId),
      MCP_MARKERS.trainingLoad,
      'a training load',
    ),
  ];
}

// ---------- Fetching from the Training Hub ----------

async function fetchActivities(client: CorosReader, accountId: string, from: string, to: string) {
  const activities: ImportedActivity[] = [];
  for (let page = 1; page <= MAX_ACTIVITY_PAGES; page++) {
    const data = await client.get('/activity/query', {
      pageNumber: page,
      size: 100,
      startDay: compactDay(from),
      endDay: compactDay(to),
    });
    const { activities: found, pages } = readActivityPage(data, accountId);
    activities.push(...found);
    if (pages > MAX_ACTIVITY_PAGES)
      throw new CorosError('invalid_payload', 'COROS lists more activities than one import takes.');
    if (!found.length || page >= pages) return activities;
  }
  return activities;
}

async function fetchAnalyse(client: CorosReader, accountId: string, from: string, to: string) {
  const data = await client.get('/analyse/query', {
    startDay: compactDay(from),
    endDay: compactDay(to),
  });
  const days = readAnalyseDays(data);
  const records = new Map<string, ImportedHealthRecord>();
  for (const record of days.flatMap((day) => normalizeAnalyseDay(day, accountId)))
    if (!records.has(record.externalId) && record.localDate >= from && record.localDate <= to)
      records.set(record.externalId, record);
  return [...records.values()];
}

// ---------- Persistence ----------

export type ImportResult = { activityIds: string[]; created: string[] };

/** One record per day and metric: the MCP and the Training Hub both report some of them. */
export function uniqueHealth(records: ImportedHealthRecord[]) {
  return [...new Map(records.map((record) => [record.externalId, record])).values()];
}

/**
 * The stored record each import updates, by external id: its exact match, or the same activity
 * from the other source, nearest start first. A record stands for one import only: two starts
 * seconds apart within one source are two devices, and both must stay.
 */
function matchStored(activities: ImportedActivity[], records: Activity[]) {
  const byExternalId = new Map(records.map((record) => [record.externalId, record]));
  const matches = new Map<string, Activity>();
  const taken = new Set<string>();
  const match = (externalId: string, record: Activity) => {
    matches.set(externalId, record);
    taken.add(record.id);
  };
  for (const { externalId } of activities) {
    const exact = byExternalId.get(externalId);
    if (exact) match(externalId, exact);
  }
  const neighbours = activities
    .flatMap((imported) =>
      neighbouringExternalIds(imported.externalId).map((id, rank) => ({ imported, id, rank })),
    )
    .sort((a, b) => a.rank - b.rank);
  for (const { imported, id } of neighbours) {
    const record = byExternalId.get(id);
    if (!record || taken.has(record.id) || matches.has(imported.externalId)) continue;
    if ((record.provenance?.source === 'fit') !== (imported.provenance?.source === 'fit'))
      match(imported.externalId, record);
  }
  return matches;
}

/**
 * Upserts COROS facts. A FIT upload is the most detailed source for an activity, so the API
 * summary never overwrites an activity that came from a FIT file.
 */
export async function persistImports(
  tx: Transaction,
  activities: ImportedActivity[],
  health: ImportedHealthRecord[],
): Promise<ImportResult> {
  const state = await loadWorkspace(tx, undefined, {
    records: 'linked',
    activityExternalIds: activities.flatMap((item) => [
      item.externalId,
      ...neighbouringExternalIds(item.externalId),
    ]),
    healthExternalIds: health.map((item) => item.externalId),
  });
  const changes: EntityChange[] = [];
  const activityIds: string[] = [];
  const created: string[] = [];
  const createdDates = new Set<string>();
  const stored = matchStored(activities, state.activities);
  for (const imported of activities) {
    const old = stored.get(imported.externalId);
    if (old?.provenance?.source === 'fit' && imported.provenance?.source !== 'fit') {
      activityIds.push(old.id);
      continue;
    }
    const next: Activity = preserveSportCorrection(
      activitySchema.parse({
        ...imported,
        id: old?.id ?? crypto.randomUUID(),
        revision: old?.revision ?? 1,
      }),
      old,
    );
    activityIds.push(next.id);
    if (old && canonical(old) === canonical(next)) continue;
    if (old) next.revision = old.revision + 1;
    else {
      created.push(next.id);
      createdDates.add(next.localDate);
    }
    changes.push({ entity: 'activity', id: next.id, before: old ?? null, after: next });
    const linked =
      old && state.workouts.find((workout) => workout.completion?.activityId === next.id);
    const correction = linked ? reconcileImportedCompletion(linked, next) : null;
    if (correction) changes.push(correction);
  }
  for (const imported of health) {
    const old = state.health.find((record) => record.externalId === imported.externalId);
    const next: HealthRecord = healthRecordSchema.parse({
      ...imported,
      id: old?.id ?? crypto.randomUUID(),
      revision: old?.revision ?? 1,
    });
    if (old && canonical(old) === canonical(next)) continue;
    if (old) next.revision = old.revision + 1;
    changes.push({ entity: 'health', id: next.id, before: old ?? null, after: next });
  }
  if (changes.length) await persistChanges(changes, tx);
  if (created.length) await autoLinkImportedActivities(tx, [...createdDates], created);
  return { activityIds, created };
}

// ---------- Worker ----------

function publicError(error: unknown) {
  if (error instanceof CorosError)
    return Object.assign(new Error(error.message), {
      code: error.code,
      status: error.code === 'credentials_rejected' ? 401 : 502,
    });
  return error;
}

const jobPayload = z.object({
  generation: z.string(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

/** Leaves the job untouched unless this worker still holds its lease. */
export async function holdsLease(tx: Transaction, job: Job) {
  const [lease] = await tx<
    { status: string; lease_owner: string | null; lease_until: Date | null }[]
  >`
    select status,lease_owner,lease_until from host.jobs where id=${job.id} for update`;
  return (
    lease?.status === 'running' &&
    lease.lease_owner === job.lease_owner &&
    !!lease.lease_until &&
    new Date(lease.lease_until).getTime() > Date.now()
  );
}

/** Hourly import when the MCP is connected without the Training Hub: no activities, no history. */
async function runMcpOnlyJob(job: Job) {
  const end = await today(sql());
  const started = await authorizations();
  let records: ImportedHealthRecord[] = [];
  let failure: string | null = null;
  try {
    records = await fetchSleep(MCP_ONLY, end);
  } catch (error) {
    failure = sleepFailure(error);
  }
  await transaction(async (tx) => {
    if (!(await holdsLease(tx, job))) return;
    const sleep = await getSleep(tx);
    if (!sleep.encryptedTokens) {
      await tx`update host.jobs set status='cancelled',lease_owner=null,lease_until=null where id=${job.id}`;
      return;
    }
    if (sleep.generation !== started.mcp) {
      // These records belong to the previous authorization: read them again with the new one.
      await tx`update host.jobs set status='queued',next_run_at=now(),lease_owner=null,lease_until=null where id=${job.id}`;
      return;
    }
    await persistImports(tx, [], uniqueHealth(records));
    await saveSetting(tx, 'corosSleep', {
      ...sleep,
      lastError: failure,
      lastSync: failure ? sleep.lastSync : new Date().toISOString(),
    });
    await tx`update host.jobs set status=${failure ? 'failed' : 'completed'},error=${failure},
      progress=${tx.json({ label: `${addDays(end, -(MCP_DAYS - 1))} – ${end}` })},
      lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
  });
}

const sleepFailure = (error: unknown) =>
  error instanceof CorosError ? error.message : 'Sleep data could not be imported.';

export async function runCorosJob(job: Job) {
  const payload = jobPayload.parse(job.payload);
  const config = await getConfiguration();
  if (!config && payload.generation === MCP_ONLY) return runMcpOnlyJob(job);
  if (!config || config.paused || config.generation !== payload.generation) {
    await transaction(async (tx) => {
      if (await holdsLease(tx, job))
        await tx`update host.jobs set status=${config?.paused ? 'paused' : 'cancelled'},lease_owner=null,lease_until=null where id=${job.id}`;
    });
    return;
  }
  const client = clientFor(config);
  try {
    const accountId = config.accountId ?? (await client.userId());
    const end = await today(sql());
    let from: string, to: string;
    if (job.kind === 'coros-recent') {
      from = addDays(end, -(RECENT_DAYS - 1));
      to = end;
    } else {
      to = payload.to ?? end;
      from = [addDays(to, -(HISTORY_WINDOW_DAYS - 1)), payload.from ?? config.earliestDate]
        .sort()
        .at(-1)!;
    }
    const activities = await fetchActivities(client, accountId, from, to);
    const health = await fetchAnalyse(client, accountId, from, to);
    const started = await authorizations();
    let sleep: ImportedHealthRecord[] = [];
    let sleepError: string | null = null;
    if (job.kind === 'coros-recent') {
      try {
        sleep = await fetchSleep(accountId, end);
      } catch (error) {
        // Sleep comes from a separate authorization; its failure must not block activities.
        sleepError = sleepFailure(error);
      }
    }
    await transaction(async (tx) => {
      if (!(await holdsLease(tx, job))) return;
      const sameMcp = (await authorizations(tx)).mcp === started.mcp;
      // Later wins: the MCP figure for today is fresher than the Training Hub's.
      await persistImports(tx, activities, uniqueHealth([...health, ...(sameMcp ? sleep : [])]));
      const current = await getConfiguration(tx);
      if (current?.generation !== config.generation) return;
      const historyStart = payload.from ?? config.earliestDate;
      const historyContinues = job.kind === 'coros-history' && from > historyStart;
      await saveSetting(tx, 'coros', {
        ...current,
        accountId,
        lastError: null,
        lastSync: new Date().toISOString(),
        historyDone: current.historyDone || (job.kind === 'coros-history' && !historyContinues),
      });
      if (job.kind === 'coros-recent') {
        const currentSleep = await getSleep(tx);
        if (currentSleep.encryptedTokens && sameMcp)
          await saveSetting(tx, 'corosSleep', {
            ...currentSleep,
            lastError: sleepError,
            lastSync: sleepError ? currentSleep.lastSync : new Date().toISOString(),
          });
      }
      const label = `${from} – ${to}`;
      if (historyContinues)
        await tx`update host.jobs set payload=${tx.json({ ...payload, to: addDays(from, -1) })},
          progress=${tx.json({ label })},status='queued',attempts=0,error=null,lease_owner=null,lease_until=null,
          next_run_at=now()+interval '2 seconds',updated_at=now() where id=${job.id}`;
      else
        await tx`update host.jobs set progress=${tx.json({ label })},status='completed',error=null,
          lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
      // The MCP was connected again during the run: read its data now, not in an hour.
      if (job.kind === 'coros-recent' && !sameMcp && (await getSleep(tx)).encryptedTokens)
        await enqueue(tx, PLUGIN, 'coros-recent', { generation: config.generation }, 30);
    });
  } catch (error) {
    const known = error instanceof CorosError ? error : null;
    if (!known)
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'coros_import_failed',
          type: error instanceof Error ? error.name : 'Unknown',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    const message = known?.message ?? 'COROS import failed. Nothing from this window was saved.';
    const attempts = job.attempts + 1;
    const retry = (known?.retryable ?? !known) && attempts < MAX_JOB_ATTEMPTS;
    const delay = known?.retryAfterMs ?? retryDelay(attempts);
    await transaction(async (tx) => {
      if (!(await holdsLease(tx, job))) return;
      await tx`update host.jobs set status=${retry ? 'queued' : 'failed'},attempts=${attempts},error=${message},
        next_run_at=${new Date(Date.now() + delay)},lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
      const current = await getConfiguration(tx);
      if (!current) return;
      const rejected = known?.code === 'credentials_rejected';
      await saveSetting(tx, 'coros', {
        ...current,
        lastError: message,
        paused: rejected || current.paused,
      });
      if (rejected)
        await tx`update host.jobs set status='paused',lease_owner=null,lease_until=null
          where plugin_id=${PLUGIN} and status='queued'`;
    });
  }
}

/** Worker tick (every 30 s): one recent import per hour while connected. */
export async function scheduleRecent() {
  await transaction(async (tx) => {
    const config = await getConfiguration(tx);
    if (config ? config.paused : !(await getSleep(tx)).encryptedTokens) return;
    const [latest] = await tx<{ created_at: Date }[]>`
      select created_at from host.jobs where plugin_id=${PLUGIN} and kind='coros-recent'
      order by created_at desc limit 1`;
    if (!latest || Date.now() - latest.created_at.getTime() >= RECENT_INTERVAL_MS)
      await enqueue(tx, PLUGIN, 'coros-recent', { generation: config?.generation ?? MCP_ONLY }, 30);
  });
}

// ---------- FIT upload ----------

export async function importFitActivity(activity: ImportedActivity) {
  return transaction(async (tx) => {
    const result = await persistImports(tx, [activity], []);
    const id = result.activityIds[0]!;
    return { activityId: id, created: result.created.includes(id), localDate: activity.localDate };
  });
}

export async function fitContext() {
  const [profile, config] = await Promise.all([loadProfile(), getConfiguration()]);
  return { timeZone: profile?.timezone ?? 'UTC', accountId: config?.accountId ?? 'coros-fit' };
}
