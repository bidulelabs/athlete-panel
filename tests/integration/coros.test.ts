import { seedProviders } from '../support/providers';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { randomUUID } from 'node:crypto';
import { workoutSchema } from '@athlete-panel/contracts';
import { encrypt } from '../../packages/host/src/crypto';
import type { Job } from '../../packages/host/src/jobs';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { todayInTimeZone } from '../../plugins/training/dates';
import { applyOwnerCommands, undoChange } from '../../plugins/training/public/server';
import { applyProfile } from '../../plugins/coros/profile-sync';
import { normalizeActivity, type ImportedActivity } from '../../plugins/coros/normalize';
import {
  completeSleepAuthorization,
  configure,
  disconnect,
  pause,
  persistImports,
  runCorosJob,
  saveSetting,
  scheduleRecent,
  sleepAccessToken,
  sleepDisconnect,
  status,
} from '../../plugins/coros/service';
import {
  pushWorkouts,
  runWorkoutJob,
  scheduleWorkoutPush,
  workoutSettings,
  workoutSync,
} from '../../plugins/coros/workout-sync';
import { passwordDigest } from '../../plugins/coros/transport';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('coros');
});
beforeEach(async () => {
  await connection()`delete from host.settings where key like 'coros%'`;
  await connection()`truncate host.jobs,athlete.records,training.records,activity_records.records`;
});
// Other files share this database, where a leftover connection reads as a chosen source.
afterAll(async () => {
  await connection()`delete from host.settings where key like 'coros%'`;
  await connection()`truncate host.jobs`;
  await closeDatabase();
});

const tracked = (channel: 'mcp' | 'hub') => ({
  channel,
  idInPlan: '7',
  hub: channel === 'hub' ? { planId: 'p', planProgramId: 'pp' } : null,
  date: '2026-12-20',
  fingerprint: 'f',
  title: 'Easy run',
  failure: null,
});
const store = () =>
  transaction((tx) =>
    saveSetting(tx, 'corosWorkouts', {
      enabled: true,
      workouts: { a: tracked('mcp'), b: tracked('hub') },
      orphans: [],
    }),
  );
const storedWorkouts = async () => {
  const [row] = await connection()<{ value: { workouts: Record<string, unknown> } }[]>`
    select value from host.settings where key='corosWorkouts'`;
  return row ? Object.keys(row.value.workouts) : null;
};
const storedOrphans = async () => {
  const [row] = await connection()<{ value: { orphans: unknown[] } }[]>`
    select value from host.settings where key='corosWorkouts'`;
  return row?.value.orphans;
};

describe('COROS disconnection', () => {
  it('forgets the workouts sent to the account', async () => {
    await store();
    await disconnect();
    expect(await storedWorkouts()).toBeNull();
  });

  it('forgets only the MCP workouts when sleep data is disconnected', async () => {
    await store();
    await sleepDisconnect();
    expect(await storedWorkouts()).toEqual(['b']);
    expect(await storedOrphans()).toEqual([{ date: '2026-12-20', title: 'Easy run' }]);
  });
});

const connectTrainingHub = () =>
  transaction((tx) =>
    saveSetting(tx, 'coros', {
      generation: 'g',
      email: 'athlete@example.com',
      region: 'eu',
      encryptedPassword: encrypt(passwordDigest('synthetic')),
      earliestDate: '2026-01-01',
      accountId: '1',
      paused: false,
      lastSync: null,
      lastError: null,
      historyDone: true,
    }),
  );
const storeWorkouts = (workouts: Record<string, unknown> = {}, orphans: unknown[] = []) =>
  transaction((tx) => saveSetting(tx, 'corosWorkouts', { enabled: true, workouts, orphans }));
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** A trail run on time: the Training Hub sends it, or the MCP when that is all there is. */
const planWorkout = (id: string, date = day(3), values: Record<string, unknown> = {}) => {
  const workout = workoutSchema.parse({
    id,
    revision: 1,
    title: 'Easy run',
    sport: 'running',
    sportSubgroup: 'trail_running',
    schedule: { kind: 'independent', date },
    durationSeconds: 1800,
    steps: [{ kind: 'work', durationSeconds: 1800 }],
    ...values,
  });
  return connection()`insert into training.records(kind,id,revision,data)
    values('workout',${id},1,${connection().json(workout as never)})
    on conflict(kind,id) do update set data=excluded.data`;
};
const queuedJobs = async () =>
  (await connection()`select id from host.jobs where kind='coros-workouts' and status='queued'`)
    .length;
