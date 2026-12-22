import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  corosWorkoutSyncSchema,
  operationContracts,
  dateSchema,
  type CorosWorkoutSync,
  type Workout,
} from '@athlete-panel/contracts';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { transaction } from '../../packages/host/src/db';
import { enqueue, type Job } from '../../packages/host/src/jobs';
import { effectiveDate } from '../training/public/server';
import { callTool } from './mcp';
import { compactDay } from './normalize';
import { programFingerprint, toHubProgram, type HubProgram } from './hub-export';
import { findScheduled, removeScheduled, scheduleProgram } from './hub-schedule';
import {
  addDays,
  authorizations,
  getConfiguration,
  holdsLease,
  saveSetting,
  setting,
  sleepAccessToken,
  sql,
  today,
  trainingHubClient,
  type Authorizations,
  type Sql,
} from './service';
import { CorosError, type CorosReader } from './transport';
import {
  courseFingerprint,
  parseIdInPlan,
  signCourse,
  toCorosCourse,
  type CorosCourse,
} from './workout-export';

const PLUGIN = 'coros';
const JOB = 'coros-workouts';
/** COROS schedules from today through today + 90 days; one day of margin for time zones. */
const WINDOW_DAYS = 89;
const RETRY_MS = 60 * 60 * 1000;
// Each workout takes 3 to 5 paced calls: a run must end well inside the 3-minute job lease.
const PER_RUN = 10;
const CHECK_INTERVAL_MS = 2 * 60 * 1000;
let lastCheck = 0;

const trackedSchema = z.object({
  /** mcp: official MCP; hub: Training Hub web API, for what the MCP refuses. */
  channel: z.enum(['mcp', 'hub']).default('mcp'),
  idInPlan: z.string().nullable(),
  hub: z.object({ planId: z.string(), planProgramId: z.string() }).nullable().default(null),
  /** Sent in the description of an MCP entry, the only proof that an entry is this one. */
  code: z.string().nullable().default(null),
  date: dateSchema.nullable(),
  fingerprint: z.string().nullable(),
  title: z.string(),
  failure: z.object({ fingerprint: z.string(), message: z.string(), at: z.number() }).nullable(),
});
type Tracked = z.infer<typeof trackedSchema>;
type Channel = Tracked['channel'];
/** The last time a connection could not sign in, and the authorization it was using. */
const refusalSchema = z
  .object({ authorization: z.string(), message: z.string(), at: z.number() })
  .nullable()
  .default(null);
const storeSchema = z.object({
  enabled: z.boolean().default(false),
  workouts: z.record(z.string(), trackedSchema),
  orphans: z.array(z.object({ date: dateSchema, title: z.string() })),
  refusals: z.object({ mcp: refusalSchema, hub: refusalSchema }).default({ mcp: null, hub: null }),
});
type Store = z.infer<typeof storeSchema>;

const getStore = async (tx: Sql): Promise<Store> =>
  (await setting(tx, 'corosWorkouts', storeSchema)) ?? {
    enabled: false,
    workouts: {},
    orphans: [],
    refusals: { mcp: null, hub: null },
  };

/**
 * Why a connection is left alone for now: it could not sign in less than an hour ago. Connecting
 * again starts another authorization, which is tried at once.
 */
function heldOff(store: Store, current: Authorizations, channel: Channel) {
  const refusal = store.refusals[channel];
  if (!refusal || refusal.authorization !== current[channel]) return null;
  return Date.now() - refusal.at < RETRY_MS ? refusal.message : null;
}

type Payload = { channel: 'mcp'; course: CorosCourse } | { channel: 'hub'; program: HubProgram };
type Ready = {
  workout: Workout;
  state: 'ready';
  date: string;
  payload: Payload;
  fingerprint: string;
};
type Candidate =
  { workout: Workout; state: 'later' | 'unsupported' | 'blocked'; message: string } | Ready;

