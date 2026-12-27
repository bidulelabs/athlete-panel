import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { profileSchema, type HistoryScope } from '@athlete-panel/contracts';
import { connection, closeDatabase } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { ownerMultisportLoad } from '../../plugins/training/multisport-read';
import { weeklyReviewForToken } from '../../plugins/agent-bridge/weekly-review';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  rejectProposal,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { isolatedDatabaseUrl } from '../support/test-database';
import { loadWeek, sportFixture } from '../fixtures/multisport';
import { historyId } from '../fixtures/historical';

const history: HistoryScope = {
  from: '2026-02-08',
  to: '2026-02-22',
  categories: ['activities', 'training', 'context'],
  includeFollowUp: true,
  includeNotes: false,
  includePerformedExercises: true,
  weekStartsOn: 1,
};
const planning = { from: '2031-03-31', to: '2031-04-06' };
const connect = (extra: Partial<HistoryScope> = {}, plan: typeof planning | null = null) =>
  createGrant({ version: 2, label: 'Sports', history: { ...history, ...extra }, planning: plan });
const read = (token: string) => weeklyReviewForToken(token, { week: loadWeek, multisport: true });
const target = historyId(80000);
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  const sql = connection();
  await sql`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  const { workouts, activities } = sportFixture();
  const profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    timezone: 'Europe/Paris',
    units: 'imperial',
    restingHeartRateBpm: 47,
    maxHeartRateBpm: 196,
  });
  await sql`insert into athlete.records(kind,id,revision,data) values('profile','owner',1,${sql.json(profile)})`;
  for (const a of activities)
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},1,${sql.json(a)})`;
  for (const w of workouts)
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},1,${sql.json(w)})`;
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: target,
          title: 'Aerobic run',
          sport: 'running',
          durationSeconds: 3600,
          distanceMeters: 10000,
          schedule: { kind: 'independent', date: planning.from },
        },
      },
    ],
  });
});
it('matches owner and CLI read boundaries, sources, effort and performed sets without a saved read', async () => {
  const { token } = await connect();
  const owner = await ownerMultisportLoad({ weekStart: loadWeek });
  const review = await read(token);
  expect(review.multisport).toEqual(owner);
  expect(owner).toMatchObject({
    units: 'imperial',
    calculationVersion: 'multisport-v1',
    current: {
      sessions: 6,
      enduranceSeconds: { value: 23400 },
      runningSeconds: { value: 5400 },
      runningDescentMeters: { value: 320 },
      heartRateSessions: 4,
      estimatedTrimp: { knownCount: 4, missingCount: 2 },
      reports: { hard: 1, feelings: 6, rpe: 6 },
      performedSets: { value: 7 },
      daysWithoutRecords: ['2026-02-20'],
    },
    change: { elevationMeters: 620, runningDescentMeters: -540 },
  });
  const running = owner.current.sports.find((s) => s.sport === 'running')!;
  expect(running).toMatchObject({
    actual: { distanceMeters: { value: 14800 }, elevationMeters: { value: 330 } },
    recordings: [
      {
        date: '2026-02-16',
        averageHeartRateBpm: null,
        estimatedTrimp: null,
        provider: 'apple-health',
      },
      {
        date: '2026-02-19',
        feeling: 'hard',
        rpe: 8,
        zoneSource: 'garmin',
        averageHeartRateBpm: 162,
      },
    ],
  });
  for (const s of owner.current.sports.flatMap((s) => s.recordings)) {
    const { id, date, source, revision } = s;
    expect(review.recordedSessions).toContainEqual(
      expect.objectContaining({ id, date, source, revision }),
    );
  }
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  expect(await connection()`select 1 from agent_bridge.planning_reads`).toHaveLength(0);
  expect(await weeklyReviewForToken(token, { week: loadWeek })).not.toHaveProperty('multisport');
});
it('enforces date, activity, profile, follow-up, sets and planning access before returning any counts', async () => {
  const { token, grant } = await connect({
    categories: ['activities'],
    from: '2026-02-18',
    to: '2026-02-20',
    includePerformedExercises: false,
    includeFollowUp: false,
  });
  const review = await read(token);
  expect(review.multisport).toMatchObject({
    previous: null,
    current: { sessions: 1, from: '2026-02-18', to: '2026-02-20', sports: [{ planned: null }] },
  });
  expect(JSON.stringify(review.multisport)).not.toMatch(
    /performedSets|reports|feeling|rpe|"workoutId"|heartRateRange|estimatedTrimp|units|recovery|sleep|Indoor endurance/i,
  );
  await expect(
    weeklyReviewForToken(token, { week: loadWeek, multisport: true, planningWeek: planning.from }),
  ).rejects.toMatchObject({ status: 403 });
  await revokeGrant({ id: grant.id });
  await expect(read(token)).rejects.toMatchObject({ status: 401 });
  const t = await connect({ categories: ['training'], includePerformedExercises: false });
  const shared = (await read(t.token)).multisport!;
  expect(shared.current).toMatchObject({ sessions: 1, reports: { feelings: 1 } });
  expect(JSON.stringify(shared)).not.toMatch(
    /heartRateSessions|averageHeartRateBpm|estimatedTrimp|performedSets|Hill repeats.*162/,
  );
  const reports = await connect({ includeFollowUp: false });
  const onlySets = (await read(reports.token)).multisport!;
  expect(onlySets.current.performedSets?.value).toBe(7);
  expect(JSON.stringify(onlySets)).not.toMatch(/reports|feeling|rpe/i);
  const denied = await connect({
    categories: ['health'],
    includePerformedExercises: false,
    includeFollowUp: false,
  });
  await expect(read(denied.token)).rejects.toMatchObject({ status: 403 });
});
it('matches Sunday weeks with no heart rate configuration and retains a known zero', async () => {
  await connection()`update athlete.records set data=(data-'maxHeartRateBpm')||'{"weekStartsOnPreference":"sunday","units":"metric"}'::jsonb where kind='profile'`;
  const { token } = await connect();
  const { multisport } = await read(token);
  expect(multisport).toEqual(await ownerMultisportLoad({ weekStart: '2026-02-15' }));
  expect(multisport).toMatchObject({
    weekStartsOn: 0,
    units: 'metric',
    heartRateRange: 'unconfigured',
    current: { to: '2026-02-21', sessions: 5 },
  });
  expect(
    multisport?.current.sports.find((s) => s.sport === 'cycling')?.actual.elevationLossMeters.value,
  ).toBe(0);
  expect(multisport?.current).not.toHaveProperty('estimatedTrimp');
});
async function substitution() {
  const { token, grant } = await connect({}, planning);
  const { weeklyEvidence } = await weeklyReviewForToken(token, {
    week: loadWeek,
    multisport: true,
    planningWeek: planning.from,
  });
  const { contextDigest } = await contextForToken(token);
  const body = {
    weeklyEvidence,
    contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Keep the easy aerobic hour on the bike. Check effort after warming up.',
    commands: [
      {
        action: 'workout.update',
        id: target,
        expectedRevision: 1,
        values: {
          sport: 'cycling',
          sportSubgroup: 'indoor_cycling',
          distanceMeters: null,
          title: 'Aerobic ride',
        },
      },
    ],
  };
  const checked = await preflightProposal(token, body);
  expect(checked.weekly?.changes).toMatchObject([
    { id: target, before: { sport: 'running' }, after: { sport: 'cycling' } },
  ]);
  const { id, digest } = await submitProposal(token, body);
  const input = { id, digest };
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('ready');
  expect(review.sportImpact?.sports).toMatchObject([
    { sport: 'cycling', now: { sessions: 0 }, afterProposal: { sessions: 1 } },
    { sport: 'running', now: { sessions: 1 }, afterProposal: { sessions: 0 } },
  ]);
  expect((await loadWorkspace()).workouts.find((w) => w.id === target)?.sport).toBe('running');
  return {
    grant,
    input,
    apply: {
      ...input,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    },
  };
}
it.each(['earlier recording', 'week', 'grant', 'profile', 'sets'])(
  'requires fresh sport evidence after changes to %s',
  async (reason) => {
    const { input, grant, apply } = await substitution();
    const sql = connection();
    if (reason === 'grant') await revokeGrant({ id: grant.id });
    if (reason === 'profile')
      await sql`update athlete.records set data=jsonb_set(data,'{restingHeartRateBpm}','49') where kind='profile'`;
    if (reason === 'earlier recording')
      await sql`update activity_records.records set revision=revision+1 where data->>'localDate'='2026-02-10'`;
    if (reason === 'sets')
      await sql`update training.records set revision=revision+1 where data->>'title'='Trail strength & stability'`;
    if (reason === 'week')
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.create',
            values: {
              sport: 'cycling',
              title: 'Another ride',
              schedule: { kind: 'independent', date: planning.to },
            },
          },
        ],
      });
    const code = reason === 'grant' ? 'invalid_grant' : 'stale_weekly_evidence';
    const review = await reviewProposal(input);
    expect(review.conflicts[0]?.code).toBe(code);
    expect(review.sportImpact).toBeUndefined();
    await expect(applyProposal(apply)).rejects.toMatchObject({ code });
  },
);
it('rejects or applies only on owner action and supports undo', async () => {
  const first = await substitution();
  await rejectProposal({ id: first.input.id });
  const { apply } = await substitution();
  const saved = await applyProposal(apply);
  expect((await loadWorkspace()).workouts.find((w) => w.id === target)?.sport).toBe('cycling');
  await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts.find((w) => w.id === target)?.sport).toBe('running');
});
it('counts one combined ride and never borrows a watch metric across the date boundary', async () => {
  const sql = connection();
  const watch = sportFixture().activities[1]!;
  const ride = {
    ...watch,
    id: historyId(54888),
    provider: 'trainer',
    localDate: loadWeek,
    externalId: 'trainer-541',
    averageHeartRateBpm: null,
  };
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${ride.id},1,${sql.json(ride)})`;
  await sql`insert into activity_records.trainer_rides values(${ride.id},'[]','{"averageHeartRateBpm":null}')`;
  try {
    await sql`insert into activity_records.trainer_matches values(${ride.id},${watch.id},true)`;
    const scoped = async (to: string) => {
      const { token } = await connect({
        to,
        from: loadWeek,
        categories: ['activities'],
        includeFollowUp: false,
        includePerformedExercises: false,
      });
      const current = (await read(token)).multisport!.current;
      expect(current.sessions).toBe(2);
      return current.sports.find((s) => s.sport === 'cycling')!.recordings[0]!;
    };
    expect(await scoped(watch.localDate)).toMatchObject({
      provider: 'trainer',
      averageHeartRateBpm: 125,
      combinedWith: [{ id: watch.id, revision: 1, date: watch.localDate, provider: 'garmin' }],
    });
    const limited = await scoped(loadWeek);
    expect(limited.averageHeartRateBpm).toBeNull();
    expect(limited.combinedWith).toBeUndefined();
  } finally {
    await sql`delete from activity_records.trainer_matches where trainer_id=${ride.id}`;
    await sql`delete from activity_records.trainer_rides where activity_id=${ride.id}`;
  }
});
describe('multisport phase targets', () => {
  const week = { from: loadWeek, to: '2026-02-22' };
  const query = { week: 'current', planningWeek: 'current', multisport: true };
  const phase = {
    id: historyId(80400),
    revision: 1,
    name: 'Mountain build',
    role: 'build',
    startDate: loadWeek,
    endDate: '2026-03-08',
    weeklyDurationSeconds: {
      firstWeek: { min: 25200, max: 27000 },
      lastWeek: { min: 27000, max: 28800 },
    },
    editedWeeks: { [loadWeek]: { weeklyElevationGainMeters: { min: 1500, max: 1800 } } },
  };
  beforeEach(async () => {
    const sql = connection();
    await sql`insert into training.records(kind,id,revision,data) values('period',${phase.id},1,${sql.json(phase)})`;
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  async function connectMidweek(plan: typeof planning | null) {
    const { token } = await connect({}, plan);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-02-19T12:00:00Z'));
    return token;
  }
  it('keeps owner targets out of history and denies planning without a grant', async () => {
    const token = await connectMidweek(null);
    const owner = await ownerMultisportLoad({ weekStart: loadWeek });
    expect(owner.phase).toMatchObject({
      name: phase.name,
      targets: {
        weeklyDurationSeconds: phase.weeklyDurationSeconds.firstWeek,
        weeklyElevationGainMeters: { min: 1500, max: 1800 },
      },
    });
    expect((await read(token)).multisport).not.toHaveProperty('phase');
    await expect(weeklyReviewForToken(token, query)).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    });
  });
  it('shares owner targets for the requested full planning week while history stops today', async () => {
    const token = await connectMidweek(week);
    expect((await read(token)).multisport).not.toHaveProperty('phase');
    const review = await weeklyReviewForToken(token, query);
    const owner = await ownerMultisportLoad({ weekStart: loadWeek });
    expect(review.basis).toMatchObject({
      from: loadWeek,
      to: '2026-02-19',
      partial: true,
      inProgress: true,
    });
    expect(review.planning).toMatchObject({
      ...week,
      partial: false,
      phases: [{ id: phase.id, targets: owner.phase!.targets }],
    });
    expect(review.multisport?.phase).toEqual(owner.phase);
  });
  it.each([
    { ...week, from: '2026-02-17' },
    { ...week, to: '2026-02-20' },
  ])('withholds targets when planning covers only $from through $to', async (window) => {
    const token = await connectMidweek(window);
    const review = await weeklyReviewForToken(token, query);
    expect(review.planning).toMatchObject({
      ...window,
      partial: true,
      phases: [{ id: phase.id, ...window, targets: null }],
    });
    expect(review.multisport).not.toHaveProperty('phase');
  });
  it('keeps next week’s targets out of the current multisport breakdown', async () => {
    const token = await connectMidweek({ from: '2026-02-23', to: '2026-03-01' });
    const review = await weeklyReviewForToken(token, { ...query, planningWeek: 'next' });
    expect(review.planning?.phases[0]?.targets).toBeTruthy();
    expect(review.multisport).not.toHaveProperty('phase');
  });
});
