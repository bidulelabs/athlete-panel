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
  getConfiguration,
  holdsLease,
  saveSetting,
  setting,
  sleepAccessToken,
  sql,
  today,
  trainingHubClient,
  type Sql,
} from './service';
import { CorosError, type CorosReader } from './transport';
import {
  courseFingerprint,
  parseIdInPlan,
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
  date: dateSchema.nullable(),
  fingerprint: z.string().nullable(),
  title: z.string(),
  failure: z.object({ fingerprint: z.string(), message: z.string(), at: z.number() }).nullable(),
});
type Tracked = z.infer<typeof trackedSchema>;
const storeSchema = z.object({
  enabled: z.boolean().default(false),
  workouts: z.record(z.string(), trackedSchema),
  orphans: z.array(z.object({ date: dateSchema, title: z.string() })),
});
type Store = z.infer<typeof storeSchema>;

const getStore = async (tx: Sql): Promise<Store> =>
  (await setting(tx, 'corosWorkouts', storeSchema)) ?? {
    enabled: false,
    workouts: {},
    orphans: [],
  };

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
    if ((await getStore(tx)).enabled && (await canSend(tx))) await enqueue(tx, PLUGIN, JOB, {}, 20);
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
  const { items, start, kept } = await candidates(tx);
  const waiting =
    items.some((item) => item.state === 'ready' && due(item, store.workouts[item.workout.id])) ||
    stale(store, kept).some(([, tracked]) => onCalendar(tracked, start));
  if (waiting) await transaction((inner) => enqueue(inner, PLUGIN, JOB, {}, 20));
}

type Sent = Pick<Tracked, 'channel' | 'idInPlan' | 'hub'>;

async function sendCourse(token: string, item: Ready, course: CorosCourse, tracked?: Tracked) {
  const date = compactDay(item.date);
  if (tracked?.channel === 'mcp' && tracked.idInPlan && tracked.date === item.date) {
    // The MCP asks for the current details before a full replacement.
    await callTool(token, 'queryScheduledWorkoutDetails', { date, idInPlan: tracked.idInPlan });
    const text = await callTool(token, 'updateScheduledWorkout', {
      date,
      idInPlan: tracked.idInPlan,
      course,
    });
    return parseIdInPlan(text) ?? tracked.idInPlan;
  }
  return parseIdInPlan(await callTool(token, 'createScheduledWorkout', { date, course }));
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
    };
  }
  if (!connections.token) return null;
  const idInPlan = await sendCourse(connections.token, item, item.payload.course, tracked);
  return { channel: 'mcp', idInPlan, hub: null };
}

const failureMessage = (error: unknown) =>
  error instanceof CorosError ? error.message : 'COROS refused this workout.';
const rejected = (error: unknown) =>
  error instanceof CorosError && error.code === 'credentials_rejected';

type Connections = { token: string | null; hub: CorosReader | null };

/** The job lease expired mid-run; the worker that took the job over carries on. */
class LeaseLost extends Error {}