/** The Training Hub sends what the MCP refuses, or would change (a trail run on time). */
function payload(
  workout: Workout,
  date: string,
  ftpWatts: number | null,
  hub: boolean,
):
  | { payload: Payload; fingerprint: string }
  | { state: 'unsupported' | 'blocked'; message: string } {
  const program = toHubProgram(workout, ftpWatts);
  if (hub && 'program' in program)
    return {
      payload: { channel: 'hub', program: program.program },
      fingerprint: programFingerprint(date, program.program),
    };
  const course = toCorosCourse(workout, ftpWatts);
  if ('unsupported' in course)
    return 'program' in program
      ? { state: 'blocked', message: 'Connect the COROS account (Training Hub) to send it' }
      : { state: 'unsupported', message: program.unsupported };
  return {
    payload: { channel: 'mcp', course: course.course },
    fingerprint: courseFingerprint(date, course.course),
  };
}

/**
 * Planned workouts from today on, with what COROS can hold of each. `kept` lists the workouts
 * whose entry stays on COROS: the ones it can hold, and the ones already done.
 */
async function candidates(tx: Sql) {
  const [state, profile, start] = [await loadWorkspace(tx), await loadProfile(tx), await today(tx)];
  const hub = !!(await getConfiguration(tx));
  const last = addDays(start, WINDOW_DAYS);
  const items: Candidate[] = [];
  const kept = new Set<string>();
  for (const workout of state.workouts) {
    // A skipped workout will not be done: the watch must stop offering it.
    if (workout.completion && workout.completion.status !== 'skipped') kept.add(workout.id);
    if (workout.kind === 'rest' || workout.completion) continue;
    const date = effectiveDate(workout, state.plans);
    if (!date || date < start) continue;
    if (date > last) {
      items.push({
        workout,
        state: 'later',
        message: `Sent to the watch from ${addDays(date, -WINDOW_DAYS)}`,
      });
      continue;
    }
    const result = payload(workout, date, profile?.ftpWatts ?? null, hub);
    if ('state' in result) {
      items.push({ workout, ...result });
      continue;
    }
    items.push({ workout, state: 'ready', date, ...result });
    kept.add(workout.id);
  }
  return { items, start, kept };
}

function readyState(item: Ready, tracked: Tracked | undefined) {
  if (tracked?.fingerprint === item.fingerprint)
    return { state: 'synced', message: 'On the watch' } as const;
  if (tracked?.failure?.fingerprint === item.fingerprint)
    return { state: 'error', message: tracked.failure.message } as const;
  return { state: 'pending', message: 'Waiting to be sent to COROS' } as const;
}

/** Workouts sent earlier that COROS must no longer show: deleted, unplanned, skipped, or not sendable now. */
const stale = (store: Store, kept: Set<string>) =>
  Object.entries(store.workouts).filter(([id]) => !kept.has(id));
/** Entries on past days are history: they are forgotten here and left on COROS. */
const onCalendar = (tracked: Tracked, start: string) =>
  !!tracked.idInPlan && !!tracked.date && tracked.date >= start;

const due = (item: Ready, tracked: Tracked | undefined) => {
  const state = readyState(item, tracked).state;
  return (
    state === 'pending' ||
    (state === 'error' && Date.now() - (tracked?.failure?.at ?? 0) >= RETRY_MS)
  );
};

async function mcpConnected(tx: Sql) {
  const sleep = await setting(
    tx,
    'corosSleep',
    z.object({ encryptedTokens: z.string().nullable() }).loose(),
  );
  return !!sleep?.encryptedTokens;
}

const hubConnected = async (tx: Sql) => !!(await getConfiguration(tx));
const anyConnected = async (tx: Sql) => (await mcpConnected(tx)) || (await hubConnected(tx));
/** Pausing COROS stops the MCP too: sending Training Hub entries through it would double them. */
const isPaused = async (tx: Sql) => !!(await getConfiguration(tx))?.paused;
const canSend = async (tx: Sql) => (await anyConnected(tx)) && !(await isPaused(tx));