const runningJob = async () => {
  const id = randomUUID();
  await connection()`delete from host.jobs where kind='coros-workouts' and status in ('queued','paused')`;
  await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,lease_owner,lease_until)
    values(${id},'coros','coros-workouts','running','{}','this-worker',now()+interval '1 day')`;
  return { id, attempts: 0, lease_owner: 'this-worker', payload: {} } as unknown as Job;
};
const jobRow = async (id: string) =>
  (
    await connection()<{ status: string; error: string | null }[]>`
    select status,error from host.jobs where id=${id}`
  )[0];
const workoutJobs = async () =>
  (await connection()`select id from host.jobs where plugin_id='coros' and kind='coros-workouts'`)
    .length;

const connectMcp = (tokens: { refreshToken: string | null; expiresAt: number }) =>
  transaction((tx) =>
    saveSetting(tx, 'corosSleep', {
      clientId: 'client',
      redirectUri: 'http://127.0.0.1:3000/api/coros/oauth',
      encryptedTokens: encrypt(JSON.stringify({ accessToken: 'synthetic', ...tokens })),
      pending: null,
      lastSync: null,
      lastError: null,
    }),
  );
const connectLiveMcp = () =>
  connectMcp({ refreshToken: null, expiresAt: Date.now() + 24 * 3600_000 });
const connectExpiredMcp = () => connectMcp({ refreshToken: null, expiresAt: 0 });

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
/** The tools the plugin may call, as COROS listed them on 2026-12-23. It refuses any other name. */
const MCP_TOOLS = [
  'createScheduledWorkout',
  'queryDailyHealthData',
  'queryEvoLab',
  'queryScheduledWorkoutDetails',
  'querySleepOverview',
  'updateScheduledWorkout',
];
/** A COROS calendar, written through the Training Hub or the MCP. */
function corosCalendar() {
  const entries = new Map<string, string>();
  const programs = new Map<string, { name: string; overview: string }>();
  const mcpCalls: string[] = [];
  const replies: Record<string, string> = {};
  let failing: string | null = null;
  let last = 0;
  let removals = 0;
  const hub = (path: string, search: URLSearchParams, body: any) => {
    if (path === '/account/login') return { accessToken: 'synthetic', userId: 1 };
    if (path === '/training/schedule/query') {
      const ids = [...entries.keys()].filter((id) => entries.get(id) === search.get('startDate'));
      return {
        id: 'calendar',
        maxIdInPlan: last,
        entities: ids.map((idInPlan) => ({ idInPlan, planProgramId: idInPlan })),
        programs: ids.map((idInPlan) => ({ idInPlan, ...programs.get(idInPlan) })),
      };
    }
    for (const { id, status } of body.versionObjects) {
      if (status === 3) {
        removals += 1;
        entries.delete(String(id));
      } else {
        entries.set(String((last = Number(id))), String(body.entities[0].happenDay));
        programs.set(String(id), body.programs[0]);
      }
    }
    return null;
  };
  const mcp = (message: any) => {
    if (message.method !== 'tools/call') return {};
    mcpCalls.push(message.params.name);
    const { date, idInPlan, course, section } = message.params.arguments;
    if (message.params.name === 'createScheduledWorkout') entries.set(String(++last), date);
    if (course)
      programs.set(idInPlan ?? String(last), {
        name: course.courseName,
        overview: course.courseDescription,
      });
    const text = replies[section ?? message.params.name] ?? `idInPlan: ${last}`;
    return { content: [{ type: 'text', text }] };
  };
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.hostname.startsWith('mcp')) {
      const reply = { jsonrpc: '2.0', id: body.id };
      if (body.method === 'tools/call' && !MCP_TOOLS.includes(body.params.name))
        return answer({ ...reply, error: { code: -32602, message: 'Unknown tool' } });
      return answer({ ...reply, result: mcp(body) });
    }
    const remove = body?.versionObjects?.some((entry: { status: number }) => entry.status === 3);
    if (failing && url.pathname !== '/account/login' && (failing === 'all' || remove))
      return answer({ result: failing === 'all' ? '1019' : '5000' });
    return answer({ result: '0000', data: hub(url.pathname, url.searchParams, body) });
  };
  return {
    entries,
    programs,
    mcpCalls,
    replies,
    fetcher,
    refuseSession: () => (failing = 'all'),
    refuseRemovals: () => (failing = 'removals'),
    removals: () => removals,
    dates: () => [...entries.values()].sort(),
  };
}
const compact = (date: string) => date.replaceAll('-', '');
const realTimeout = globalThis.setTimeout;
/** Stubs COROS and drops the one-second pacing between its requests. */
function stubCoros() {
  const calendar = corosCalendar();
  vi.stubGlobal('fetch', vi.fn(calendar.fetcher));
  vi.stubGlobal('setTimeout', ((run: () => void, ms?: number) =>
    realTimeout(run, ms && ms <= 1000 ? 0 : ms)) as typeof setTimeout);
  return calendar;
}
const push = async () => {
  const job = await runningJob();
  await runWorkoutJob(job);
  return jobRow(job.id);
};
let ahead = 0;
/** Runs `work` with the clock this many minutes past the previous call. */
const later = async (minutes: number, work: () => Promise<unknown>) => {
  ahead += minutes;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ahead * 60_000);
  try {
    await work();
  } finally {
    clock.mockRestore();
  }
};
/** One worker tick, past the interval that skips most of them. */
const tick = () => later(3, scheduleWorkoutPush);
/** One worker tick and the job it queued, if any. */
const workerRun = async () => {
  await scheduleWorkoutPush();
  if (await queuedJobs()) await push();
};

describe('Sending workouts to COROS', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('stays off until the owner turns it on', async () => {
    await connectTrainingHub();
    expect((await workoutSync()).enabled).toBe(false);
    await pushWorkouts();
    expect(await workoutJobs()).toBe(0);
    expect((await workoutSettings({ enabled: true })).enabled).toBe(true);
    expect(await workoutJobs()).toBe(1);
  });

  it('saves nothing once another worker holds the job', async () => {
    await connectTrainingHub();
    await transaction((tx) =>
      saveSetting(tx, 'corosWorkouts', {
        enabled: true,
        workouts: {},
        orphans: [{ date: '2020-01-01', title: 'Old run' }],
      }),
    );
    const id = randomUUID();
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,lease_owner,lease_until)
      values(${id},'coros','coros-workouts','running','{}','other-worker',now()+interval '1 minute')`;
    const job = { id, attempts: 0, lease_owner: 'this-worker', payload: {} } as unknown as Job;
    await runWorkoutJob(job);
    const [row] = await connection()<{ value: { orphans: unknown[] } }[]>`
      select value from host.settings where key='corosWorkouts'`;
    expect(row?.value.orphans).toHaveLength(1);
  });

  it('sends nothing while COROS is paused, not even through the MCP', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id);
    await pause({ paused: true });
    await tick();
    await pushWorkouts();
    await workoutSettings({ enabled: true });
    expect(await workoutJobs()).toBe(0);
    expect((await push())?.status).toBe('paused');
    expect(calendar.entries.size).toBe(0);
    expect((await workoutSync()).workouts[id]?.message).toMatch(/resumes/);
  });

  it('keeps a workout on COROS once across a pause', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id);
    expect((await push())?.status).toBe('completed');
    await pause({ paused: true });
    expect((await workoutSync()).workouts[id]?.state).toBe('synced');
    await pause({ paused: false });
    await push();
    expect(calendar.dates()).toEqual([compact(day(3))]);
    expect(calendar.mcpCalls).toEqual([]);
  });

  it('sends through the Training Hub when the MCP authorization expired', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectExpiredMcp();
    await storeWorkouts();
    await planWorkout(randomUUID());
    expect(await push()).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('expired'),
    });
    expect(calendar.dates()).toEqual([compact(day(3))]);
  });

  it('leaves a refused MCP authorization alone for an hour, and says why', async () => {
    const calendar = stubCoros();
    let renewals = 0;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('.well-known')) return corosServer(input);
      if (!url.endsWith('/token')) return calendar.fetcher(input, init);
      renewals += 1;
      return new Response('{"error":"invalid_grant"}', { status: 400 });
    });
    await connectMcp({ refreshToken: 'synthetic', expiresAt: 0 });
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id);
    await later(3, workerRun);
    await later(3, async () => {
      await workerRun();
      expect((await workoutSync()).workouts[id]).toEqual({
        state: 'error',
        message: expect.stringContaining('Reconnect'),
      });
    });
    expect(renewals).toBe(1);
    await later(60, workerRun);
    expect(renewals).toBe(2);
    // The owner asking is tried at once, and so is a new authorization.
    await later(3, async () => {
      await pushWorkouts();
      await push();
    });
    expect(renewals).toBe(3);
    await connectLiveMcp();
    await connection()`update host.settings set value=value||'{"generation":"next"}'
      where key='corosSleep'`;
    await later(3, workerRun);
    expect(calendar.dates()).toEqual([compact(day(3))]);
  });

  it('leaves a refused Training Hub session alone for an hour, and keeps the MCP going', async () => {
    const calendar = stubCoros();
    const hubCalls = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => !String(url).includes('//mcp')).length;
    const roadRun = { sportSubgroup: null };
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts({ [randomUUID()]: { ...tracked('hub'), date: day(5) } });
    await planWorkout(randomUUID(), day(3));
    calendar.refuseSession();
    await later(3, workerRun);
    const refused = hubCalls();
    expect(refused).toBeGreaterThan(0);
    await planWorkout(randomUUID(), day(4), roadRun);
    await later(3, workerRun);
    expect(calendar.dates()).toEqual([compact(day(4))]);
    expect(hubCalls()).toBe(refused);
    // The entry to remove waits for the Training Hub instead of being left to the owner.
    expect(await storedWorkouts()).toHaveLength(2);
    expect((await workoutSync()).orphans).toEqual([]);
    await later(60, workerRun);
    expect(hubCalls()).toBeGreaterThan(refused);
  });

  const REST = {
    kind: 'rest',
    sport: null,
    sportSubgroup: null,
    durationSeconds: null,
    steps: [],
  };
  it.each([
    ['turned into a rest day', REST],
    ['moved beyond 90 days', { schedule: { kind: 'independent', date: day(200) } }],
    ['no longer sendable', { sport: 'hiking', sportSubgroup: null }],
    [
      'skipped',
      {
        completion: {
          status: 'skipped',
          performedDate: day(0),
          durationSeconds: null,
          distanceMeters: null,
          source: 'manual',
          activityId: null,
        },
      },
    ],
  ])('removes from COROS a workout %s', async (_case, values) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id);
    await push();
    expect(calendar.entries.size).toBe(1);
    await planWorkout(id, day(3), values);
    await tick();
    expect(await queuedJobs()).toBe(1);
    await push();
    expect(calendar.entries.size).toBe(0);
    expect(await storedWorkouts()).toEqual([]);
  });

  /** A road run goes through the MCP even with the Training Hub connected. */
  const ROAD_RUN = { sportSubgroup: null };

  it('removes through the Training Hub a workout the MCP sent, renamed since', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    const code = () => calendar.programs.get('1')!.overview.slice(-14);
    const sent = code();
    await planWorkout(id, day(3), { ...ROAD_RUN, title: 'Hill repeats' });
    await push();
    expect(calendar.mcpCalls.at(-1)).toBe('updateScheduledWorkout');
    expect(code()).toBe(sent);
    await planWorkout(id, day(3), REST);
    await push();
    expect(calendar.entries.size).toBe(0);
    expect((await workoutSync()).orphans).toEqual([]);
  });

  it('never removes the same workout sent earlier to another COROS account', async () => {
    const hubAccount = stubCoros();
    const otherAccount = corosCalendar();
    let mcpAccount = hubAccount;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      (String(input).includes('//mcp') ? mcpAccount : hubAccount).fetcher(input, init),
    );
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    await sleepDisconnect();
    mcpAccount = otherAccount;
    await connectLiveMcp();
    await push();
    // Same number, day, title and mention on both accounts: only the code differs.
    expect([...otherAccount.entries]).toEqual([...hubAccount.entries]);
    const [here, there] = [hubAccount, otherAccount].map(({ programs }) => programs.get('1')!);
    expect(there!.name).toBe(here!.name);
    const mention = /^Easy run, sent by athlete-panel\. Ref\. [0-9a-f]{8}\.$/;
    expect(here!.overview).toMatch(mention);
    expect(there!.overview).toMatch(mention);
    expect(there!.overview).not.toBe(here!.overview);
    await planWorkout(id, day(3), REST);
    await push();
    expect(hubAccount.removals()).toBe(0);
    expect(hubAccount.entries.size).toBe(1);
    const left = { date: day(3), title: 'Easy run' };
    expect((await workoutSync()).orphans).toEqual([left, left]);
    expect(await storedWorkouts()).toEqual([]);
  });

  it.each([
    ['without its reference', () => ''],
    ['with a shortened reference', (overview: string) => overview.slice(0, -4)],
  ])('lists an MCP entry the Training Hub shows %s', async (_case, shown) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    const program = calendar.programs.get('1')!;
    program.overview = shown(program.overview);
    await planWorkout(id, day(3), REST);
    await push();
    expect(calendar.removals()).toBe(0);
    expect(calendar.entries.size).toBe(1);
    expect((await workoutSync()).orphans).toEqual([{ date: day(3), title: 'Easy run' }]);
  });

  it('lists an MCP entry tracked without a code instead of removing it', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    calendar.entries.set('7', compact(day(3)));
    calendar.programs.set('7', { name: 'Easy run', overview: 'Easy run, sent by athlete-panel.' });
    await storeWorkouts({ [randomUUID()]: { ...tracked('mcp'), idInPlan: '7', date: day(3) } });
    await push();
    expect(calendar.removals()).toBe(0);
    expect((await workoutSync()).orphans).toHaveLength(1);
  });

  it('follows an MCP update that gives the entry another number', async () => {
    const calendar = stubCoros();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    calendar.replies.updateScheduledWorkout = 'idInPlan: 42';
    await planWorkout(id, day(3), { ...ROAD_RUN, title: 'Hill repeats' });
    await push();
    // The update replaced the entry: there is no old one left to delete by hand.
    expect((await workoutSync()).orphans).toEqual([]);
    expect((await workoutSync()).workouts[id]?.state).toBe('synced');
  });

  it('removes a deleted workout and leaves a finished one', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    const [deleted, finished] = [randomUUID(), randomUUID()];
    await planWorkout(deleted, day(2));
    await planWorkout(finished, day(3));
    await push();
    await connection()`update training.records set deleted=true where id=${deleted}`;
    await planWorkout(finished, day(3), {
      completion: {
        status: 'completed',
        performedDate: day(0),
        durationSeconds: 1800,
        distanceMeters: null,
        source: 'manual',
        activityId: null,
      },
    });
    await push();
    expect(calendar.dates()).toEqual([compact(day(3))]);
    expect(await storedWorkouts()).toEqual([finished]);
  });

  it('keeps an entry it could not remove because COROS signed it out', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts({ [randomUUID()]: { ...tracked('hub'), date: day(3) } });
    calendar.refuseSession();
    expect((await push())?.status).toBe('failed');
    expect(await storedWorkouts()).toHaveLength(1);
    expect((await workoutSync()).orphans).toEqual([]);
  });

  it('removes at most ten entries per run and remembers each one', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    const old = Array.from({ length: 12 }, () => [
      randomUUID(),
      { ...tracked('hub'), date: day(3) },
    ]);
    await storeWorkouts(Object.fromEntries(old));
    await push();
    expect(await storedWorkouts()).toHaveLength(2);
    expect(calendar.removals()).toBe(10);
    await push();
    expect(await storedWorkouts()).toEqual([]);
  });

  it('lists every entry COROS would not remove', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts(
      Object.fromEntries([1, 2].map(() => [randomUUID(), { ...tracked('hub'), date: day(3) }])),
    );
    calendar.refuseRemovals();
    await push();
    expect((await workoutSync()).orphans).toEqual([
      { date: day(3), title: 'Easy run' },
      { date: day(3), title: 'Easy run' },
    ]);
  });

  /** Runs `change` once, while COROS answers the first request that `when` accepts. */
  const during = (
    calendar: ReturnType<typeof stubCoros>,
    when: (request: string) => boolean,
    change: () => Promise<unknown>,
  ) => {
    let done = false;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const reply = await calendar.fetcher(input, init);
      if (!done && when(`${String(input)} ${String(init?.body)}`)) {
        done = true;
        await change();
      }
      return reply;
    });
  };
  /** Runs `change` once, while COROS answers the call that adds the first workout. */
  const duringFirstSend = (
    calendar: ReturnType<typeof stubCoros>,
    change: () => Promise<unknown>,
  ) => during(calendar, () => calendar.entries.size > 0, change);
  const threeWorkouts = async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const [index, id] of ids.entries()) await planWorkout(id, day(index + 2));
    return ids;
  };

  it.each([
    ['pauses COROS', () => pause({ paused: true }), 'paused'],
    ['turns sending off', () => workoutSettings({ enabled: false }), 'completed'],
  ])('stops a batch when the owner %s, and remembers what was sent', async (_case, change, end) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts({ [randomUUID()]: { ...tracked('hub'), date: day(5) } });
    await threeWorkouts();
    duringFirstSend(calendar, change);
    expect((await push())?.status).toBe(end);
    expect(calendar.entries.size).toBe(1);
    expect(calendar.removals()).toBe(0);
    expect(await storedWorkouts()).toHaveLength(2);
    expect((await workoutSync()).enabled).toBe(end === 'paused');
  });

  it('sends the rest of a paused batch once resumed, each workout once', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    await threeWorkouts();
    duringFirstSend(calendar, () => pause({ paused: true }));
    await push();
    await pause({ paused: false });
    expect(await queuedJobs()).toBe(1);
    await push();
    expect(calendar.dates()).toEqual([2, 3, 4].map((offset) => compact(day(offset))));
  });

  it('does not restore the MCP workouts when the MCP is disconnected during a batch', async () => {
    const calendar = stubCoros();
    await connectLiveMcp();
    await storeWorkouts();
    await threeWorkouts();
    duringFirstSend(calendar, sleepDisconnect);
    await push();
    expect(calendar.entries.size).toBe(1);
    expect(await storedWorkouts()).toEqual([]);
    expect((await workoutSync()).orphans.map(({ date }) => compact(date))).toEqual(
      calendar.dates(),
    );
  });

  /** Another worker takes the job over, as when its lease expired. */
  const loseLease = () =>
    connection()`update host.jobs set lease_owner='other-worker' where status='running'`;
  const interruptions: [string, () => Promise<unknown>][] = [
    ['COROS is paused', () => pause({ paused: true })],
    ['sending is turned off', () => workoutSettings({ enabled: false })],
    ['COROS is disconnected', disconnect],
    ['the MCP is disconnected', sleepDisconnect],
    ['another worker takes over', loseLease],
  ];

  it.each(interruptions)(
    'adds nothing once %s while the calendar is read',
    async (_case, change) => {
      const calendar = stubCoros();
      await connectTrainingHub();
      await connectLiveMcp();
      await storeWorkouts();
      await planWorkout(randomUUID());
      during(calendar, (request) => request.includes('/training/schedule/query'), change);
      await push();
      expect(calendar.entries.size).toBe(0);
    },
  );

  it.each(interruptions)('adds nothing once %s while the MCP signs in', async (_case, change) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    await planWorkout(randomUUID(), day(3), ROAD_RUN);
    during(calendar, (request) => request.includes('notifications/initialized'), change);
    await push();
    expect(calendar.mcpCalls).toEqual([]);
  });

  it.each(interruptions)('updates nothing once %s while it is read', async (_case, change) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    await planWorkout(id, day(3), { ...ROAD_RUN, title: 'Hill repeats' });
    during(calendar, (request) => request.includes('queryScheduledWorkoutDetails'), change);
    await push();
    expect(calendar.mcpCalls).toEqual(['createScheduledWorkout', 'queryScheduledWorkoutDetails']);
  });

  it.each(interruptions)(
    'removes nothing once %s while the entry is looked up',
    async (_case, change) => {
      const calendar = stubCoros();
      await connectTrainingHub();
      await connectLiveMcp();
      await storeWorkouts();
      const id = randomUUID();
      await planWorkout(id, day(3), ROAD_RUN);
      await push();
      await planWorkout(id, day(3), REST);
      during(calendar, (request) => request.includes('/training/schedule/query'), change);
      await push();
      expect(calendar.removals()).toBe(0);
      expect(calendar.entries.size).toBe(1);
    },
  );

  it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    ['COROS is paused', () => pause({ paused: true }), () => pause({ paused: false })],
    [
      'sending is turned off',
      () => workoutSettings({ enabled: false }),
      () => workoutSettings({ enabled: true }),
    ],
    ['another worker takes over', loseLease, async () => undefined],
  ])('finishes later a replacement stopped when %s', async (_case, change, resume) => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3));
    await push();
    await planWorkout(id, day(4));
    during(calendar, () => calendar.entries.size === 2, change);
    await push();
    expect(calendar.removals()).toBe(0);
    expect(calendar.dates()).toEqual([compact(day(3)), compact(day(4))]);
    await resume();
    await connection()`delete from host.jobs`;
    await tick();
    expect(await queuedJobs()).toBe(1);
    await push();
    expect(calendar.dates()).toEqual([compact(day(4))]);
    expect(await storedWorkouts()).toEqual([id]);
    expect((await workoutSync()).orphans).toEqual([]);
  });

  it('lists both entries when the MCP is disconnected during a replacement', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await connectLiveMcp();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3), ROAD_RUN);
    await push();
    await planWorkout(id, day(4), ROAD_RUN);
    during(calendar, () => calendar.entries.size === 2, sleepDisconnect);
    await push();
    expect(calendar.removals()).toBe(0);
    expect((await workoutSync()).orphans.map(({ date }) => date)).toEqual([day(3), day(4)]);
    expect(await storedWorkouts()).toEqual([]);
  });

  it('removes the extra entry when two workers sent the same workout', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3));
    duringFirstSend(calendar, async () => {
      await loseLease();
      calendar.entries.set('90', compact(day(3)));
      const other = { ...tracked('hub'), idInPlan: '90', date: day(3) };
      await storeWorkouts({ [id]: { ...other, hub: { planId: 'calendar', planProgramId: '90' } } });
    });
    await push();
    expect(calendar.entries.size).toBe(2);
    await connection()`delete from host.jobs`;
    await push();
    expect([...calendar.entries.keys()]).toEqual(['1']);
    expect(await storedWorkouts()).toEqual([id]);
  });

  it('keeps the entry to replace when COROS signs out before removing it', async () => {
    const calendar = stubCoros();
    await connectTrainingHub();
    await storeWorkouts();
    const id = randomUUID();
    await planWorkout(id, day(3));
    await push();
    await planWorkout(id, day(4));
    // Once the new entry is read back: only the removal is refused.
    during(
      calendar,
      (request) => request.includes('/training/schedule/query') && calendar.entries.size === 2,
      async () => calendar.refuseSession(),
    );
    expect((await push())?.status).toBe('failed');
    expect(await storedWorkouts()).toHaveLength(2);
    expect((await workoutSync()).orphans).toEqual([]);
  });

  it('reports no workout while COROS is off or disconnected', async () => {
    await planWorkout(randomUUID());
    expect(await workoutSync()).toMatchObject({ connected: false, workouts: {} });
    await storeWorkouts();
    expect(await workoutSync()).toMatchObject({ connected: false, workouts: {} });
    await connectTrainingHub();
    expect(Object.keys((await workoutSync()).workouts)).toHaveLength(1);
  });
});