export async function runWorkoutJob(job: Job) {
  let label = 'Nothing to send';
  let error: string | null = null;
  if (await isPaused(sql())) {
    await transaction(async (tx) => {
      if (await holdsLease(tx, job))
        await tx`update host.jobs set status='paused',lease_owner=null,lease_until=null where id=${job.id}`;
    });
    return;
  }
  try {
    if (!(await getStore(sql())).enabled) label = 'Sending to the watch is off';
    else {
      // The two channels sign in separately: an expired MCP must not stop the Training Hub.
      const token = await sleepAccessToken().catch((caught: unknown) => {
        error = failureMessage(caught);
        return null;
      });
      const hub = await trainingHubClient();
      if (token || hub) label = await pushAll(job, { token, hub });
    }
  } catch (caught) {
    error = failureMessage(caught);
  }
  await transaction(async (tx) => {
    if (!(await holdsLease(tx, job))) return;
    await tx`update host.jobs set status=${error ? 'failed' : 'completed'},error=${error},
      progress=${tx.json({ label })},lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
  });
}

/**
 * Takes an entry this app sent off the COROS calendar. Only the Training Hub can delete:
 * without it, or when it fails, the entry is listed for removal in the COROS app.
 */
async function retire(hub: CorosReader | null, tracked: Tracked, store: Store, start: string) {
  if (!tracked.idInPlan || !tracked.date || tracked.date < start) return;
  if (hub) {
    try {
      const ref = tracked.hub
        ? { ...tracked.hub, idInPlan: tracked.idInPlan }
        : await findScheduled(hub, tracked.date, tracked.idInPlan);
      // An entry already gone from the calendar needs nothing more.
      if (ref) await removeScheduled(hub, ref);
      return;
    } catch (caught) {
      if (rejected(caught)) throw caught;
    }
  }
  store.orphans.push({ date: tracked.date, title: tracked.title });
}

/** True when the new entry replaced the old one in place (an MCP update on the same day). */
const updatedInPlace = (tracked: Tracked, sent: Sent, date: string) =>
  tracked.channel === 'mcp' &&
  sent.channel === 'mcp' &&
  tracked.date === date &&
  tracked.idInPlan === sent.idInPlan;

async function pushAll(job: Job, connections: Connections) {
  const { items, start, kept } = await candidates(sql());
  const store = await getStore(sql());
  const save = () =>
    transaction(async (tx) => {
      // Another worker took over an expired lease: it sends too, so this run must stop
      // before sending anything twice.
      if (!(await holdsLease(tx, job))) throw new LeaseLost();
      const current = await getStore(tx);
      await saveSetting(tx, 'corosWorkouts', { ...store, enabled: current.enabled });
    });
  const hubConnected = !!connections.hub;
  let sent = 0;
  let refusal: unknown = null;
  for (const item of items) {
    if (sent >= PER_RUN) break;
    if (item.state !== 'ready') continue;
    const tracked = store.workouts[item.workout.id];
    if (!due(item, tracked)) continue;
    try {
      const result = await send(connections, item, tracked);
      if (!result) continue;
      sent += 1;
      // Sending first and removing after leaves a duplicate on failure, never a gap.
      if (tracked && !updatedInPlace(tracked, result, item.date))
        await retire(connections.hub, tracked, store, start).catch((caught: unknown) => {
          // The new entry is already on COROS: losing track of it would send it again.
          refusal = caught;
          connections.hub = null;
          store.orphans.push({ date: tracked.date!, title: tracked.title });
        });
      store.workouts[item.workout.id] = {
        ...result,
        date: item.date,
        fingerprint: item.fingerprint,
        title: item.workout.title,
        failure: null,
      };
    } catch (caught) {
      if (rejected(caught)) {
        // Each channel signs in on its own: the other one still has workouts to send.
        refusal = caught;
        if (item.payload.channel === 'hub') connections.hub = null;
        else connections.token = null;
        continue;
      }
      sent += 1;
      store.workouts[item.workout.id] = {
        channel: tracked?.channel ?? item.payload.channel,
        idInPlan: tracked?.idInPlan ?? null,
        hub: tracked?.hub ?? null,
        date: tracked?.date ?? null,
        fingerprint: tracked?.fingerprint ?? null,
        title: item.workout.title,
        failure: { fingerprint: item.fingerprint, message: failureMessage(caught), at: Date.now() },
      };
    }
    await save();
  }
  for (const [id, tracked] of stale(store, kept)) {
    if (!onCalendar(tracked, start)) {
      delete store.workouts[id];
      continue;
    }
    // Signed out on the way: entries stay tracked, to be removed once the account is back.
    if (sent >= PER_RUN || (hubConnected && !connections.hub)) break;
    try {
      await retire(connections.hub, tracked, store, start);
    } catch (caught) {
      refusal = caught;
      break;
    }
    sent += 1;
    delete store.workouts[id];
    // Saved one by one: a run cut short must not remove the same entry again.
    await save();
  }
  store.orphans = store.orphans.filter((orphan) => orphan.date >= start);
  await save();
  if (refusal) throw refusal;
  return `${sent} workout(s) processed`;
}