/** Per workout state shown by the calendar badge. */
export async function workoutSync(tx: Sql = sql()): Promise<CorosWorkoutSync> {
  const [store, mcp, hub, paused] = [
    await getStore(tx),
    await mcpConnected(tx),
    await hubConnected(tx),
    await isPaused(tx),
  ];
  const connected = mcp || hub;
  const current = await authorizations(tx);
  const start = await today(tx);
  const orphans = store.orphans.filter((orphan) => orphan.date >= start);
  const workouts: CorosWorkoutSync['workouts'] = {};
  // Every calendar page asks: without COROS, reading the whole workspace is wasted work.
  if (!store.enabled || !connected)
    return corosWorkoutSyncSchema.parse({ connected, enabled: store.enabled, workouts, orphans });
  const { items } = await candidates(tx);
  for (const item of items) {
    if (item.state !== 'ready') {
      // Blocked workouts belong on the watch: they show as not there yet.
      const state = item.state === 'blocked' ? 'pending' : item.state;
      workouts[item.workout.id] = { state, message: item.message };
      continue;
    }
    const state = readyState(item, store.workouts[item.workout.id]);
    if (paused && state.state === 'pending') {
      workouts[item.workout.id] = { state: 'pending', message: 'Sent once COROS sync resumes' };
      continue;
    }
    const refusal = heldOff(store, current, item.payload.channel);
    if (refusal && state.state === 'pending') {
      workouts[item.workout.id] = { state: 'error', message: refusal };
      continue;
    }
    workouts[item.workout.id] =
      !mcp && item.payload.channel === 'mcp' && state.state === 'pending'
        ? { state: 'pending', message: 'Connect the COROS MCP (sleep and workouts) to send it' }
        : state;
  }
  return corosWorkoutSyncSchema.parse({ connected, enabled: store.enabled, workouts, orphans });
}

/** Owner request to send now instead of waiting for the next worker tick. */
export async function pushWorkouts() {
  await transaction(async (tx) => {
    const store = await getStore(tx);
    if (!store.enabled || !(await canSend(tx))) return;
    // Asked by the owner: a connection that was refused is tried again without waiting.
    if (store.refusals.mcp || store.refusals.hub)
      await saveSetting(tx, 'corosWorkouts', { ...store, refusals: { mcp: null, hub: null } });
    await enqueue(tx, PLUGIN, JOB, {}, 20);
  });
  return workoutSync();
}

/** Owner switch for sending planned workouts to the COROS calendar. */
export async function workoutSettings(body: unknown) {
  const { enabled } = operationContracts.coros['workout-settings'].input.parse(body);
  await transaction(async (tx) => {
    await saveSetting(tx, 'corosWorkouts', { ...(await getStore(tx)), enabled });
    if (enabled && (await canSend(tx))) await enqueue(tx, PLUGIN, JOB, {}, 20);
  });
  return workoutSync();
}

/** Worker tick: queues a push only when a workout is new, changed or due for a retry. */
export async function scheduleWorkoutPush() {
  // The worker ticks every 30 s; reading every workout that often is wasted work.
  if (Date.now() - lastCheck < CHECK_INTERVAL_MS) return;
  lastCheck = Date.now();
  const tx = sql();
  if (!(await canSend(tx))) return;
  const store = await getStore(tx);
  if (!store.enabled) return;
  const current = await authorizations(tx);
  const { items, start, kept } = await candidates(tx);
  // A connection that is missing or was just refused has nothing to do until that changes.
  const usable = (channel: Channel) =>
    current[channel] !== null && !heldOff(store, current, channel);
  const waiting =
    items.some(
      (item) =>
        item.state === 'ready' &&
        usable(item.payload.channel) &&
        due(item, store.workouts[item.workout.id]),
    ) ||
    // Without the Training Hub the entries are only listed, which needs no connection.
    (!heldOff(store, current, 'hub') &&
      stale(store, kept).some(([, tracked]) => onCalendar(tracked, start)));
  if (waiting) await transaction((inner) => enqueue(inner, PLUGIN, JOB, {}, 20));
}

