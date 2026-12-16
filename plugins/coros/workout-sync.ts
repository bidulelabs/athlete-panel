import { z } from 'zod';
import {
  corosWorkoutSyncSchema,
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
import {
  addDays,
  holdsLease,
  saveSetting,
  setting,
  sleepAccessToken,
  sql,
  today,
  type Sql,
} from './service';
import { CorosError } from './transport';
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
const PER_RUN = 25;
const CHECK_INTERVAL_MS = 2 * 60 * 1000;
let lastCheck = 0;

const trackedSchema = z.object({
  idInPlan: z.string().nullable(),
  date: dateSchema.nullable(),
  fingerprint: z.string().nullable(),
  title: z.string(),
  failure: z.object({ fingerprint: z.string(), message: z.string(), at: z.number() }).nullable(),
});
type Tracked = z.infer<typeof trackedSchema>;
const storeSchema = z.object({
  workouts: z.record(z.string(), trackedSchema),
  orphans: z.array(z.object({ date: dateSchema, title: z.string() })),
});
type Store = z.infer<typeof storeSchema>;

const getStore = async (tx: Sql): Promise<Store> =>
  (await setting(tx, 'corosWorkouts', storeSchema)) ?? { workouts: {}, orphans: [] };

type Candidate =
  | { workout: Workout; state: 'later' | 'unsupported'; message: string }
  | { workout: Workout; state: 'ready'; date: string; course: CorosCourse; fingerprint: string };

/** Planned workouts from today on, with what COROS can hold of each. */
async function candidates(tx: Sql) {
  const [state, profile, start] = [await loadWorkspace(tx), await loadProfile(tx), await today(tx)];
  const last = addDays(start, WINDOW_DAYS);
  const items: Candidate[] = [];
  for (const workout of state.workouts) {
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
    const result = toCorosCourse(workout, profile?.ftpWatts ?? null);
    if ('unsupported' in result) {
      items.push({ workout, state: 'unsupported', message: result.unsupported });
      continue;
    }
    const fingerprint = courseFingerprint(date, result.course);
    items.push({ workout, state: 'ready', date, course: result.course, fingerprint });
  }
  return { items, start, ids: new Set(state.workouts.map((workout) => workout.id)) };
}

function readyState(item: Extract<Candidate, { state: 'ready' }>, tracked: Tracked | undefined) {
  if (tracked?.fingerprint === item.fingerprint)
    return { state: 'synced', message: 'On the watch' } as const;
  if (tracked?.failure?.fingerprint === item.fingerprint)
    return { state: 'error', message: tracked.failure.message } as const;
  return { state: 'pending', message: 'Waiting to be sent to COROS' } as const;
}

const due = (item: Extract<Candidate, { state: 'ready' }>, tracked: Tracked | undefined) => {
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

/** Per workout state shown by the calendar badge. */
export async function workoutSync(tx: Sql = sql()): Promise<CorosWorkoutSync> {
  const [{ items, start }, store, connected] = [
    await candidates(tx),
    await getStore(tx),
    await mcpConnected(tx),
  ];
  const workouts: CorosWorkoutSync['workouts'] = {};
  for (const item of items) {
    if (item.state !== 'ready') {
      workouts[item.workout.id] = { state: item.state, message: item.message };
      continue;
    }
    const state = readyState(item, store.workouts[item.workout.id]);
    workouts[item.workout.id] =
      !connected && state.state === 'pending'
        ? { state: 'pending', message: 'Connect the COROS MCP (sleep and workouts) to send it' }
        : state;
  }
  return corosWorkoutSyncSchema.parse({
    connected,
    workouts,
    orphans: store.orphans.filter((orphan) => orphan.date >= start),
  });
}

/** Owner request to send now instead of waiting for the next worker tick. */
export async function pushWorkouts() {
  await transaction(async (tx) => {
    if (await mcpConnected(tx)) await enqueue(tx, PLUGIN, JOB, {}, 20);
  });
  return workoutSync();
}

/** Worker tick: queues a push only when a workout is new, changed or due for a retry. */
export async function scheduleWorkoutPush() {
  // The worker ticks every 30 s; reading every workout that often is wasted work.
  if (Date.now() - lastCheck < CHECK_INTERVAL_MS) return;
  lastCheck = Date.now();
  const tx = sql();
  if (!(await mcpConnected(tx))) return;
  const [{ items }, store] = [await candidates(tx), await getStore(tx)];
  const waiting = items.some(
    (item) => item.state === 'ready' && due(item, store.workouts[item.workout.id]),
  );
  if (waiting) await transaction((inner) => enqueue(inner, PLUGIN, JOB, {}, 20));
}

async function send(
  token: string,
  item: Extract<Candidate, { state: 'ready' }>,
  tracked: Tracked | undefined,
) {
  const date = compactDay(item.date);
  if (tracked?.idInPlan && tracked.date === item.date) {
    // The MCP asks for the current details before a full replacement.
    await callTool(token, 'queryScheduledWorkoutDetails', { date, idInPlan: tracked.idInPlan });
    const text = await callTool(token, 'updateScheduledWorkout', {
      date,
      idInPlan: tracked.idInPlan,
      course: item.course,
    });
    return parseIdInPlan(text) ?? tracked.idInPlan;
  }
  return parseIdInPlan(
    await callTool(token, 'createScheduledWorkout', { date, course: item.course }),
  );
}

const failureMessage = (error: unknown) =>
  error instanceof CorosError ? error.message : 'COROS refused this workout.';

export async function runWorkoutJob(job: Job) {
  let label = 'Nothing to send';
  let error: string | null = null;
  try {
    const token = await sleepAccessToken();
    if (token) label = await pushAll(token);
  } catch (caught) {
    error = failureMessage(caught);
  }
  await transaction(async (tx) => {
    if (!(await holdsLease(tx, job))) return;
    await tx`update host.jobs set status=${error ? 'failed' : 'completed'},error=${error},
      progress=${tx.json({ label })},lease_owner=null,lease_until=null,updated_at=now() where id=${job.id}`;
  });
}

async function pushAll(token: string) {
  const { items, start, ids } = await candidates(sql());
  const store = await getStore(sql());
  const save = () => transaction((tx) => saveSetting(tx, 'corosWorkouts', store));
  let sent = 0;
  for (const item of items) {
    if (sent >= PER_RUN) break;
    if (item.state !== 'ready') continue;
    const tracked = store.workouts[item.workout.id];
    if (!due(item, tracked)) continue;
    sent += 1;
    try {
      const idInPlan = await send(token, item, tracked);
      if (tracked?.idInPlan && tracked.date && tracked.date !== item.date && tracked.date >= start)
        store.orphans.push({ date: tracked.date, title: tracked.title });
      store.workouts[item.workout.id] = {
        idInPlan,
        date: item.date,
        fingerprint: item.fingerprint,
        title: item.workout.title,
        failure: null,
      };
    } catch (caught) {
      if (caught instanceof CorosError && caught.code === 'credentials_rejected') throw caught;
      store.workouts[item.workout.id] = {
        idInPlan: tracked?.idInPlan ?? null,
        date: tracked?.date ?? null,
        fingerprint: tracked?.fingerprint ?? null,
        title: item.workout.title,
        failure: { fingerprint: item.fingerprint, message: failureMessage(caught), at: Date.now() },
      };
    }
    await save();
  }
  // COROS cannot delete through the MCP: removed workouts are listed for the COROS app.
  for (const [id, tracked] of Object.entries(store.workouts)) {
    if (ids.has(id)) continue;
    if (tracked.idInPlan && tracked.date && tracked.date >= start)
      store.orphans.push({ date: tracked.date, title: tracked.title });
    delete store.workouts[id];
  }
  store.orphans = store.orphans.filter((orphan) => orphan.date >= start);
  await save();
  return `${sent} workout(s) processed`;
}
