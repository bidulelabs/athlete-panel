import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import { insertClimb } from '../support/activity-comparisons';
import { climbQuery } from '../fixtures/activity-comparisons';
import { scopedGrantRead } from '../../plugins/agent-bridge/race-access';
import {
  activityComparisonRevision,
  readActivityComparison,
} from '../../plugins/activity-records/public/server';
import * as recordings from '../../plugins/activity-records/power-repository';
import {
  activityComparisonForToken,
  activityOptionsForToken,
} from '../../plugins/agent-bridge/public/server';
import {
  contextForToken,
  createGrant,
  preflightProposal,
  revokeGrant,
  submitProposal,
  applyProposal,
  proposalDetails,
  reviewProposal,
  rejectProposal,
} from '../../plugins/agent-bridge/service';
import { mutate, undoChange } from '../../plugins/training/service';
import { readHistory } from '../../plugins/agent-bridge/history';
import {
  activityComparisonResultSchema,
  type ActivityComparisonEvidence,
} from '@athlete-panel/contracts';

const target = randomUUID(),
  future = '2098-04-04',
  ids = [randomUUID(), randomUUID(), randomUUID()];
const sensors = ['power', 'heartRate', 'cadence'];
const history = {
  from: '2025-03-01',
  to: '2025-03-31',
  categories: ['activities'],
  weekStartsOn: 1,
  activityComparisons: { recordings: 'all', sensors },
};
const connect = (overrides = {}) =>
  createGrant({
    version: 2,
    label: 'Synthetic climbs',
    history,
    planning: { from: future, to: future },
    ...overrides,
  });