type Sent = Pick<Tracked, 'channel' | 'idInPlan' | 'hub' | 'code'>;

/** The MCP replaces its own entry of the same day, which may then get another number. */
const updatesInPlace = (item: Ready, tracked: Tracked | undefined) =>
  item.payload.channel === 'mcp' &&
  tracked?.channel === 'mcp' &&
  !!tracked.idInPlan &&
  tracked.date === item.date;

async function sendCourse(
  token: string,
  item: Ready,
  course: CorosCourse,
  tracked: Tracked | undefined,
  mayWrite: Connections['mayWrite'],
) {
  const date = compactDay(item.date);
  const write = (name: string, args: Record<string, unknown>) =>
    callTool(token, name, args, fetch, mayWrite);
  if (tracked?.idInPlan && updatesInPlace(item, tracked)) {
    // The MCP asks for the current details before a full replacement.
    await callTool(token, 'queryScheduledWorkoutDetails', { date, idInPlan: tracked.idInPlan });
    const { idInPlan } = tracked;
    const text = await write('updateScheduledWorkout', { date, idInPlan, course });
    return parseIdInPlan(text) ?? idInPlan;
  }
  return parseIdInPlan(await write('createScheduledWorkout', { date, course }));
}

async function send(
  connections: Connections,
  item: Ready,
  tracked: Tracked | undefined,
): Promise<Sent | null> {
  if (item.payload.channel === 'hub') {
    if (!connections.hub) return null;
    const ref = await scheduleProgram(connections.hub, item.date, item.payload.program);
    return {
      channel: 'hub',
      idInPlan: ref.idInPlan,
      hub: { planId: ref.planId, planProgramId: ref.planProgramId },
      code: null,
    };
  }
  const { token, mayWrite } = connections;
  if (!token) return null;
  // An updated entry keeps its code: it stays recognised even if the update fails halfway.
  const kept = updatesInPlace(item, tracked) ? tracked?.code : null;
  const code = kept ?? randomUUID().slice(0, 8);
  const course = signCourse(item.payload.course, code);
  const idInPlan = await sendCourse(token, item, course, tracked, mayWrite);
  return { channel: 'mcp', idInPlan, hub: null, code };
}

const failureMessage = (error: unknown) =>
  error instanceof CorosError ? error.message : 'COROS refused this workout.';
const rejected = (error: unknown) =>
  error instanceof CorosError && error.code === 'credentials_rejected';

type Connections = {
  token: string | null;
  hub: CorosReader | null;
  /** Throws `RunEnded` when the run may no longer change anything on COROS. */
  mayWrite: () => Promise<void>;
};
/** What each connection answered when it could not sign in during a run. */
type Refused = Partial<Record<Channel, string>>;

/** Not a failure of the workout in progress: the run ends without another change on COROS. */
class RunEnded extends Error {}
/** The job lease expired mid-run; the worker that took the job over carries on. */
class LeaseLost extends RunEnded {}
/** The owner paused, turned sending off or changed account mid-run. */
class Stopped extends RunEnded {}

/**
 * Asked right before every change on COROS, not once per workout: signing in and reading the
 * calendar take seconds, during which the owner or another worker may have taken over.
 */
async function assertMayWrite(job: Job, started: Authorizations) {
  const allowed = await transaction(async (tx) => {
    if (!(await holdsLease(tx, job))) throw new LeaseLost();
    const current = await authorizations(tx);
    const same = current.hub === started.hub && current.mcp === started.mcp;
    return same && (await getStore(tx)).enabled && !(await isPaused(tx));
  });
  if (!allowed) throw new Stopped();
}