const RUN_START = 1765900800;
const run = (
  source: 'fit' | 'activities',
  title: string,
  durationSeconds = 3600,
  startTime = RUN_START,
) => {
  const activity = normalizeActivity(
    { startTime, startTimezone: 4, sportType: 100, date: 20251216, name: title },
    '1',
  )!;
  return {
    ...activity,
    durationSeconds,
    provenance: { sourceAccountId: '1', source },
  } as ImportedActivity;
};
const save = (...activities: ImportedActivity[]) =>
  transaction((tx) => persistImports(tx, activities, []));
const storedActivities = async () =>
  (
    await transaction((tx) =>
      loadWorkspace(tx, undefined, {
        records: 'linked',
        activityExternalIds: [-3, -2, -1, 0, 1, 2, 3].map((shift) => `coros:${RUN_START + shift}`),
        healthExternalIds: [],
      }),
    )
  ).activities;
const storedActivity = async () => {
  const activities = await storedActivities();
  expect(activities).toHaveLength(1);
  return activities[0]!;
};

describe('COROS imports of one activity from two sources', () => {
  it('links a run to a planned trail run and respects unlink when the FIT file arrives', async () => {
    const summary = run('activities', 'Easy run');
    const id = randomUUID();
    await planWorkout(id, summary.localDate);
    await save(summary);
    const recording = await storedActivity();
    const workout = (await loadWorkspace()).workouts.find((w) => w.id === id)!;
    expect(workout).toMatchObject({
      sportSubgroup: 'trail_running',
      completion: {
        activityId: recording.id,
        linkMethod: 'automatic',
      },
    });
    await transaction((tx) =>
      applyOwnerCommands(tx, [
        { action: 'workout.unlink', id, expectedRevision: workout.revision },
      ]),
    );
    await save(run('fit', 'From the watch'));
    expect((await storedActivity()).id).toBe(recording.id);
    expect((await loadWorkspace()).workouts.find((w) => w.id === id)?.completion).toBeNull();
  });

  it('keeps the FIT file over a later API summary', async () => {
    await save(run('fit', 'From the watch'));
    await save(run('activities', 'From the API'));
    expect(await storedActivity()).toMatchObject({ title: 'From the watch', revision: 1 });
  });

  it('replaces the API summary with a later FIT file', async () => {
    await save(run('activities', 'From the API'));
    await save(run('fit', 'From the watch'));
    expect(await storedActivity()).toMatchObject({
      title: 'From the watch',
      revision: 2,
      provenance: { source: 'fit' },
    });
  });

  it('raises the revision only when the summary changes', async () => {
    await save(run('activities', 'Run'));
    await save(run('activities', 'Run'));
    expect((await storedActivity()).revision).toBe(1);
    await save(run('activities', 'Run', 3700));
    expect(await storedActivity()).toMatchObject({ revision: 2, durationSeconds: 3700 });
  });

  it.each([-2, -1, 1, 2])('matches both sources when they start %i s apart', async (shift) => {
    const fit = run('fit', 'From the watch', 3600, RUN_START + shift);
    await save(run('activities', 'From the API'));
    await save(fit);
    const replaced = { title: 'From the watch', revision: 2, provenance: { source: 'fit' } };
    expect(await storedActivity()).toMatchObject(replaced);
    // Neither the next sync nor the same file again may change it.
    await save(run('activities', 'From the API'));
    await save(fit);
    expect(await storedActivity()).toMatchObject(replaced);
  });

  it('keeps the FIT file when the API reports it a second later', async () => {
    await save(run('fit', 'From the watch'));
    await save(run('activities', 'From the API', 3600, RUN_START + 1));
    expect(await storedActivity()).toMatchObject({ title: 'From the watch', revision: 1 });
  });

  it('keeps two activities further apart', async () => {
    await save(run('activities', 'From the API'));
    await save(run('fit', 'From the watch', 3600, RUN_START + 3));
    expect(await storedActivities()).toHaveLength(2);
  });

  it('keeps what two devices started together as two activities', async () => {
    const devices = [
      run('activities', 'Watch'),
      run('activities', 'Bike computer', 3600, RUN_START + 1),
    ];
    await save(...devices);
    expect(await storedActivities()).toHaveLength(2);
    // The file is the watch's own: the next sync must not take the other one for it.
    await save(run('fit', 'From the watch'));
    await save(...devices);
    expect((await storedActivities()).map((activity) => activity.title).sort()).toEqual([
      'Bike computer',
      'From the watch',
    ]);
  });

  it.each([
    ['nearest first', [1, 2]],
    ['nearest last', [2, 1]],
  ])('takes one device only for the FIT file, %s', async (_case, shifts) => {
    const devices = shifts.map((shift) =>
      run('activities', `Device ${shift}`, 3600, RUN_START + shift),
    );
    const titles = async () => (await storedActivities()).map(({ title }) => title).sort();
    await save(run('fit', 'From the watch'));
    await save(...devices);
    expect(await titles()).toEqual(['Device 2', 'From the watch']);
    await save(...devices);
    expect(await titles()).toEqual(['Device 2', 'From the watch']);
  });

  it('brings back the second device once the API lists the first one', async () => {
    const [watch, bike] = [1, 2].map((shift) =>
      run('activities', `Device ${shift}`, 3600, RUN_START + shift),
    );
    await save(run('fit', 'From the watch'));
    await save(bike!);
    expect(await storedActivities()).toHaveLength(1);
    await save(watch!, bike!);
    expect(await storedActivities()).toHaveLength(2);
  });
});

