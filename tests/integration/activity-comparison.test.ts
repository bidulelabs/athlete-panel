import { savedRole } from '../fixtures/agent-roles';
import { discoverForToken } from '../../plugins/agent-bridge/discovery';
import { POST } from '../../apps/web/app/api/agent/[operation]/route';
import { ownerConditions, saveConditions } from '../../plugins/activity-records/effort-conditions';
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
  conditionsForToken,
  activityComparisonForToken,
  activityOptionsForToken,
  activitySamplesForToken,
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
  grantScopeSchema,
  emptyRaceReviewFields,
  raceReviewSchema,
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
  const grant = (raceHistory: object) =>
    connect({
      history: {
        ...history,
        raceHistory,
        activityComparisons: {
          ...history.activityComparisons,
          gpsCoordinates: true,
          heartRateReadings: true,
        },
      },
    });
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
    await expect(
      activitySamplesForToken(c.token, {
        id: ids[0],
        revision: q.sources[0]!.revision,
        streams: ['gps'],
      }),
    ).rejects.toMatchObject({ status: 403 });
  }
  const allowed = { ...r, raceAnalysis: { read: true, intervals: true } };
  const { token } = await grant(allowed);
  const fresh = await selection(token);
  for (const restricted of [{ token }, await grant({ ...allowed, raceSensors: { read: true } })]) {
    const sample = { id: ids[0], revision: fresh.sources[0]!.revision };
    await expect(
      activitySamplesForToken(restricted.token, { ...sample, streams: ['heartRate'] }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await activitySamplesForToken(restricted.token, { ...sample, streams: ['gps'] })).gps?.total,
    ).toBe(601);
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

const owner = { actor: 'owner' } as const;
const effort = (i: number) => ({ kind: 'activity' as const, id: ids[i]! });
const conditionHistory = { ...history, conditions: { read: true, propose: true } };
const grouping = {
  source: 'report',
  coverage: 'start',
  threshold: { unit: 'F', value: 68 },
} as const;
async function saveReport(i: number, value: number, source = 'report') {
  const target = effort(i);
  const { contextDigest } = await ownerConditions(target, owner);
  return saveConditions(
    {
      target,
      source,
      contextDigest,
      idempotencyKey: randomUUID(),
      values: { temperature: { unit: 'C', value }, coverage: { kind: 'point', fromSeconds: 0 } },
    },
    owner,
  );
}
async function draftConditions(token: string, value: number) {
  const target = effort(0);
  return {
    summary: 'Record my reported start temperature',
    contextDigest: (await conditionsForToken(token, target)).contextDigest,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'conditions.report',
        target,
        values: { temperature: { value, unit: 'C' }, coverage: { kind: 'point', fromSeconds: 0 } },
      },
    ],
  };
}
it('groups shared climbs through the same calculation, with no lookup or location, and invalidates the dependent workout', async () => {
  const { token } = await connect({ history: conditionHistory });
  await saveReport(0, 0);
  await saveReport(1, 20);
  await saveReport(0, 28, 'station');
  const q = { ...(await selection(token)), conditions: grouping };
  const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  try {
    await expect(conditionsForToken(token, { ...effort(0), lookup: true })).rejects.toThrow();
    const page = await conditionsForToken(token, effort(0));
    expect(page.heat).toBeUndefined();
    expect(page.observations).toHaveLength(2);
    expect(page.warnings.join(' ')).toContain('differ');
    const result = await activityComparisonForToken(token, q);
    const local = await readSnapshot((tx) => readActivityComparison(tx, q, null));
    const g = result.evidence.conditions!;
    expect(g.groups).toEqual(local.evidence.conditions?.groups);
    expect(g.groups).toEqual([
      { band: 'mild', count: 1, mean: 600 },
      { band: 'warm', count: 1, mean: 570 },
    ]);
    expect(g.efforts.map((row) => row.temperature)).toEqual([32, 68, null]);
    expect(g).toMatchObject({ included: 2, excluded: 1 });
    expect(JSON.stringify({ g, page })).not.toMatch(
      /longitude|latitude|coordinate|<trk|private-source|Mill Road|deviceName|timeZone|plot|externalId/i,
    );
    expect(net).not.toHaveBeenCalled();
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
    const { id, digest } = await propose(token, result.evidence);
    await saveReport(1, 12);
    expect((await reviewProposal({ id, digest })).applicability).toBe('conflict');
    await expect(
      applyProposal({ id, digest, confirmedComparison: true, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await rejectProposal({ id });
  } finally {
    net.mockRestore();
  }
});
it('requires condition, comparison, dates and parent selection independently before returning any counts', async () => {
  const all = await connect({ history: conditionHistory });
  const query = { ...(await selection(all.token)), conditions: grouping };
  for (const h of [
    history,
    { ...conditionHistory, activityComparisons: undefined },
    { ...conditionHistory, from: '2025-03-11' },
    {
      ...conditionHistory,
      activityComparisons: { recordings: ids.slice(1).map((id) => ({ id, sensors })), sensors },
    },
  ]) {
    const { token } = await connect({ history: h });
    await expect(activityComparisonForToken(token, query)).rejects.toMatchObject({ status: 403 });
    if (h.activityComparisons)
      await expect(conditionsForToken(token, effort(0))).rejects.toMatchObject({ status: 403 });
  }
  const { token } = await connect({
    history: { ...conditionHistory, conditions: { read: true, propose: false } },
    planning: null,
  });
  await expect(submitProposal(token, await draftConditions(token, 7))).rejects.toMatchObject({
    status: 403,
  });
  await revokeGrant({ id: all.grant.id });
  await expect(conditionsForToken(all.token, effort(0))).rejects.toMatchObject({ status: 401 });
  await expect(activityComparisonForToken(all.token, query)).rejects.toMatchObject({ status: 401 });
});
it('preserves partial device readings on a reviewed correction, owner-only apply, undo, rejection and conflicts', async () => {
  const { token, grant } = await connect({ history: conditionHistory, planning: null });
  const sql = connection();
  const [route] = await sql`select gpx from activity_records.routes where activity_id=${ids[0]}`;
  let n = 0;
  const gpx = route!.gpx.replaceAll('</trkpt>', () =>
    ++n <= 300
      ? '<extensions><TrackPointExtension><atemp>32</atemp></TrackPointExtension></extensions></trkpt>'
      : '</trkpt>',
  );
  await sql`update activity_records.routes set gpx=${gpx} where activity_id=${ids[0]}`;
  const page = () => conditionsForToken(token, effort(0));
  expect((await page()).device).toMatchObject({
    samples: 300,
    coveredSeconds: 300,
    gaps: [{ fromSeconds: 300, toSeconds: 600 }],
  });
  const draft = await draftConditions(token, 0);
  expect(await preflightProposal(token, draft)).toMatchObject({
    status: 'checked',
    changes: [{ before: null, after: { source: 'report' } }],
  });
  expect((await page()).observations).toHaveLength(0);
  const approve = async (input: typeof draft) => {
    const { id, digest } = await submitProposal(token, input);
    const review = await reviewProposal({ id, digest });
    expect(review.conditions?.device?.samples).toBe(300);
    const data = {
      id,
      digest,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: review.currentContextDigest,
    };
    await expect(applyProposal(data)).rejects.toMatchObject({ code: 'confirmation_required' });
    return applyProposal({ ...data, confirmedConditions: true });
  };
  // The same visible summary can mask a replacement of the underlying series.
  const outdated = await submitProposal(token, draft);
  await sql`update activity_records.routes set gpx=gpx where activity_id=${ids[0]}`;
  expect((await reviewProposal({ id: outdated.id, digest: outdated.digest })).applicability).toBe(
    'conflict',
  );
  await rejectProposal({ id: outdated.id });
  const first = await approve(await draftConditions(token, 0));
  expect((await page()).warnings.join(' ')).toContain('differ');
  await undoChange({ id: first.id, idempotencyKey: randomUUID() });
  expect((await page()).observations).toHaveLength(0);
  const next = await approve(await draftConditions(token, 12));
  const { id, digest } = await submitProposal(token, await draftConditions(token, 20));
  await saveReport(0, 21);
  expect((await reviewProposal({ id, digest })).applicability).toBe('conflict');
  await rejectProposal({ id });
  await expect(undoChange({ id: next.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
  const pending = await submitProposal(token, await draftConditions(token, 25));
  await revokeGrant({ id: grant.id });
  expect((await reviewProposal({ id: pending.id, digest: pending.digest })).applicability).toBe(
    'revoked',
  );
});

it('withholds race feedback, other races and private notes across both paths to a recording', async () => {
  const sql = connection();
  const race = randomUUID(),
    other = randomUUID(),
    id = randomUUID(),
    date = '2025-03-10';

  const review = raceReviewSchema.parse({
    ...emptyRaceReviewFields,
    id,
    revision: 1,
    raceDate: date,
    eventId: race,
    planned: null,
    timezone: 'UTC',
    outcome: 'finished',
    limiters: ['heat'],
    limiterNote: 'Hidden medical detail',
    activity: {
      id: ids[0],
      startedAt: date + 'T07:00:00.000Z',
      durationSeconds: 600,
      distanceMeters: 2000,
      elevationGainMeters: 20,
      averageHeartRate: 145,
    },
  });
  for (const key of [race, other])
    await sql`insert into training.records(kind,id,revision,data) values ('event',${key},1,${sql.json({ id: key, title: 'Secret venue', revision: 1, kind: 'race', date })})`;
  await sql`insert into training.records(kind,id,revision,data) values ('raceReview',${id},1,${sql.json(review)})`;
  const r = { read: true, from: history.from, to: history.to, raceIds: [race] };
  const grant = (raceHistory: object) => connect({ history: { ...conditionHistory, raceHistory } });
  const hidden = await grant({ ...r, raceIds: [other] });
  const limited = await grant(r),
    full = await grant({ ...r, raceFeedback: { read: true } });
  for (const target of [effort(0), { kind: 'race', id: race }]) {
    await expect(conditionsForToken(hidden.token, target)).rejects.toMatchObject({ status: 403 });
    expect((await conditionsForToken(limited.token, target)).heat).toBeUndefined();
    const view = await conditionsForToken(full.token, target);
    expect(view.heat).toMatchObject([{ source: 'race', limited: true }]);
    expect(JSON.stringify(view)).not.toMatch(
      /Hidden medical detail|Secret venue|averageHeartRate|limiterNote/,
    );
  }
});

it('checks dates through midnight and fails closed on demo and expired grants', async () => {
  const sql = connection();
  const { token, grant } = await connect({ history: conditionHistory });
  const query = { ...(await selection(token)), conditions: grouping };
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  try {
    await expect(
      readSnapshot((tx) =>
        readActivityComparison(tx, query, {
          access: grantScopeSchema.parse({ version: 2, history: conditionHistory, planning: null }),
          grantId: grant.id,
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(() => ownerConditions(effort(0), owner)).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
  await sql`update activity_records.records set data=jsonb_set(data,'{startedAt}',to_jsonb('2025-03-10T23:59:00Z'::text)) where id=${ids[0]}`;
  const trimmed = await connect({ history: { ...conditionHistory, to: '2025-03-10' } });
  await expect(conditionsForToken(trimmed.token, effort(0))).rejects.toMatchObject({ status: 403 });
  await saveReport(0, 0);
  expect(
    (await conditionsForToken(token, effort(0))).observations[0]?.values.temperature?.value,
  ).toBe(0);
  await sql`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
  await expect(conditionsForToken(token, effort(0))).rejects.toMatchObject({ status: 401 });
  await expect(activityComparisonForToken(token, query)).rejects.toMatchObject({ status: 401 });
});

it('enforces recording and sensor choices before reading any samples and rechecks revisions', async () => {
  const legacy = await connect();
  const selected = (await selection(legacy.token)).sources[0]!;
  const { id, revision } = selected;
  const hr = { id, revision, streams: ['heartRate'] },
    gps = { id, revision, streams: ['gps'] };
  const forbidden = { code: 'forbidden' };
  await expect(activitySamplesForToken(legacy.token, hr)).rejects.toMatchObject(forbidden);
  await expect(activitySamplesForToken(legacy.token, gps)).rejects.toMatchObject(forbidden);
  const limited = await connect({
    history: {
      ...history,
      activityComparisons: {
        recordings: [{ id, sensors: [] }],
        sensors,
        gpsCoordinates: true,
        heartRateReadings: true,
      },
    },
  });
  await expect(activitySamplesForToken(limited.token, hr)).rejects.toMatchObject(forbidden);
  await expect(
    activitySamplesForToken(limited.token, { ...gps, streams: ['heartRate', 'gps'] }),
  ).rejects.toMatchObject(forbidden);
  await expect(
    activitySamplesForToken(limited.token, { ...gps, id: ids[1] }),
  ).rejects.toMatchObject(forbidden);
  const route = await activitySamplesForToken(limited.token, gps);
  expect(route.gps?.points[0]).toMatchObject({
    latitude: 45,
    longitude: 6,
    elapsedSeconds: 0,
    newSegment: true,
  });
  expect(JSON.stringify(route)).not.toMatch(
    /heartRate|bpm|externalId|device|watts|private-source/i,
  );
  const readings = await connect({
    history: {
      ...history,
      activityComparisons: { recordings: 'all', sensors, heartRateReadings: true },
    },
  });
  await expect(activitySamplesForToken(readings.token, gps)).rejects.toMatchObject(forbidden);
  const sampled = await activitySamplesForToken(readings.token, {
    ...hr,
    window: { from: 2, to: 8 },
  });
  expect(sampled.heartRate).toMatchObject({ source: 'recording-grid', sampleSeconds: 1, total: 7 });
  expect(sampled.heartRate?.readings[0]).toEqual({ elapsedSeconds: 2, bpm: null });
  expect(sampled.summary?.whole.heartRate).toEqual({ averageBpm: 145, coveredSeconds: 3 });
  expect(JSON.stringify(sampled)).not.toMatch(/latitude|longitude|gpx|"gps"|cadence|watts/i);
  await connection()`update activity_records.routes set gpx=gpx||' ' where activity_id=${id}`;
  await expect(activitySamplesForToken(limited.token, gps)).rejects.toMatchObject({
    code: 'stale_context',
  });
  await revokeGrant({ id: limited.grant.id });
  await expect(activitySamplesForToken(limited.token, gps)).rejects.toMatchObject({
    code: 'invalid_grant',
  });
});

it('checks GPS dates outside the requested window and refuses delivery if a grant expires during a read', async () => {
  const { token, grant } = await connect({
    history: {
      ...history,
      activityComparisons: {
        recordings: 'all',
        sensors,
        gpsCoordinates: true,
        heartRateReadings: true,
      },
    },
  });
  await connection()`update activity_records.routes set gpx=replace(gpx,'2025-03-10T09:00:00','2025-02-28T09:00:00') where activity_id=${ids[0]}`;
  const { id, revision } = (await selection(token)).sources[0]!;
  const window = { from: 30, to: 60 };
  await expect(
    activitySamplesForToken(token, { id, revision, streams: ['gps'], window }),
  ).rejects.toMatchObject({ status: 403 });
  const read = recordings.readComparisonGrid;
  const spy = vi.spyOn(recordings, 'readComparisonGrid').mockImplementationOnce(async (...args) => {
    const data = await read(...args);
    await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
    return data;
  });
  try {
    await expect(
      activitySamplesForToken(token, { id, revision, streams: ['heartRate'], window }),
    ).rejects.toMatchObject({ status: 401 });
  } finally {
    spy.mockRestore();
  }
});

it('discovers and reads a single selected recording without permitting a comparison or another recording', async () => {
  const { grant, token } = await connect();
  const [first, other] = (await selection(token)).sources;
  const role = savedRole('Full coaching', '2025-03-31');
  role.recordings = [{ id: first!.id, sensors: ['heartRate'] }];
  const sql = connection();
  await sql`update host.grants set scope=${sql.json(role)} where id=${grant.id}`;
  const { commands } = await discoverForToken(token);
  expect(commands).toContain('activity-comparison-options');
  expect(commands).toContain('activity-samples');
  expect(commands).not.toContain('activity-comparison');
  const request = (operation: string, body: unknown) =>
    POST(
      new Request('http://localhost/api/agent/' + operation, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ operation }) },
    );
  const page = await (await request('activity-comparison-options', {})).json();
  expect(page.options).toHaveLength(1);
  const { id, revision } = page.options[0];
  expect(id).toBe(first!.id);
  const response = await request('activity-samples', {
    id,
    revision,
    streams: ['heartRate', 'gps'],
  });
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.gps.total).toBeGreaterThan(0);
  expect(result.heartRate.total).toBeGreaterThan(0);
  expect(
    (
      await request('activity-samples', {
        id: other!.id,
        revision: other!.revision,
        streams: ['gps'],
      })
    ).status,
  ).toBe(403);
});
