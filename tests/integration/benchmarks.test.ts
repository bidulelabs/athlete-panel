import { todayInTimeZone } from '../../plugins/training/dates';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import {
  ownerActivityComparison,
  savePowerStream,
} from '../../plugins/activity-records/public/server';
import { applyCommands } from '../../plugins/training/public/server';
import { loadWorkspace } from '../../instance/services';
import { ownerBenchmarks } from '../../plugins/training/benchmark-read';
import { undoChange } from '../../plugins/training/service';
import { parseFitActivity } from '../../plugins/coros/fit';
import { rideFit } from '../fixtures/igpsport';
import { grantScopeSchema, maxPowerSamples } from '@athlete-panel/contracts';
import {
  activityComparisonForToken,
  benchmarkAttemptResolver,
  benchmarksForToken,
} from '../../plugins/agent-bridge/public/server';
import {
  createGrant,
  proposalDetails,
  contextForToken,
  preflightProposal,
  submitProposal,
  reviewProposal,
  applyProposal,
  revokeGrant,
  rejectProposal,
} from '../../plugins/agent-bridge/service';
import { readHistory } from '../../plugins/agent-bridge/history';
import { indoorPower } from '../fixtures/benchmarks';
import { seedBenchmarks, owner, ride, benchmarkActivityId } from '../fixtures/benchmark-recordings';
import { recordsRepository } from '../../plugins/activity-records/repository';
const id = indoorPower.id,
  q = { benchmarkId: id };
const rights = { define: true, results: true, link: true, schedule: true };
const history = {
  from: '2025-01-01',
  to: '2025-12-31',
  categories: ['training', 'activities'],
  includePerformedExercises: true,
  weekStartsOn: 1,
  benchmarks: rights,
};
const connect = (patch = {}) =>
  createGrant({
    version: 2,
    label: 'Synthetic benchmarks',
    history: { ...history, ...patch },
    planning: { from: '2098-01-01', to: '2098-12-31' },
  });