const tokenRequests = vi.fn();
const corosServer = async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('oauth-protected-resource'))
    return answer({ authorization_servers: ['https://auth.coros.com'] });
  if (url.includes('oauth-authorization-server'))
    return answer({
      authorization_endpoint: 'https://auth.coros.com/authorize',
      token_endpoint: 'https://auth.coros.com/token',
      registration_endpoint: 'https://auth.coros.com/register',
    });
  tokenRequests();
  return answer({ access_token: 'synthetic', refresh_token: 'synthetic', expires_in: 3600 });
};
const pendingSleep = (createdAt = Date.now()) =>
  transaction((tx) =>
    saveSetting(tx, 'corosSleep', {
      clientId: 'client',
      redirectUri: 'http://127.0.0.1:3000/api/coros/oauth',
      encryptedTokens: null,
      pending: { state: 'one-time', encryptedVerifier: encrypt('verifier'), createdAt },
      lastSync: null,
      lastError: null,
    }),
  );
const callback = (query: string) => completeSleepAuthorization(new URLSearchParams(query));

describe('COROS sleep authorization callback', () => {
  beforeEach(() => {
    tokenRequests.mockReset();
    vi.stubGlobal('fetch', vi.fn(corosServer));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('accepts its state once', async () => {
    await pendingSleep();
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=connected');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).toHaveBeenCalledTimes(1);
  });

  it('forgets the workouts of the previous authorization when connected again', async () => {
    await store();
    await pendingSleep();
    await callback('state=one-time&code=c');
    expect(await storedWorkouts()).toEqual(['b']);
    expect(await storedOrphans()).toEqual([{ date: '2026-12-20', title: 'Easy run' }]);
  });

  it('refuses a state older than 15 minutes', async () => {
    await pendingSleep(Date.now() - 16 * 60_000);
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).not.toHaveBeenCalled();
  });

  it('refuses another state and keeps the pending one', async () => {
    await pendingSleep();
    expect(await callback('state=forged&code=c')).toBe('/coros?sleep=expired');
    expect(await callback('code=c')).toBe('/coros?sleep=expired');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=connected');
  });

  it('spends the state when COROS sends no code', async () => {
    await pendingSleep();
    expect(await callback('state=one-time&error=access_denied')).toBe('/coros?sleep=denied');
    expect(await callback('state=one-time&code=c')).toBe('/coros?sleep=expired');
    expect(tokenRequests).not.toHaveBeenCalled();
  });
});

describe('COROS with the MCP alone', () => {
  afterEach(() => vi.unstubAllGlobals());
  const recentJobs = () =>
    connection()<{ id: string; payload: { generation: string } }[]>`
      select id,payload from host.jobs where kind='coros-recent' and status='queued'`;
  const importRecent = async () => {
    const [queued] = await recentJobs();
    await connection()`update host.jobs set status='running',lease_owner='this-worker',
      lease_until=now()+interval '1 minute' where id=${queued!.id}`;
    await runCorosJob({
      ...queued,
      kind: 'coros-recent',
      attempts: 0,
      lease_owner: 'this-worker',
    } as unknown as Job);
    return jobRow(queued!.id);
  };
  const EMPTY = {
    querySleepOverview: 'No sleep overview data found.',
    queryDailyHealthData: `--- ${compact(day(0))} ---\nAverage Stress: 17`,
    overview: 'No fitness data found.',
    recovery: 'No recovery data found.',
    trainingLoad: 'No training load data found.',
  };

  it('imports health every hour without the Training Hub', async () => {
    const coros = stubCoros();
    Object.assign(coros.replies, EMPTY);
    await scheduleRecent();
    expect(await recentJobs()).toHaveLength(0);
    await connectLiveMcp();
    await scheduleRecent();
    expect(await importRecent()).toEqual({ status: 'completed', error: null });
    expect(await status()).toMatchObject({ connected: false, activities: 0, healthDays: 1 });
    expect((await status()).sleep.lastSync).not.toBeNull();
  });

  it('drops what it read when the MCP is connected again meanwhile', async () => {
    const coros = stubCoros();
    Object.assign(coros.replies, EMPTY);
    await connectLiveMcp();
    await scheduleRecent();
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      await connection()`update host.settings set value=value||'{"generation":"next"}'
        where key='corosSleep'`;
      return coros.fetcher(input, init);
    });
    expect((await importRecent())?.status).toBe('queued');
    expect((await status()).healthDays).toBe(0);
    vi.stubGlobal('fetch', coros.fetcher);
    expect((await importRecent())?.status).toBe('completed');
    expect((await status()).healthDays).toBe(1);
  });

  it('does not bring a disconnected account back when its token is renewed', async () => {
    await connectMcp({ refreshToken: 'synthetic', expiresAt: 0 });
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const reply = await corosServer(input);
      await sleepDisconnect();
      return reply;
    });
    expect(await sleepAccessToken()).toBeNull();
    expect((await status()).sleep.connected).toBe(false);
  });

  it('reports a failed import on the sleep section', async () => {
    const coros = stubCoros();
    Object.assign(coros.replies, EMPTY, { querySleepOverview: 'Something else' });
    await connectLiveMcp();
    await scheduleRecent();
    expect((await importRecent())?.status).toBe('failed');
    expect((await status()).sleep.lastError).toMatch(/cannot read/);
  });

  it('remembers the workouts it sent when the Training Hub is connected later', async () => {
    stubCoros();
    const account = { email: 'athlete@example.com', password: 'synthetic', region: 'eu' };
    await connectLiveMcp();
    await storeWorkouts({ a: tracked('mcp') });
    await configure(account);
    expect(await storedWorkouts()).toEqual(['a']);
    await connection()`delete from host.settings where key like 'coros%'`;
    await connection()`truncate host.jobs`;
    await storeWorkouts({ a: tracked('mcp') });
    await configure(account);
    expect(await storedWorkouts()).toBeNull();
  });
});

