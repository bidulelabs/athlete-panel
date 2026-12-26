import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import { insertClimb } from '../support/activity-comparisons';
import { climbQuery } from '../fixtures/activity-comparisons';
import {
  activityComparisonRevision,
  compareActivityAttempts,
  readActivityComparison,
} from '../../plugins/activity-records/public/server';
import { scopedGrantRead } from '../../plugins/agent-bridge/race-access';
import * as recordings from '../../plugins/activity-records/power-repository';
import {
  activityComparisonForToken,
  activityOptionsForToken,
} from '../../plugins/agent-bridge/public/server';
import {
  contextForToken,
  createGrant,
  revokeGrant,
  submitProposal,
  applyProposal,
  proposalDetails,
  reviewProposal,
  rejectProposal,
} from '../../plugins/agent-bridge/service';
import { mutate, undoChange } from '../../plugins/training/service';
import type { ActivityComparisonEvidence } from '@athlete-panel/contracts';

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
it('uses owner arithmetic on three granted efforts, redacts tracks and notes and saves nothing', async () => {
  const { token } = await connect();
  const q = await selection(token);
  const view = await activityComparisonForToken(token, q);
  const owner = await readSnapshot((tx) => readActivityComparison(tx, q, null));
  expect(view.result).toEqual(owner.result);
  const refs = q.sources.map(({ id, from }) => ({ activityId: id, from }));
  const attempts = await scopedGrantRead(token, (tx, access, grantId) =>
    compareActivityAttempts(tx, { access, grantId }, refs, async (snapshot, scope, ordered) => {
      const sources = [];
      for (const { activityId: id, from } of ordered) {
        const revision = await activityComparisonRevision(snapshot, scope, id);
        sources.push({ id, revision, from });
      }
      return { protocolRevision: 'synthetic-v1', query: { ...q, sources } };
    }),
  );
  expect(attempts.comparison.evidence).toEqual(view.evidence);
  expect(attempts.protocolRevision).toBe('synthetic-v1');
  expect(attempts.comparison.result).toEqual(owner.result);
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
    expect(result.matches[0].status).toBe('insufficient coverage');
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