async function selection(token: string) {
  const rows = await activityOptionsForToken(token, { sport: 'cycling' });
  expect(rows.options).toHaveLength(3);
  return climbQuery(rows.options.reverse());
}
async function propose(token: string, activityEvidence: ActivityComparisonEvidence) {
  return submitProposal(token, {
    activityEvidence,
    summary: 'Repeat the climb with a shorter easy warm-up',
    contextDigest: (await contextForToken(token)).contextDigest,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.update',
        id: target,
        expectedRevision: 1,
        values: { durationSeconds: 1800 },
      },
    ],
  });
}
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves`;
  await transaction(async (tx) => {
    for (const [i, id] of ids.entries()) await insertClimb(tx, i, '2025-03-' + (10 + i), id);
  });
  await mutate({
    commands: [
      {
        action: 'workout.create',
        values: {
          id: target,
          title: 'Hill practice',
          sport: 'cycling',
          durationSeconds: 2000,
          schedule: { kind: 'independent', date: future },
        },
      },
    ],
    idempotencyKey: randomUUID(),
  });
});
async function pineLoop() {
  const id = randomUUID();
  await transaction(async (tx) => {
    for (const i of [0, 1])
      await insertClimb(tx, i, '2025-03-' + (20 + i), randomUUID(), 'running');
  });
  const workout = {
    id,
    title: 'Pine Loop',
    sport: 'running',
    durationSeconds: 4800,
    distanceMeters: 12000,
    schedule: { kind: 'independent' as const, date: future },
    steps: [
      {
        kind: 'work' as const,
        durationSeconds: 4800,
        distanceMeters: null,
        target: null,
        notes: 'Keep the start controlled.',
      },
    ],
  };
  await mutate({
    commands: [{ action: 'workout.create', values: workout }],
    idempotencyKey: randomUUID(),
  });
  return workout;
}

it('assesses a run before a separate request to add a lap cue to one future workout', async () => {
  const workout = await pineLoop();
  const { token } = await connect({ planning: { from: future, to: future, includeNotes: true } });
  const { scope, reviewToken } = await readHistory(token, 'discover');
  expect(scope.categories).toEqual(['activities']);
  const range = { sport: 'running', from: '2025-03-20', to: '2025-03-21' };
  await readHistory(token, 'summary', { ...range, reviewToken, period: 'week' });
  const options = await activityOptionsForToken(token, range);
  const query = { ...climbQuery(options.options.reverse()), sport: range.sport, sensors: [] };
  const read = async () =>
    activityComparisonResultSchema.parse(await activityComparisonForToken(token, query));
  const view = await read();
  expect(view.matches).toEqual([{ id: query.sources[1].id, status: 'exact', improved: true }]);
  expect(view.result.pairs[0].rows.slice(0, 3)).toMatchObject([
    { metric: 'elapsed', baseline: 600, value: 570, delta: -30, percent: -5, unit: 's' },
    { metric: 'moving', delta: -10 },
    { metric: 'stops', delta: -20 },
  ]);
  expect(view.intervals.map((i) => i.date)).toEqual([range.from, range.to]);
  expect(view.intervals.every((i) => i.bounds.from === 0 && i.bounds.to === 2000)).toBe(true);
  expect(view.evidence.protocol).toBeUndefined();
  expect(view.evidence.query.sources).toEqual(query.sources);
  expect((await read()).evidence).toEqual(view.evidence);
  await readHistory(token, 'discover', { reviewToken });
  for (const rows of [
    await connection()`select 1 from host.proposals`,
    await connection()`select 1 from agent_bridge.planning_reads`,
    await connection()`select 1 from agent_bridge.coaching_decisions`,
    await connection()`select 1 from athlete.records`,
  ])
    expect(rows).toHaveLength(0);

  // The athlete now asks for an instruction, keeping the planned load unchanged.
  const refreshed = await read();
  const steps = [
    {
      ...workout.steps[0],
      notes: 'Keep the start controlled. Lap km 8–9 and record moving time, effort and footing.',
    },
  ];
  const draft = {
    contextDigest: (await contextForToken(token)).contextDigest,
    activityEvidence: refreshed.evidence,
    summary: 'Repeat the measured climb on Pine Loop and compare movement separately from stops.',
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'workout.update', id: workout.id, expectedRevision: 1, values: { steps } },
    ],
  };
  expect((await preflightProposal(token, draft)).status).toBe('checked');
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
  const { id } = await submitProposal(token, draft);
  const detail = await proposalDetails({ id });
  expect(detail.activityEvidence).toEqual(refreshed.evidence);
  expect(detail.changes).toMatchObject([
    { entity: 'workout', id: workout.id, before: workout, after: { ...workout, steps } },
  ]);
  await rejectProposal({ id });
  expect((await proposalDetails({ id })).status).toBe('rejected');
});

it('uses owner arithmetic on three granted efforts, redacts tracks and notes and saves nothing', async () => {
  const { token } = await connect();
  const q = await selection(token);
  const view = await activityComparisonForToken(token, q);
  const owner = await readSnapshot((tx) => readActivityComparison(tx, q, null));
  expect(view.result).toEqual(owner.result);
  expect(view.result.trend.map((t) => t.value)).toEqual([600, 570, 590]);
  expect(JSON.stringify(view)).not.toMatch(
    /latitude|longitude|externalId|private-source|title|Saturday|\.gpx|plot|deviceName/,
  );
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
it('restricts discovery, denies explicit outsiders and never compares sensors opted out on one side', async () => {
  const all = await connect(),
    q = await selection(all.token);
  const recordingGrant = {
    recordings: ids.slice(0, 2).map((id, i) => ({ id, sensors: i ? ['cadence'] : sensors })),
    sensors,
  };
  const { token } = await connect({ history: { ...history, activityComparisons: recordingGrant } });
  const choices = await activityOptionsForToken(token, {});
  expect(choices.options.map((s) => s.id)).toEqual(ids.slice(0, 2).reverse());
  await expect(activityComparisonForToken(token, q)).rejects.toMatchObject({ status: 403 });
  await expect(
    scopedGrantRead(token, (tx, access) => activityComparisonRevision(tx, access, ids[2]!)),
  ).rejects.toMatchObject({ status: 403 });
  const pair = { ...q, sources: q.sources.slice(0, 2) };
  const view = await activityComparisonForToken(token, pair);
  expect(view.evidence.query.sensors).toEqual(['cadence']);
  const contextual = await activityComparisonForToken(token, {
    ...pair,
    metric: 'cadence',
    direction: 'context',
  });
  expect(contextual.matches[0]).toMatchObject({ status: 'exact', improved: null });
  expect(contextual.result.pairs[0].rows.find((r) => r.metric === 'cadence')).toMatchObject({
    delta: 0,
  });
  expect(JSON.stringify(view)).not.toMatch(/heartRate|power|watts/i);
  await expect(
    activityComparisonForToken(token, { ...pair, metric: 'power', direction: 'higher' }),
  ).rejects.toMatchObject({ status: 403 });
  for (const h of [
    { ...history, activityComparisons: undefined },
    { ...history, to: '2025-03-10' },
  ]) {
    const restricted = await connect({ history: h });
    await expect(activityComparisonForToken(restricted.token, pair)).rejects.toMatchObject({
      status: 403,
    });
  }
  await revokeGrant({ id: all.grant.id });
  await expect(activityComparisonForToken(all.token, pair)).rejects.toMatchObject({ status: 401 });
});
it('rechecks the live grant after reading a recording', async () => {
  const { token, grant } = await connect();
  const q = await selection(token);
  const read = recordings.readComparisonGrid;
  const spy = vi.spyOn(recordings, 'readComparisonGrid').mockImplementationOnce(async (...args) => {
    const data = await read(...args);
    await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
    return data;
  });
  try {
    await expect(activityComparisonForToken(token, q)).rejects.toMatchObject({ status: 401 });
  } finally {
    spy.mockRestore();
  }
});
it('invalidates pending evidence on stream replacement alone and keeps rejection available', async () => {
  const { token } = await connect();
  const evidence = (await activityComparisonForToken(token, await selection(token))).evidence;
  const { id, digest } = await propose(token, evidence);
  expect((await proposalDetails({ id })).activityEvidence).toEqual(evidence);
  expect((await reviewProposal({ id, digest })).applicability).toBe('ready');
  await connection()`update activity_records.power_streams set watts=jsonb_set(watts,'{10}','123') where activity_id=${ids[1]}`;
  expect(await readSnapshot((tx) => activityComparisonRevision(tx, null, ids[1]!))).not.toBe(
    evidence.query.sources[1]!.revision,
  );
  expect((await reviewProposal({ id, digest })).applicability).toBe('conflict');
  await expect(
    applyProposal({ id, digest, confirmedComparison: true, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  await expect(propose(token, evidence)).rejects.toMatchObject({ code: 'stale_context' });
  await rejectProposal({ id });
});
it('requires distinct planning authority, an immutable observation and confirmation, applies and undoes', async () => {
  const readOnly = await connect({ planning: null });
  const q = await selection(readOnly.token);
  const other = await activityComparisonForToken(readOnly.token, q);
  await expect(propose(readOnly.token, other.evidence)).rejects.toMatchObject({ status: 403 });
  const { token } = await connect();
  await expect(propose(token, other.evidence)).rejects.toMatchObject({ code: 'stale_context' });
  const { evidence } = await activityComparisonForToken(token, q);
  const { id, digest } = await propose(token, evidence);
  const reviewedContextDigest = (await reviewProposal({ id, digest })).currentContextDigest;
  const apply = { id, digest, reviewedContextDigest, idempotencyKey: randomUUID() };
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'confirmation_required' });
  const result = await applyProposal({ ...apply, confirmedComparison: true });
  const duration = async () => (await contextForToken(token)).context.workouts[0].durationSeconds;
  expect(await duration()).toBe(1800);
  await undoChange({ id: result.id, idempotencyKey: randomUUID() });
  expect(await duration()).toBe(2000);
});

it('requires race selection, intervals and race sensor rights on linked sides', async () => {
  const race = randomUUID(),
    otherRace = randomUUID(),
    link = randomUUID();
  const ordinary = await connect();
  const q = await selection(ordinary.token);
  await connection()`insert into training.records(kind,id,revision,data) values
 ('event',${race},1,jsonb_build_object('id',${race}::text,'title','Hill race','revision',1,'kind','race','date','2025-03-10')),
 ('event',${otherRace},1,jsonb_build_object('id',${otherRace}::text,'title','Other','revision',1,'kind','race','date','2025-03-14')),
 ('raceLink',${link},1,jsonb_build_object('id',${link}::text,'revision',1,'title','Hill race','date','2025-03-10','recording','Synthetic climb','activityRevision',1,'route',null,'eventId',${race}::text,'activityId',${ids[0]}::text))`;
  const r = { read: true, from: history.from, to: history.to, raceIds: [race] };
  const grant = (raceHistory: object) => connect({ history: { ...history, raceHistory } });
  for (const c of [
    ordinary,
    await grant(r),
    await grant({ ...r, raceAnalysis: { read: true } }),
    await grant({
      ...r,
      raceAnalysis: { read: true, splits: true },
      raceSensors: { read: true, splits: true },
    }),
    await grant({ ...r, raceIds: [otherRace], raceAnalysis: { read: true, intervals: true } }),
  ]) {
    expect((await activityOptionsForToken(c.token, {})).options.map((a) => a.id)).not.toContain(
      ids[0],
    );
    await expect(activityComparisonForToken(c.token, q)).rejects.toMatchObject({ status: 403 });
  }
  const allowed = { ...r, raceAnalysis: { read: true, intervals: true } };
  const { token } = await grant(allowed);
  const fresh = await selection(token);
  for (const restricted of [{ token }, await grant({ ...allowed, raceSensors: { read: true } })]) {
    const view = await activityComparisonForToken(restricted.token, fresh);
    expect(view.evidence.query.sensors).toEqual([]);
    expect(JSON.stringify(view)).not.toMatch(/heartRate|cadence|power|watts/i);
    await expect(
      activityComparisonForToken(restricted.token, {
        ...fresh,
        metric: 'heartRate',
        direction: 'context',
      }),
    ).rejects.toMatchObject({ status: 403 });
  }
  const raceOnly = await connect({
    history: { ...history, activityComparisons: undefined, raceHistory: allowed },
  });
  await expect(activityComparisonForToken(raceOnly.token, fresh)).rejects.toMatchObject({
    status: 403,
  });
  const shared = await grant({ ...allowed, raceSensors: { read: true, intervals: true } });
  expect((await activityComparisonForToken(shared.token, fresh)).evidence.query.sensors).toEqual(
    sensors,
  );
});

it('rejects applying after grant loss and refuses undo across a later prescription edit', async () => {
  const first = await connect();
  const q = await selection(first.token);
  const firstDraft = await propose(
    first.token,
    (await activityComparisonForToken(first.token, q)).evidence,
  );
  const approval = async ({ id, digest }: { id: string; digest: string }) => ({
    id,
    digest,
    confirmedComparison: true,
    reviewedContextDigest: (await reviewProposal({ id, digest })).currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  const attempt = await approval(firstDraft);
  await revokeGrant({ id: first.grant.id });
  await expect(applyProposal(attempt)).rejects.toThrow();
  const { token } = await connect();
  const draft = await propose(token, (await activityComparisonForToken(token, q)).evidence);
  const result = await applyProposal(await approval(draft));
  await mutate({
    commands: [
      {
        action: 'workout.update',
        id: target,
        expectedRevision: 2,
        values: { durationSeconds: 2400 },
      },
    ],
    idempotencyKey: randomUUID(),
  });
  await expect(undoChange({ id: result.id, idempotencyKey: randomUUID() })).rejects.toThrow();
  expect((await contextForToken(token)).context.workouts[0].durationSeconds).toBe(2400);
});

it('cannot propose from an equal-time distance conflict, while measured watts remain usable', async () => {
  const { token } = await connect();
  await connection()`update activity_records.records set data=jsonb_set(data,'{distanceMeters}','1200') where id=${ids[1]}`;
  const q = await selection(token);
  const timed = {
    ...q,
    method: 'equal time',
    metric: 'distance',
    direction: 'higher',
    length: 120,
  };
  const pair = { ...timed, sources: q.sources.slice(0, 2) };
  for (const query of [
    pair,
    { ...pair, baselineId: ids[1] },
    timed,
    { ...pair, metric: 'moving', direction: 'lower' },
    { ...pair, metric: 'stops', direction: 'lower' },
  ]) {
    const result = await activityComparisonForToken(token, query);
    expect(result.matches[0]).toMatchObject({ status: 'insufficient coverage', improved: null });
    expect(result.evidence.observations.find((r) => r.id === ids[1])).toMatchObject({
      value: null,
      exclusion: expect.stringMatching(/conflicts with the summary/),
    });
    await expect(propose(token, result.evidence)).rejects.toMatchObject({ code: 'stale_context' });
  }
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  const sensor = await activityComparisonForToken(token, { ...pair, metric: 'power' });
  expect(sensor.matches[0].status).toBe('exact');
  expect(sensor.evidence.observations.map((o) => o.value)).toEqual([190, 195]);
  expect(sensor).not.toHaveProperty('plot');
  const proposal = await propose(token, sensor.evidence);
  expect((await reviewProposal({ id: proposal.id, digest: proposal.digest })).applicability).toBe(
    'ready',
  );
  await rejectProposal({ id: proposal.id });
});