describe('COROS heart rate copied into the profile', () => {
  const corosHealth = (metric: 'restingHeartRateBpm' | 'thresholdHeartRateBpm', value: number) => ({
    provider: 'coros' as const,
    externalId: `coros:${metric}:${day(0)}`,
    localDate: day(0),
    metric,
    value,
    measuredAt: `${day(0)}T07:00:00Z`,
    provenance: { sourceAccountId: '1', source: 'activities' },
  });
  const zones = [153, 162, 173, 180];
  const recordHealth = (resting: number) =>
    transaction((tx) =>
      persistImports(
        tx,
        [],
        [corosHealth('restingHeartRateBpm', resting), corosHealth('thresholdHeartRateBpm', 170)],
      ),
    );
  const setProfile = (values: Record<string, unknown>, expectedRevision: number | null = null) =>
    transaction((tx) =>
      applyOwnerCommands(tx, [{ action: 'profile.set', expectedRevision, values }]),
    );
  const savedProfile = () => transaction((tx) => loadProfile(tx));
  // The profile's time zone, Europe/Paris by default, can already be on the next UTC day.
  const estimate = () => ({ source: 'device_estimate', date: todayInTimeZone('Europe/Paris') });

  beforeEach(async () => {
    await connection()`truncate host.changes cascade`;
    await recordHealth(48);
  });

  it('marks the values as estimates and leaves an undoable entry in the history', async () => {
    await setProfile({ restingHeartRateBpm: 55, maxHeartRateBpm: 190 });
    await applyProfile();
    expect(await savedProfile()).toMatchObject({
      restingHeartRateBpm: 48,
      maxHeartRateBpm: 190,
      heartRateZones: { cycling: [], running: zones },
      thresholdSources: { restingHeartRate: estimate(), heartRateZones: estimate() },
    });
    const [entry] = await connection()<{ id: string }[]>`
      select id from host.changes order by created_at desc limit 1`;
    await undoChange({ id: entry!.id, idempotencyKey: randomUUID() });
    expect(await savedProfile()).toMatchObject({
      restingHeartRateBpm: 55,
      heartRateZones: { cycling: [], running: [] },
    });
  });

  it('refuses a resting heart rate above the maximum and changes nothing', async () => {
    await setProfile({ maxHeartRateBpm: 100 });
    await recordHealth(105);
    await expect(applyProfile()).rejects.toMatchObject({ code: 'INVALID_HEART_RATE' });
    expect((await savedProfile())?.heartRateZones.running).toEqual([]);
  });

  it('keeps the sources of what it does not change', async () => {
    const tested = { source: 'tested', date: '2026-10-01' };
    await setProfile({
      restingHeartRateBpm: 48,
      maxHeartRateBpm: 190,
      heartRateZones: { cycling: [120, 140, 155, 170], running: [] },
      thresholdSources: { maxHeartRate: tested, restingHeartRate: tested, heartRateZones: tested },
    });
    await applyProfile();
    const profile = await savedProfile();
    expect(profile?.heartRateZones).toEqual({ cycling: [120, 140, 155, 170], running: zones });
    // One source covers both sports, and the cycling zones are not COROS's estimate.
    expect(profile?.thresholdSources).toEqual({ maxHeartRate: tested, restingHeartRate: tested });
    await applyProfile();
    expect((await savedProfile())?.revision).toBe(profile?.revision);
  });
});