const proposal = (contextDigest: string, c: unknown) => ({
  contextDigest,
  commands: [c],
  summary: 'Review the selected benchmark',
  idempotencyKey: randomUUID(),
});
const ref = ({ id, digest }: { id: string; digest: string }) => ({ id, digest });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.power_streams,activity_records.power_curves`;
  await seedBenchmarks();
});
async function replaceTestLapWithDropout(date: string) {
  // The same recording ID and revision can mask a replacement stream.
  await transaction((tx) =>
    savePowerStream(tx, {
      activityId: benchmarkActivityId,
      localDate: date,
      startedAt: date + 'T12:00:00.000Z',
      sampleSeconds: 1,
      watts: Array.from({ length: 2400 }, (_, i) => (i === 900 ? null : 230)),
      lapIndex: Array.from({ length: 2400 }, (_, i) => (i < 720 ? 0 : i < 1920 ? 1 : 2)),
      distanceMeters: null,
    }),
  );
}

it('assesses a shared power test without writes and refreshes a dropout and missing elapsed clock', async () => {
  const { token } = await connect({
    from: '2025-12-01',
    benchmarks: { ...rights, define: false, link: false },
  });
  const [before] = await connection()`select count(*) from host.changes`;
  const { scope, reviewToken } = await readHistory(token, 'discover');
  expect(scope.benchmarks?.results).toBe(true);
  await readHistory(token, 'summary', { reviewToken, period: 'week', sport: 'cycling' });
  const definitions = await benchmarksForToken(token, {});
  expect(definitions.results).toBeUndefined();
  expect(definitions.definitions).toMatchObject([
    { id, protocols: [{ durationSeconds: 900 }, indoorPower.protocols[0]] },
  ]);
  const query = { benchmarkId: definitions.definitions[0].id };
  const page = await benchmarksForToken(token, query);
  const { attempts, latestId, previousId, improved, change } = page.results!;
  expect(improved).toBe(true);
  expect(change).toMatchObject({
    baseline: 200,
    value: 210,
    delta: 10,
    percent: 5,
    unit: 'W',
    basis: 'elapsed',
  });
  expect(attempts).toMatchObject([
    {
      date: '2025-12-16',
      eligible: true,
      coverage: 'Lap 2',
      ref: {
        benchmarkId: id,
        protocolVersion: 2,
        attemptId: latestId,
        activityId: benchmarkActivityId,
        lap: 2,
      },
    },
    { date: '2025-12-09', eligible: false, value: 218, exclusion: '01:28 short of 20 min' },
    { date: '2025-12-02', eligible: true, ref: { protocolVersion: 2, attemptId: previousId } },
  ]);
  const [latest, , baseline] = attempts;
  for (const a of [latest, baseline]) {
    expect(a.ownerPath).toContain(a.ref.activityId);
    expect(a.ref.sourceRevision).toMatch(/^[a-f0-9]{64}$/);
  }
  expect(await benchmarksForToken(token, query)).toEqual(page);
  await readHistory(token, 'discover', { reviewToken });
  expect((await connection()`select count(*) from host.changes`)[0]).toEqual(before);
  for (const rows of [
    await connection()`select 1 from host.proposals`,
    await connection()`select 1 from agent_bridge.planning_reads`,
    await connection()`select 1 from agent_bridge.coaching_decisions`,
    await connection()`select 1 from athlete.records`,
  ])
    expect(rows).toHaveLength(0);

  await replaceTestLapWithDropout(latest.date);
  const refreshed = await benchmarksForToken(token, query);
  expect(refreshed.contextDigest).not.toBe(page.contextDigest);
  expect(refreshed.results?.attempts[0]).toMatchObject({
    ref: { attemptId: latestId },
    eligible: false,
    exclusion: 'Missing measured power',
    value: null,
  });
  expect(refreshed.results!.attempts[0].ref.sourceRevision).not.toBe(latest.ref.sourceRevision);
  expect(refreshed.results).toMatchObject({
    latestId: previousId,
    previousId: null,
    change: null,
    improved: null,
  });
  const missing = ride(baseline.date, 200, 1200, baseline.ref.activityId);
  delete missing.elapsedSeconds;
  await transaction((tx) => recordsRepository.save('activity', { ...missing, revision: 2 }, tx));
  const final = await benchmarksForToken(token, query);
  expect(final.results?.attempts.at(-1)).toMatchObject({
    eligible: false,
    exclusion: 'Missing elapsed time',
    durationSeconds: null,
  });
  expect(final.results).toMatchObject({ latestId: null, change: null, improved: null });

  // Only a separate retest request reaches preflight. The old digest must fail.
  await expect(
    preflightProposal(
      token,
      proposal(page.contextDigest, {
        action: 'benchmark.schedule',
        id,
        expectedRevision: page.definitions[0].revision,
        tests: [{ date: '2098-01-17', attemptId: randomUUID(), workoutId: randomUUID() }],
      }),
    ),
  ).rejects.toMatchObject({ status: 409, code: 'stale_benchmark' });
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
});

it('applies source and date limits before deriving deltas and never writes on read', async () => {
  const { token } = await connect();
  const [start] = await connection()`select count(*) from host.changes`;
  const page = await benchmarksForToken(token, q);
  expect(page.results).toEqual((await ownerBenchmarks(q)).results);
  expect(page.results?.change).toMatchObject({ delta: 10, percent: 5, value: 210, baseline: 200 });
  expect(page.results?.attempts[1]?.exclusion).toContain('01:28 short');
  expect(page.results?.attempts.at(-1)?.exclusion).toContain('v1');
  expect(JSON.stringify(page)).not.toMatch(/latitude|longitude|externalId|ftpWatts/);
  for (const patch of [
    { from: '2025-12-10' },
    { benchmarks: { ...rights, activityIds: [benchmarkActivityId] } },
  ]) {
    const limited = await benchmarksForToken((await connect(patch)).token, q);
    expect(limited.results?.change).toBeNull();
    expect(limited.results?.attempts).toHaveLength(1);
  }
  for (const patch of [
    { benchmarks: undefined },
    { benchmarks: { ...rights, sports: ['running'] } },
    { categories: ['training'] },
  ]) {
    await expect(benchmarksForToken((await connect(patch)).token, q)).rejects.toMatchObject({
      status: 403,
    });
  }
  const defs = await connect({ benchmarks: { ...rights, results: false, link: false } });
  expect((await benchmarksForToken(defs.token, q)).results).toBeUndefined();
  expect((await connection()`select count(*) from host.changes`)[0]).toEqual(start);
});
it('replays a selected recording at review and apply, rejects stale, revoked and unapproved proposals', async () => {
  const a = ride('2025-12-22', 220);
  await transaction((tx) => recordsRepository.save('activity', a, tx));
  const attach = async (token: string) => {
    const source = { activityId: a.id };
    const read = await benchmarksForToken(token, { ...q, ...source });
    return proposal(read.contextDigest, {
      action: 'benchmark.attach',
      id,
      expectedRevision: 1,
      attemptId: randomUUID(),
      source,
      sourceRevision: read.source!.revision,
    });
  };
  const denied = await connect({ benchmarks: { ...rights, link: false } });
  await expect(submitProposal(denied.token, await attach(denied.token))).rejects.toMatchObject({
    status: 403,
  });
  const { token, grant } = await connect();
  const draft = await attach(token);
  await preflightProposal(token, draft);
  const pending = ref(await submitProposal(token, draft));
  expect((await reviewProposal(pending)).applicability).toBe('ready');
  await transaction((tx) =>
    recordsRepository.save('activity', { ...a, revision: 2, averagePowerWatts: 222 }, tx),
  );
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(applyProposal({ ...pending, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    status: 409,
  });
  await rejectProposal({ id: pending.id });
  const next = ref(await submitProposal(token, await attach(token)));
  await revokeGrant({ id: grant.id });
  expect((await reviewProposal(next)).applicability).toBe('revoked');
  await expect(benchmarksForToken(token, q)).rejects.toMatchObject({ status: 401 });
  await expect(applyProposal({ ...next, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    status: 403,
  });
});
it('reviews and undoes links, keeps protocol edits separate and schedules only in planning dates', async () => {
  const { token } = await connect();
  const read = () => benchmarksForToken(token, q);
  const first = await read();
  const attemptId = first.results!.latestId!;
  const pending = ref(
    await submitProposal(
      token,
      proposal(first.contextDigest, {
        action: 'benchmark.detach',
        id,
        expectedRevision: 1,
        attemptId,
      }),
    ),
  );
  const review = await reviewProposal(pending);
  expect(review.benchmark?.after?.change?.value).toBe(200);
  await expect(applyProposal({ ...pending, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    status: 409,
  });
  const audit = await applyProposal({
    ...pending,
    reviewedContextDigest: (await reviewProposal(pending)).currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  expect((await read()).results).toEqual((await ownerBenchmarks(q)).results);
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect((await read()).results).toEqual(first.results);
  const b = await read();
  const test = (date: string) =>
    proposal(b.contextDigest, {
      action: 'benchmark.schedule',
      id,
      expectedRevision: b.definitions[0].revision,
      tests: [{ date, attemptId: randomUUID(), workoutId: randomUUID() }],
    });
  await expect(submitProposal(token, test('2099-01-01'))).rejects.toMatchObject({ status: 403 });
  const repeat = ref(await submitProposal(token, test('2098-01-17')));
  const scheduled = await applyProposal({
    ...repeat,
    reviewedContextDigest: (await reviewProposal(repeat)).currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(scheduled.changes.map((c) => c.entity).sort()).toEqual(['benchmark', 'workout']);
  await owner([
    {
      action: 'benchmark.revise',
      id,
      expectedRevision: (await read()).definitions[0].revision,
      protocol: {
        metric: 'averagePower',
        unit: 'W',
        timing: 'elapsed',
        direction: 'higher',
        durationSeconds: 900,
      },
    },
  ]);
  expect((await read()).results?.latestId).toBeNull();
  await expect(
    undoChange({ id: scheduled.id, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ status: 409 });
});
it('confirms the climb, keeps the same distance and measures elapsed time instead of a power estimate', async () => {
  const climb = randomUUID(),
    { token } = await connect();
  const definition = {
    action: 'benchmark.define',
    id: climb,
    sport: 'cycling',
    name: 'Ridge climb',
    protocol: {
      metric: 'climbTime',
      unit: 's',
      direction: 'lower',
      timing: 'elapsed',
      distanceMeters: 10000,
      confirmation: 'same climb',
    },
  };
  const pending = ref(
    await submitProposal(
      token,
      proposal((await benchmarksForToken(token, {})).contextDigest, definition),
    ),
  );
  const applied = await applyProposal({
    ...pending,
    reviewedContextDigest: (await reviewProposal(pending)).currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(applied.changes.map((c) => c.entity)).toEqual(['benchmark']);
  for (const [i, a] of [
    ride('2025-03-01', 180, 600),
    ride('2025-03-02', 190, 570),
    ride('2025-03-03', 215, 466),
    { ...ride('2025-03-04', 210, 505), distanceMeters: 8000 },
  ].entries()) {
    await transaction((tx) => recordsRepository.save('activity', a, tx));
    const page = await benchmarksForToken(token, { benchmarkId: climb, activityId: a.id });
    const draft = proposal(page.contextDigest, {
      action: 'benchmark.attach',
      id: climb,
      expectedRevision: i + 1,
      sourceRevision: page.source!.revision,
      source: { activityId: a.id, ...(i !== 2 && { confirmedClimb: true }) },
      attemptId: randomUUID(),
    });
    const next = ref(await submitProposal(token, draft));
    await applyProposal({
      ...next,
      reviewedContextDigest: (await reviewProposal(next)).currentContextDigest,
      idempotencyKey: randomUUID(),
    });
  }
  const page = await benchmarksForToken(token, { benchmarkId: climb });
  const resolve = benchmarkAttemptResolver(async () => '1'.repeat(64));
  const refs = page
    .results!.attempts.filter((a) => a.eligible)
    .reverse()
    .map((a) => a.ref);
  const comparison = await transaction((tx) => resolve(tx, null, refs));
  expect(comparison.query).toMatchObject({
    metric: 'elapsed',
    direction: 'lower',
    method: 'confirmed section',
    length: 10000,
    sensors: [],
  });
  expect(page.results?.improved).toBe(true);
  expect(page.results?.attempts[0]?.exclusion).toContain('distance');
  expect(page.results?.attempts[1]?.exclusion).toContain('Confirm');
  expect(page.results?.change).toMatchObject({
    delta: -30,
    percent: -5,
    lowerIsBetter: true,
    unit: 's',
  });
});
it.each(['hold', 'reps'] as const)(
  'uses the first performed %s set and refreshes corrections and undo',
  async (measure) => {
    const bid = randomUUID(),
      exercise = { name: 'Lunge', measure, loadKind: 'bodyweight' as const };
    const log = (
      wid: string,
      expectedRevision: number,
      day: string,
      value: number,
      status = 'completed',
    ) => ({
      action: 'workout.complete' as const,
      id: wid,
      expectedRevision,
      values: {
        performedDate: day,
        status: status as 'completed' | 'partial',
        ...(status === 'partial' && { reason: 'Short' }),
      },
      exerciseSets: [
        {
          exerciseId: 'slot-1',
          exerciseName: exercise.name,
          sets: {
            measure,
            reps: [measure === 'hold' ? null : value],
            details: [
              {
                id: randomUUID(),
                loadKind: 'bodyweight' as const,
                ...(measure === 'hold' && { durationSeconds: value }),
              },
            ],
          },
        },
      ],
    });
    await owner([
      {
        action: 'benchmark.define',
        id: bid,
        name: 'Test',
        sport: 'fitness_equipment',
        protocol: {
          metric: 'firstSet',
          unit: measure === 'hold' ? 's' : 'reps',
          direction: 'higher',
          timing: 'performed',
          target: { ...exercise, perSide: false, equipment: [] },
          loadKg: 0,
        },
      },
    ]);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const [i, wid] of ids.entries()) {
      const date = '2025-05-0' + (i + 1);
      await owner([
        {
          action: 'workout.create',
          values: {
            id: wid,
            title: 'Strength',
            sport: 'fitness_equipment',
            schedule: { kind: 'independent', date },
            exercises: [exercise],
          },
        },
        log(wid, 1, date, 10 + i, i === 2 ? 'partial' : 'completed'),
        {
          action: 'benchmark.attach',
          id: bid,
          expectedRevision: i + 1,
          source: { workoutId: wid, exerciseId: 'slot-1' },
          attemptId: randomUUID(),
        },
      ]);
    }
    const { token } = await connect();
    const query = { benchmarkId: bid };
    const read = async () => {
      const page = await benchmarksForToken(token, query);
      expect(page.results).toEqual((await ownerBenchmarks(query)).results);
      return page.results!;
    };
    const old = await read();
    expect(old.improved).toBe(true);
    expect(old.change?.delta).toBe(1);
    expect(old.attempts[0]?.exclusion).toContain('Partial');
    const saved = await owner([log(ids[1]!, 1, '2025-05-02', 13)]);
    expect((await read()).change?.delta).toBe(3);
    await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
    expect((await read()).change?.delta).toBe(1);
    const denied = await connect({ includePerformedExercises: false });
    await expect(benchmarksForToken(denied.token, query)).rejects.toMatchObject({ status: 403 });
  },
);
it('rechecks expiry, definition and schedule permission independently', async () => {
  const { token, grant } = await connect();
  const draft = (contextDigest: string) =>
    proposal(contextDigest, {
      action: 'benchmark.schedule',
      id,
      expectedRevision: 1,
      tests: [{ date: '2098-01-03', attemptId: randomUUID(), workoutId: randomUUID() }],
    });
  const limited = await connect({ benchmarks: { ...rights, define: false, schedule: false } });
  const page = await benchmarksForToken(limited.token, q);
  await expect(submitProposal(limited.token, draft(page.contextDigest))).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    submitProposal(
      limited.token,
      proposal(page.contextDigest, {
        action: 'benchmark.revise',
        id,
        expectedRevision: 1,
        protocol: indoorPower.protocols[0],
      }),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    createGrant({ label: 'No plan', version: 2, history, planning: null }),
  ).rejects.toMatchObject({ status: 403 });
  const pending = ref(
    await submitProposal(token, draft((await benchmarksForToken(token, q)).contextDigest)),
  );
  await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
  expect((await reviewProposal(pending)).applicability).toBe('expired');
  await expect(applyProposal({ ...pending, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    status: 403,
  });
  await expect(benchmarksForToken(token, q)).rejects.toMatchObject({ status: 401 });
});
it('pins the stream even if a reimport kept the same activity revision and mean', async () => {
  const { token } = await connect();
  const a = ride('2025-11-24', 205);
  await transaction((tx) => recordsRepository.save('activity', a, tx));
  const save = (watts: (number | null)[]) =>
    transaction((tx) =>
      savePowerStream(tx, {
        activityId: a.id,
        localDate: a.localDate,
        startedAt: a.startedAt,
        sampleSeconds: 1,
        watts,
        lapIndex: watts.map(() => 0),
        distanceMeters: null,
      }),
    );
  const query = { ...q, activityId: a.id };
  const read = () => benchmarksForToken(token, query);
  await save(Array(1200).fill(null));
  expect((await read()).source?.efforts[1]?.averagePowerWatts).toBeNull();
  await save(Array(1200).fill(205));
  const before = await read();
  const pending = ref(
    await submitProposal(
      token,
      proposal(before.contextDigest, {
        action: 'benchmark.attach',
        id,
        expectedRevision: 1,
        attemptId: randomUUID(),
        sourceRevision: before.source!.revision,
        source: { activityId: a.id, lap: 1 },
      }),
    ),
  );
  const review = await reviewProposal(pending);
  expect(review.applicability).toBe('ready');
  await save(Array.from({ length: 1200 }, (_, i) => (i % 2 ? 206 : 204)));
  const next = await read();
  expect(next.source?.efforts).toEqual(before.source?.efforts);
  expect(next.source?.revision).not.toBe(before.source?.revision);
  await expect(
    applyProposal({
      ...pending,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
});
it('counts two views of one recording once and forbids indirect moves of tracked sessions', async () => {
  const a = ride('2025-12-20', 220);
  await transaction((tx) => recordsRepository.save('activity', a, tx));
  const wid = randomUUID(),
    planId = randomUUID();
  const source = { activityId: a.id };
  await owner([
    { action: 'plan.create', values: { id: planId, title: 'Test block', startDate: a.localDate } },
    {
      action: 'workout.create',
      values: {
        id: wid,
        title: a.title,
        sport: a.sport,
        schedule: { kind: 'plan', planId, day: 1 },
      },
    },
    { action: 'workout.link', id: wid, expectedRevision: 1, activityId: a.id },
    {
      action: 'benchmark.attach',
      id,
      expectedRevision: 1,
      attemptId: randomUUID(),
      source: { workoutId: wid },
    },
    {
      action: 'benchmark.attach',
      id,
      expectedRevision: 1,
      attemptId: randomUUID(),
      source,
      sourceRevision: (await ownerBenchmarks(source)).source!.revision,
    },
  ]);
  const { token } = await connect();
  const results = (await benchmarksForToken(token, q)).results!;
  expect(results.change).toMatchObject({ baseline: 210, value: 220, delta: 10 });
  expect(results.attempts.filter((x) => x.exclusion === 'Already counted')).toHaveLength(1);
  const pending = randomUUID(),
    nextBlock = randomUUID();
  await owner([
    {
      action: 'plan.create',
      values: { id: nextBlock, title: 'Next block', startDate: '2025-12-21' },
    },
    {
      action: 'workout.create',
      values: {
        id: pending,
        title: a.title,
        sport: a.sport,
        schedule: { kind: 'plan', planId: nextBlock, day: 1 },
      },
    },
    {
      action: 'benchmark.attach',
      id,
      expectedRevision: 2,
      attemptId: randomUUID(),
      source: { workoutId: pending },
    },
  ]);
  const state = await loadWorkspace();
  expect(() =>
    applyCommands(
      state,
      [
        {
          action: 'plan.update',
          id: nextBlock,
          expectedRevision: 1,
          values: { startDate: '2025-12-22' },
        },
      ],
      { actor: 'agent' },
    ),
  ).toThrow(/tracked workout/);
  const restricted = await connect({
    benchmarks: { ...rights, activityIds: [benchmarkActivityId] },
  });
  await expect(
    benchmarksForToken(restricted.token, { ...q, workoutId: wid }),
  ).rejects.toMatchObject({ status: 403 });
  const scoped = await benchmarksForToken(restricted.token, q);
  await expect(
    submitProposal(
      restricted.token,
      proposal(scoped.contextDigest, {
        action: 'benchmark.revise',
        id,
        expectedRevision: 2,
        protocol: indoorPower.protocols[0],
      }),
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it('resolves ordered citations with the correct offsets before any interval read', async () => {
  const { token } = await connect();
  const planning = { from: '2098-01-01', to: '2098-12-31' };
  const access = grantScopeSchema.parse({
    version: 2,
    history: { ...history, activityComparisons: { recordings: 'all', sensors: ['power'] } },
    planning,
  });
  const read = await benchmarksForToken(token, q);
  const [latest, short, previous, , old] = read.results!.attempts;
  const calls: string[] = [];
  const resolve = benchmarkAttemptResolver(async (_tx, _scope, id) => {
    calls.push(id);
    return '1'.repeat(64);
  });
  const refs = [previous!.ref, latest!.ref];
  const result = await transaction((tx) => resolve(tx, access, refs));
  expect(result.query).toMatchObject({
    version: 1,
    baselineId: previous!.ref.activityId,
    metric: 'power',
    length: 1200,
    method: 'equal time',
    sources: [
      { id: previous!.ref.activityId, from: 0 },
      { id: latest!.ref.activityId, from: 720 },
    ],
  });
  expect(calls).toEqual(refs.map((r) => r.activityId));
  calls.length = 0;
  for (const other of [
    short!.ref,
    old!.ref,
    latest!.ref,
    { ...previous!.ref, sourceRevision: '0'.repeat(64) },
  ]) {
    await expect(transaction((tx) => resolve(tx, access, [latest!.ref, other]))).rejects.toThrow();
  }
  const restricted = grantScopeSchema.parse({
    version: 2,
    history: { ...history, from: '2025-12-10' },
    planning,
  });
  await expect(transaction((tx) => resolve(tx, restricted, refs))).rejects.toThrow();
  expect(calls).toEqual([]);
});

it('compares a paused 600 timer / 660 elapsed COROS climb with 630 elapsed and excludes timer-only records', async () => {
  const bid = randomUUID();
  await owner([
    {
      action: 'benchmark.define',
      id: bid,
      name: 'Ridge',
      sport: 'cycling',
      protocol: {
        metric: 'climbTime',
        timing: 'elapsed',
        unit: 's',
        direction: 'lower',
        distanceMeters: 58400,
        confirmation: 'same climb',
      },
    },
  ]);
  const { token } = await connect();
  const query = { benchmarkId: bid };
  for (const [i, elapsedSeconds] of [630, 660, null].entries()) {
    const startTime = '2025-03-0' + (i + 1) + 'T10:00:00Z';
    const a = {
      ...parseFitActivity(
        rideFit({
          startTime,
          elapsedSeconds,
          timerSeconds: i === 0 ? 630 : 600,
          localWallTime: null,
        }),
        'UTC',
        'synthetic',
      ),
      id: randomUUID(),
      revision: 1,
    };
    if (i === 1) expect(a).toMatchObject({ durationSeconds: 600, elapsedSeconds: 660 });
    await transaction((tx) => recordsRepository.save('activity', a, tx));
    const { source } = await ownerBenchmarks({ activityId: a.id });
    expect(source!.efforts[0]?.averagePowerWatts).toBe(i === 0 ? 207 : null);
    await owner([
      {
        action: 'benchmark.attach',
        id: bid,
        expectedRevision: i + 1,
        sourceRevision: source!.revision,
        source: { activityId: a.id, confirmedClimb: true },
        attemptId: randomUUID(),
      },
    ]);
  }
  const { results } = await ownerBenchmarks(query);
  expect(results!.improved).toBe(false);
  expect(results!.change).toMatchObject({
    baseline: 630,
    value: 660,
    delta: 30,
    lowerIsBetter: true,
  });
  expect(results!.attempts[0]).toMatchObject({
    value: null,
    durationSeconds: null,
    eligible: false,
    exclusion: 'Missing elapsed time',
  });
  expect((await benchmarksForToken(token, query)).results).toEqual(results);
  const climbs = await connect({ activityComparisons: { recordings: 'all', sensors: [] } });
  const attempts = results!.attempts;
  const measured = await activityComparisonForToken(climbs.token, {
    attempts: [attempts[2]!.ref, attempts[1]!.ref],
  });
  expect(measured.matches[0]).toMatchObject({ status: 'exact', improved: false });
  expect(measured.result.pairs[0].rows[0]).toMatchObject({ baseline: 630, value: 660, delta: 30 });
  await expect(
    activityComparisonForToken(climbs.token, { attempts: [attempts[2]!.ref, attempts[0]!.ref] }),
  ).rejects.toMatchObject({ code: 'stale_benchmark' });
});

it('does not turn a dropout or a lap boundary inside a thinned bucket into a measured effort', async () => {
  const seconds = maxPowerSamples + 2;
  const a = ride('2025-12-27', 211, seconds);
  delete a.averagePowerBasis;
  const query = { ...q, activityId: a.id };
  const { token } = await connect();
  const read = () => benchmarksForToken(token, query);
  await transaction(async (tx) => {
    await recordsRepository.save('activity', a, tx);
    const saved = await savePowerStream(tx, {
      activityId: a.id,
      startedAt: a.startedAt,
      localDate: a.localDate,
      sampleSeconds: 1,
      watts: Array.from({ length: seconds }, (_, i) => (i === 1 ? null : 200)),
      lapIndex: Array.from({ length: seconds }, (_, i) => (i < 1199 ? 0 : 1)),
      distanceMeters: null,
    });
    expect(saved.sampleSeconds).toBe(2);
  });
  const page = await read();
  expect(page.source?.efforts).toEqual([
    {
      lap: null,
      fromSeconds: 0,
      fromMeters: 0,
      distanceMeters: 10000,
      durationSeconds: seconds,
      averagePowerWatts: null,
    },
  ]);
  expect((await ownerBenchmarks(query)).source).toEqual(page.source);
  await expect(
    submitProposal(
      token,
      proposal(page.contextDigest, {
        action: 'benchmark.attach',
        id,
        expectedRevision: 1,
        attemptId: randomUUID(),
        source: { activityId: a.id, lap: 1 },
        sourceRevision: page.source!.revision,
      }),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await transaction((tx) =>
    recordsRepository.save('activity', { ...a, revision: 2, averagePowerBasis: 'elapsed' }, tx),
  );
  expect((await read()).source?.efforts).toMatchObject([{ lap: null, averagePowerWatts: 211 }]);
  delete a.elapsedSeconds;
  await transaction((tx) => recordsRepository.save('activity', { ...a, revision: 3 }, tx));
  expect((await read()).source?.efforts).toMatchObject([
    { lap: null, durationSeconds: null, averagePowerWatts: null },
  ]);
});

it('validates first-set loads and source kinds before scheduling a reviewed weighted retest and undoing it', async () => {
  const bid = randomUUID();
  const equipment = [{ equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 6 }];
  const target = {
    name: 'Lunge',
    measure: 'reps' as const,
    loadKind: 'external' as const,
    perSide: false,
    equipment,
  };
  const protocol = {
    metric: 'firstSet' as const,
    timing: 'performed' as const,
    unit: 'reps' as const,
    direction: 'higher' as const,
    target,
    loadKg: 12,
  };
  const define = {
    action: 'benchmark.define' as const,
    id: bid,
    sport: 'fitness_equipment',
    name: 'Weighted lunge',
    protocol,
  };
  const { token } = await connect();
  const invalid = { ...protocol, loadKg: 6 };
  const bad = { ...define, protocol: invalid };
  await expect(owner([bad])).rejects.toThrow(/equipment weights/);
  await expect(
    submitProposal(token, proposal((await benchmarksForToken(token, {})).contextDigest, bad)),
  ).rejects.toThrow();
  await owner([define]);
  const existing = { id: bid, expectedRevision: 1 };
  const query = { benchmarkId: bid };
  const page = await benchmarksForToken(token, query);
  const revise = { action: 'benchmark.revise' as const, ...existing, protocol: invalid };
  await expect(owner([revise])).rejects.toThrow(/equipment weights/);
  await expect(submitProposal(token, proposal(page.contextDigest, revise))).rejects.toThrow();
  const wid = randomUUID();
  await owner([
    {
      action: 'workout.create',
      values: {
        id: wid,
        sport: define.sport,
        title: define.name,
        schedule: { kind: 'independent', date: '2025-03-16' },
        exercises: [{ ...target, weightKg: 12, sets: 1 }],
      },
    },
  ]);
  const attach = {
    action: 'benchmark.attach' as const,
    ...existing,
    attemptId: randomUUID(),
    source: { workoutId: wid, exerciseId: 'slot-1', confirmedClimb: true as const },
  };
  await expect(owner([attach])).rejects.toThrow();
  await expect(submitProposal(token, proposal(page.contextDigest, attach))).rejects.toThrow();
  const workoutId = randomUUID();
  const schedule = {
    action: 'benchmark.schedule',
    ...existing,
    tests: [{ date: '2098-01-21', workoutId, attemptId: randomUUID() }],
  };
  const pending = ref(await submitProposal(token, proposal(page.contextDigest, schedule)));
  const review = await reviewProposal(pending);
  expect(review.applicability).toBe('ready');
  const audit = await applyProposal({
    ...pending,
    reviewedContextDigest: review.currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(audit.changes.find((x) => x.entity === 'workout')?.after).toMatchObject({
    id: workoutId,
    exercises: [{ ...target, weightKg: 12, sets: 1 }],
  });
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect((await ownerBenchmarks(query)).results?.attempts).toEqual([]);
});
const comparisonRights = { recordings: 'all', sensors: ['power'] };
async function selectedAttempts(token: string) {
  const page = await benchmarksForToken(token, q);
  const [last, short, previous] = page.results!.attempts;
  const request = { attempts: [previous!.ref, last!.ref] };
  return { page, request, short: short!.ref };
}
it('compares a verified whole effort with a saved lap through the owner and grant resolver without manufacturing stops', async () => {
  const { token } = await connect({ activityComparisons: comparisonRights });
  const { page, request, short } = await selectedAttempts(token);
  const agent = await activityComparisonForToken(token, request);
  const replay = JSON.parse(
    new URL(agent.ownerPath, 'https://example.test').searchParams.get('compareActivities')!,
  );
  const ownerView = await transaction((tx) => ownerActivityComparison(tx, replay));
  expect(agent.result).toEqual(ownerView.result);
  expect(agent.matches).toEqual([{ id: benchmarkActivityId, status: 'exact', improved: true }]);
  expect(agent.result.pairs[0].rows.find((r) => r.metric === 'power')).toMatchObject({
    baseline: 200,
    value: 210,
    delta: 10,
    percent: 5,
  });
  expect(agent.evidence.protocol?.attempts).toEqual(request.attempts);
  expect(agent.evidence.observations.map((o) => o.bounds)).toEqual([
    { axis: 'seconds', from: 0, to: 1200 },
    { axis: 'seconds', from: 720, to: 1920 },
  ]);
  expect(agent.intervals.every((r) => r.stats?.movingSeconds === null)).toBe(true);
  expect(JSON.stringify(agent)).not.toMatch(/externalId|latitude|longitude|\bwatts\b|plot/i);
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  for (const other of [
    short,
    page.results!.attempts.at(-1)!.ref,
    { ...request.attempts[0]!, sourceRevision: '0'.repeat(64) },
  ])
    await expect(
      activityComparisonForToken(token, { attempts: [other, request.attempts[1]] }),
    ).rejects.toThrow();
  for (const patch of [
    { activityComparisons: undefined },
    { benchmarks: undefined },
    { benchmarks: { ...rights, results: false, link: false } },
    { benchmarks: { ...rights, activityIds: [benchmarkActivityId] } },
    { activityComparisons: { recordings: 'all', sensors: [] } },
    {
      activityComparisons: {
        ...comparisonRights,
        recordings: request.attempts.map((ref, i) => ({
          id: ref.activityId,
          sensors: i === 1 ? [] : ['power'],
        })),
      },
    },
    {
      activityComparisons: {
        ...comparisonRights,
        recordings: [
          { id: short.activityId, sensors: ['power'] },
          { id: benchmarkActivityId, sensors: ['power'] },
        ],
      },
    },
  ]) {
    const restricted = await connect({ activityComparisons: comparisonRights, ...patch });
    await expect(activityComparisonForToken(restricted.token, request)).rejects.toMatchObject({
      status: 403,
    });
  }
  await connection()`update activity_records.power_streams set watts=watts where activity_id=${benchmarkActivityId}`;
  await expect(transaction((tx) => ownerActivityComparison(tx, replay))).rejects.toMatchObject({
    code: 'stale_benchmark',
  });
});
it('binds immutable attempt evidence to an independently authorized repeat, review, explicit confirmation and undo', async () => {
  const { token } = await connect({ activityComparisons: comparisonRights });
  const { request, page } = await selectedAttempts(token);
  const { evidence } = await activityComparisonForToken(token, request);
  const schedule = {
    action: 'benchmark.schedule',
    id,
    expectedRevision: page.definitions[0].revision,
    tests: [{ date: '2098-01-21', workoutId: randomUUID(), attemptId: randomUUID() }],
  };
  const draft = { ...proposal(page.contextDigest, schedule), activityEvidence: evidence };
  expect((await preflightProposal(token, draft)).status).toBe('checked');
  const pending = ref(await submitProposal(token, draft));
  expect((await proposalDetails({ id: pending.id })).activityEvidence).toEqual(evidence);
  const review = await reviewProposal(pending);
  expect(review.applicability).toBe('ready');
  expect(review.benchmark?.before?.change?.delta).toBe(10);
  const apply = {
    ...pending,
    reviewedContextDigest: review.currentContextDigest,
    idempotencyKey: randomUUID(),
  };
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'confirmation_required' });
  const audit = await applyProposal({
    ...apply,
    confirmedComparison: true,
    idempotencyKey: randomUUID(),
  });
  expect(audit.changes.map((c) => c.entity).sort()).toEqual(['benchmark', 'workout']);
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect((await benchmarksForToken(token, q)).results).toEqual(page.results);
});
it('rejects mixed, unsupported, grant-swapped and stale benchmark citations and allows rejection', async () => {
  const { token } = await connect({ activityComparisons: comparisonRights });
  const { page, request } = await selectedAttempts(token);
  const { evidence } = await activityComparisonForToken(token, request);
  const schedule = {
    action: 'benchmark.schedule',
    id,
    expectedRevision: page.definitions[0].revision,
    tests: [{ date: '2098-01-22', workoutId: randomUUID(), attemptId: randomUUID() }],
  };
  const draft = { ...proposal(page.contextDigest, schedule), activityEvidence: evidence };
  await expect(
    preflightProposal(token, { ...draft, commands: [schedule, schedule] }),
  ).rejects.toThrow();
  await expect(
    preflightProposal(token, {
      ...draft,
      commands: [
        {
          action: 'benchmark.detach',
          id,
          expectedRevision: schedule.expectedRevision,
          attemptId: request.attempts[0]!.attemptId,
        },
      ],
    }),
  ).rejects.toMatchObject({ code: 'invalid_comparison_target' });
  for (const patch of [
    {},
    { benchmarks: { ...rights, schedule: false } },
    { activityComparisons: undefined },
  ]) {
    const other = await connect({ activityComparisons: comparisonRights, ...patch });
    const contextDigest = (await benchmarksForToken(other.token, q)).contextDigest;
    await expect(
      submitProposal(other.token, { ...draft, contextDigest, idempotencyKey: randomUUID() }),
    ).rejects.toThrow();
  }
  const pending = ref(await submitProposal(token, draft));
  const checked = await reviewProposal(pending);
  expect(checked.applicability).toBe('ready');
  // Replace only the stored stream. The benchmark result and digest are identical,
  // but the recording stamp bound into the comparison changes.
  await connection()`update activity_records.power_streams set watts=watts where activity_id=${benchmarkActivityId}`;
  expect((await benchmarksForToken(token, q)).contextDigest).toEqual(page.contextDigest);
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(
    applyProposal({
      ...pending,
      confirmedComparison: true,
      reviewedContextDigest: checked.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 409 });
  await rejectProposal({ id: pending.id });
});
it('revalidates the protocol for a workout citation and accepts a separately requested benchmark definition', async () => {
  const { token } = await connect({ activityComparisons: comparisonRights });
  const { page, request } = await selectedAttempts(token);
  const { evidence } = await activityComparisonForToken(token, request);
  const protocol = indoorPower.protocols[0]!;
  const definition = {
    action: 'benchmark.define',
    id: randomUUID(),
    sport: 'cycling',
    name: 'Repeat test',
    protocol,
  };
  const trial = ref(
    await submitProposal(token, {
      ...proposal((await benchmarksForToken(token, {})).contextDigest, definition),
      activityEvidence: evidence,
    }),
  );
  expect((await reviewProposal(trial)).applicability).toBe('ready');
  await rejectProposal({ id: trial.id });
  const workout = {
    action: 'workout.create',
    values: {
      title: 'Steady power',
      sport: 'cycling',
      durationSeconds: 1200,
      schedule: { kind: 'independent', date: '2098-01-17' },
    },
  };
  const pending = ref(
    await submitProposal(token, {
      ...proposal((await contextForToken(token)).contextDigest, workout),
      activityEvidence: evidence,
    }),
  );
  expect((await reviewProposal(pending)).applicability).toBe('ready');
  await owner([
    {
      action: 'benchmark.revise',
      id,
      expectedRevision: page.definitions[0].revision,
      protocol: {
        ...protocol,
        metric: 'averagePower',
        timing: 'elapsed',
        direction: 'higher',
        unit: 'W',
        durationSeconds: 900,
      },
    },
  ]);
  await expect(activityComparisonForToken(token, request)).rejects.toMatchObject({
    code: 'stale_benchmark',
  });
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await rejectProposal({ id: pending.id });
});

it('respects the workout date limit when scheduling a benchmark', async () => {
  const today = todayInTimeZone();
  const { token } = await createGrant({
    label: 'Limited repeats',
    version: 2,
    history: { ...history, to: today },
    planning: { from: today, to: null, workoutDates: { from: today, to: '2098-01-02' } },
  });
  const { contextDigest } = await benchmarksForToken(token, q);
  const draft = (date: string) =>
    proposal(contextDigest, {
      action: 'benchmark.schedule',
      id,
      expectedRevision: 1,
      tests: [{ date, attemptId: randomUUID(), workoutId: randomUUID() }],
    });
  await expect(submitProposal(token, draft('2098-01-03'))).rejects.toMatchObject({
    status: 403,
    code: 'out_of_scope',
  });
  await expect(submitProposal(token, draft('2098-01-02'))).resolves.toHaveProperty('id');
});