export async function runWorkoutJob(job: Job) {
  let label = 'Nothing to send';
  let error: string | null = null;
  try {
    // Read before signing in: an account connected after this point ends the run.
    const started = await authorizations();
    const store = await getStore(sql());
    if (!store.enabled) label = 'Sending to the watch is off';
    else if (!(await isPaused(sql()))) {
      const refused: Refused = {};
      // The two channels sign in separately: an expired MCP must not stop the Training Hub.
      const token = heldOff(store, started, 'mcp')
        ? null
        : await sleepAccessToken().catch((caught: unknown) => {
            refused.mcp = failureMessage(caught);
            return null;
          });
      const mayWrite = () => assertMayWrite(job, started);
      const hub = heldOff(store, started, 'hub') ? null : await trainingHubClient(mayWrite);
      if (started.mcp !== null || started.hub !== null)
        label = await pushAll(job, { token, hub, mayWrite }, started, refused);
      error = refused.hub ?? refused.mcp ?? null;
    }
  } catch (caught) {
    error = failureMessage(caught);
  }
  await transaction(async (tx) => {
    if (!(await holdsLease(tx, job))) return;
    // Paused, also during the run: resuming queues the job again for what is left.
    const status = (await isPaused(tx)) ? 'paused' : error ? 'failed' : 'completed';
    await tx`update host.jobs set status=${status},error=${error},
      progress=${tx.json({ label })},lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
  });
}

/**
 * Takes an entry this app sent off the COROS calendar. Only the Training Hub can delete:
 * without it, when it fails or when the entry is not recognised as ours, the entry is returned,
 * to be removed in the COROS app.
 */
async function retire(
  hub: CorosReader | null,
  tracked: Tracked,
  start: string,
): Promise<Store['orphans']> {
  if (!tracked.idInPlan || !tracked.date || tracked.date < start) return [];
  if (hub) {
    try {
      const { date, idInPlan, code } = tracked;
      let ref = tracked.hub && { ...tracked.hub, idInPlan };
      if (!ref && code) ref = await findScheduled(hub, date, idInPlan, code);
      if (ref) {
        await removeScheduled(hub, ref);
        return [];
      }
    } catch (caught) {
      if (caught instanceof RunEnded || rejected(caught)) throw caught;
    }
  }
  return [{ date: tracked.date, title: tracked.title }];
}

const sameEntry = (a: Tracked, b: Tracked) =>
  a.channel === b.channel && a.idInPlan === b.idInPlan && a.date === b.date;

/**
 * Notes what COROS now holds for a workout. Any other entry it had there moves to a key of its
 * own: belonging to no workout, it is removed like every stale entry, by this run or a later one.
 */
function record(store: Store, id: string, next: Tracked, updated: Tracked | null) {
  const previous = store.workouts[id];
  store.workouts[id] = next;
  if (!previous?.idInPlan || sameEntry(previous, next)) return;
  if (!updated || !sameEntry(previous, updated))
    store.workouts[`replaced:${randomUUID()}`] = previous;
}

/** Sends and removes what is due. Adds to `refused` the connections that could not sign in. */
async function pushAll(
  job: Job,
  connections: Connections,
  started: Authorizations,
  refused: Refused,
) {
  const { items, start, kept } = await candidates(sql());
  /**
   * Applies one result to the store as it is now, so a change made meanwhile is kept. Another
   * worker that took over an expired lease sends too: this run then stops before sending twice.
   */
  const save = (update: (store: Store) => void) =>
    transaction(async (tx) => {
      if (!(await holdsLease(tx, job))) throw new LeaseLost();
      const current = await getStore(tx);
      update(current);
      await saveSetting(tx, 'corosWorkouts', current);
    });
  /** Saves an entry just written on COROS, even without the lease: forgotten, it would stay there. */
  const saveSent = async (id: string, next: Tracked, updated: Tracked | null) => {
    const held = await transaction(async (tx) => {
      const lease = await holdsLease(tx, job);
      const [current, now] = [await getStore(tx), await authorizations(tx)];
      const sameAccount = now[next.channel] === started[next.channel];
      if (!lease && !sameAccount) return false;
      if (next.channel === 'hub' || sameAccount) record(current, id, next, updated);
      // Sent to an account disconnected meanwhile: only its owner can still remove it. An
      // updated entry was already listed when the account was disconnected.
      else if (next.idInPlan && next.date && !updated)
        current.orphans.push({ date: next.date, title: next.title });
      await saveSetting(tx, 'corosWorkouts', current);
      return lease;
    });
    if (!held) throw new LeaseLost();
  };
  let done = 0;

  /** Handles a workout COROS did not take: false when its whole connection was refused. */
  const saveFailure = async ({ workout, payload, fingerprint }: Ready, caught: unknown) => {
    const { channel } = payload;
    const message = failureMessage(caught);
    if (rejected(caught)) {
      // Each channel signs in on its own: the other one still has workouts to send.
      refused[channel] = message;
      if (channel === 'hub') connections.hub = null;
      else connections.token = null;
      return false;
    }
    const nothingSent = { idInPlan: null, hub: null, code: null, date: null, fingerprint: null };
    await save((current) => {
      current.workouts[workout.id] = {
        // An entry still shows the title it was sent with.
        ...(current.workouts[workout.id] ?? { channel, ...nothingSent, title: workout.title }),
        failure: { fingerprint, message, at: Date.now() },
      };
    });
    return true;
  };

  async function sendDue() {
    const store = await getStore(sql());
    for (const item of items) {
      if (done >= PER_RUN) return;
      if (item.state !== 'ready') continue;
      const { workout, date, fingerprint } = item;
      const tracked = store.workouts[workout.id];
      if (!due(item, tracked)) continue;
      await connections.mayWrite();
      let sent: Sent | null;
      try {
        sent = await send(connections, item, tracked);
      } catch (caught) {
        if (caught instanceof RunEnded) throw caught;
        if (await saveFailure(item, caught)) done += 1;
        continue;
      }
      if (!sent) continue;
      const next = { ...sent, date, fingerprint, title: workout.title, failure: null };
      await saveSent(workout.id, next, tracked && updatesInPlace(item, tracked) ? tracked : null);
      done += 1;
    }
  }

  /** Runs after sending: a run cut short leaves a duplicate on the watch, never a gap. */
  async function removeStale() {
    for (const [id, tracked] of stale(await getStore(sql()), kept)) {
      await connections.mayWrite();
      // Signed out on the way: entries stay tracked, to be removed once the account is back.
      if (onCalendar(tracked, start)) {
        if (done >= PER_RUN || (started.hub !== null && !connections.hub)) return;
        done += 1;
      }
      let orphans: Store['orphans'];
      try {
        orphans = await retire(connections.hub, tracked, start);
      } catch (caught) {
        if (caught instanceof RunEnded) throw caught;
        refused.hub = failureMessage(caught);
        return;
      }
      // Saved one by one: a run cut short must not remove the same entry again.
      await save((current) => {
        delete current.workouts[id];
        current.orphans.push(...orphans);
      });
    }
  }

  try {
    await sendDue();
    await removeStale();
  } catch (caught) {
    if (!(caught instanceof Stopped)) throw caught;
  }
  await save((current) => {
    current.orphans = current.orphans.filter((orphan) => orphan.date >= start);
    for (const channel of ['mcp', 'hub'] as const) {
      const [message, authorization] = [refused[channel], started[channel]];
      if (message && authorization !== null)
        current.refusals[channel] = { authorization, message, at: Date.now() };
    }
  });
  return `${done} workout(s) processed`;
}
