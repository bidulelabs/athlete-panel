import { pairAgent } from '../support/agent-pair';
import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  proposalDetails,
  revokeGrant,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { unexpired } from '../../plugins/agent-bridge/revisions';
import { syntheticDay } from '../fixtures/historical';
import agentBridge from '../../plugins/agent-bridge/server';
const url = isolatedDatabaseUrl();
const workoutId = '00000000-0000-4000-8000-000000000002';
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  await connection()`delete from host.settings where key='maintenance'`;
});
afterEach(() => vi.restoreAllMocks());
afterAll(closeDatabase);
async function readBeforeProposal() {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Ride',
          sport: 'cycling',
          schedule: { kind: 'independent', date: '2026-10-24' },
          durationSeconds: 3600,
          notes: 'PRIVATE_WORKOUT_NOTE',
        },
      },
    ],
  });
  const grant = await pairAgent({ label: 'Review test', role: 'Plan' });
  const context = await contextForToken(grant.token);
  const submit = (token = grant.token, contextDigest = context.contextDigest) =>
    submitProposal(token, {
      commands: [
        {
          action: 'workout.update',
          id: workoutId,
          expectedRevision: 1,
          values: { durationSeconds: 1800 },
        },
      ],
      summary: 'Shorten ride',
      contextDigest,
      idempotencyKey: randomUUID(),
    });
  return { grant, context, submit };
}
async function proposal() {
  const { grant, context, submit } = await readBeforeProposal();
  const submitted = await submit();
  return { grant, input: { id: submitted.id, digest: submitted.digest }, context };
}
async function health(value = 5000) {
  const sql = connection();
  const record = {
    id: '00000000-0000-4000-8000-000000000009',
    revision: 1,
    provider: 'garmin',
    externalId: '555:steps:2026-10-24',
    metric: 'steps',
    localDate: '2026-10-24',
    measuredAt: null,
    value,
  };
  await sql`insert into activity_records.records(kind,id,revision,data) values('health',${record.id},1,${sql.json(record)}) on conflict(kind,id) do update set data=excluded.data`;
}
async function importRun(date = '2026-10-24') {
  const sql = connection();
  const run = syntheticDay(date, 1).activities[0]!;
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
}
it.each(['activity', 'health'])(
  'saves the agent’s original read when %s arrives before submission',
  async (entity) => {
    const { grant, context, submit } = await readBeforeProposal();
    // A later read under the same grant must not replace the baseline for this draft.
    if (entity === 'activity') await importRun();
    else await health();
    const newer = await contextForToken(grant.token);
    expect(newer.contextDigest).not.toBe(context.contextDigest);
    const submitted = await submit();
    const input = { id: submitted.id, digest: submitted.digest };
    const sql = connection();
    const [stored] = await sql`select context from host.proposals where id=${input.id}`;
    expect(stored.context).toMatchObject({
      digest: context.contextDigest,
      snapshot: { activities: [], health: [] },
    });
    expect(JSON.stringify(stored.context)).not.toContain('PRIVATE_WORKOUT_NOTE');
    const review = await reviewProposal(input);
    expect(review.applicability).toBe('review-required');
    expect(review.contextChanges.map((c) => c.entity)).toEqual([entity]);
    expect(review.currentContextDigest).toBe(newer.contextDigest);
    const apply = { ...input, idempotencyKey: randomUUID() };
    await expect(applyProposal(apply)).rejects.toMatchObject({
      code: 'stale_context',
      status: 409,
    });
    expect((await loadWorkspace()).workouts[0]?.durationSeconds).toBe(3600);
    await applyProposal({ ...apply, reviewedContextDigest: review.currentContextDigest });
    expect((await loadWorkspace()).workouts[0]?.durationSeconds).toBe(1800);
  },
);
it('shows both unseen imports when another arrives between review and apply', async () => {
  const { submit } = await readBeforeProposal();
  await importRun();
  const submitted = await submit();
  const input = { id: submitted.id, digest: submitted.digest };
  const first = await reviewProposal(input);
  await health();
  await expect(
    applyProposal({
      ...input,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: first.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  const latest = await reviewProposal(input);
  expect(latest.contextChanges.map((c) => c.entity)).toEqual(['activity', 'health']);
  expect(latest.currentContextDigest).not.toBe(first.currentContextDigest);
});
it('keeps the daily health behind a weekly average in a version 3 proposal', async () => {
  calendar.today = '2026-11-14';
  const { token } = await pairAgent({
    label: 'Weekly health',
    workoutDates: { from: '2026-10-01', to: '2026-11-20' },
  });
  await health(5000);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
  const read = await contextForToken(token).finally(() => vi.useRealTimers());
  expect(read.context.health).toEqual([]);
  expect(read.context.healthWeeks.map((w) => w.metrics.steps.average)).toContain(5000);
  await health(6500);
  const { id, digest } = await submitProposal(token, {
    commands: [{ action: 'plan.create', values: { title: 'Weekly run', startDate: '2026-11-15' } }],
    summary: 'Weekly plan',
    contextDigest: read.contextDigest,
    idempotencyKey: randomUUID(),
  });
  const sql = connection();
  const [stored] = await sql`select context from host.proposals where id=${id}`;
  expect(stored.context).toMatchObject({ version: 3, snapshot: { health: [{ value: 5000 }] } });

  await agentBridge.schedule();
  const review = await reviewProposal({ id, digest });
  expect(review).toMatchObject({
    applicability: 'review-required',
    contextChanges: [{ entity: 'health', before: { value: 5000 }, after: { value: 6500 } }],
  });
  await applyProposal({
    id,
    digest,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: review.currentContextDigest,
  });
});
it('does not require renewed review for an import outside planning dates', async () => {
  const { submit } = await readBeforeProposal();
  await importRun('2026-10-18');
  const { id, digest } = await submit();
  expect(await reviewProposal({ id, digest })).toMatchObject({
    applicability: 'ready',
    contextChanges: [],
  });
});
it.each([
  { action: 'workout.update', id: workoutId, expectedRevision: 1, values: { title: 'Owner edit' } },
  {
    action: 'profile.set',
    expectedRevision: null,
    values: { displayName: 'Synthetic owner', timezone: 'Europe/Paris' },
  },
])('refuses a draft after an import and $action', async (command) => {
  const { submit } = await readBeforeProposal();
  await health();
  await mutate({ idempotencyKey: randomUUID(), commands: [command] });
  await expect(submit()).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
it('rejects an unknown stale digest and one read only by another grant', async () => {
  const { submit, grant } = await readBeforeProposal();
  const other = await pairAgent({ label: 'Other reader', role: 'Plan' });
  // Identical scopes currently hash to the same digest. Only the first grant read it.
  await expect(submit(other.token)).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  await health();
  await contextForToken(other.token);
  for (const request of [() => submit(other.token), () => submit(grant.token, '0'.repeat(64))])
    await expect(request()).rejects.toMatchObject({ code: 'stale_context', status: 409 });
});
it('deduplicates redacted reads and discards temporary snapshots on revocation or expiry', async () => {
  const { grant } = await readBeforeProposal();
  const sql = connection();
  const reads = (id: string) =>
    sql`select snapshot from agent_bridge.planning_reads where grant_id=${id}`;
  await contextForToken(grant.token);
  const retained = await reads(grant.grant.id);
  expect(retained).toHaveLength(1);
  expect(JSON.stringify(retained)).not.toContain('PRIVATE_WORKOUT_NOTE');
  const stillActive = await pairAgent({ label: 'Active', role: 'Plan' });
  await contextForToken(stillActive.token);
  await revokeGrant({ id: grant.grant.id });
  expect(await reads(grant.grant.id)).toHaveLength(0);
  await agentBridge.schedule();
  expect(await reads(stillActive.grant.id)).toHaveLength(1);
  await sql`update host.grants set expires_at=now() where id=${stillActive.grant.id}`;
  await agentBridge.schedule();
  expect(await reads(stillActive.grant.id)).toHaveLength(0);
});
it('blocks owner application and further reads or submissions when private agent access expires', async () => {
  const { grant, input } = await proposal();
  await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${grant.grant.id}`;
  await expect(contextForToken(grant.token)).rejects.toMatchObject({ code: 'invalid_grant' });
  await expect(
    submitProposal(grant.token, {
      commands: [{ action: 'workout.delete', id: workoutId, expectedRevision: 1 }],
      summary: 'Expired',
      contextDigest: 'a'.repeat(64),
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
  expect((await reviewProposal(input)).applicability).toBe('expired');
  await expect(applyProposal({ ...input, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'invalid_grant',
  });
  expect((await loadWorkspace()).workouts[0]?.durationSeconds).toBe(3600);
});
it('expires at precisely seven days and retains identical committed retries after expiry', async () => {
  const { input } = await proposal();
  // Use the database clock that actually decides expiry. One statement
  // fixes its timestamp across all three millisecond boundaries, including
  // the last valid instant, independent of processing time and DST.
  const sql = connection();
  const boundaries = await sql`select ${unexpired(sql, true)} as active from (
    select n, date_trunc('milliseconds',statement_timestamp()) - interval '168 hours'
      + n * interval '1 millisecond' as created_at from generate_series(-1,1) n
  ) instants order by n desc`;
  expect(boundaries.map((row) => row.active)).toEqual([true, false, false]);
  await sql`update host.proposals set created_at=now()-interval '167 hours' where id=${input.id}`;
  expect((await reviewProposal(input)).applicability).toBe('ready');
  await sql`update host.proposals set created_at=now()-interval '168 hours' where id=${input.id}`;
  expect((await reviewProposal(input)).applicability).toBe('expired');
  const request = { ...input, idempotencyKey: randomUUID() };
  await expect(applyProposal(request)).rejects.toMatchObject({ code: 'proposal_expired' });
  await sql`update host.proposals set created_at=now()-interval '167 hours' where id=${input.id}`;
  const applied = await applyProposal(request);
  await sql`update host.proposals set created_at=now()-interval '169 hours' where id=${input.id}`;
  expect(await applyProposal(request)).toEqual(applied);
});
it('still blocks a revoked grant after a successful review', async () => {
  const { grant, input } = await proposal();
  const review = await reviewProposal(input);
  await revokeGrant({ id: grant.grant.id });
  expect((await reviewProposal(input)).applicability).toBe('revoked');
  await expect(
    applyProposal({
      ...input,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
});
it('requires fresh review of context-only changes and preserves the exact immutable edits', async () => {
  const { input } = await proposal();
  const [original] =
    await connection()`select commands,changes,context,digest from host.proposals where id=${input.id}`;
  expect(JSON.stringify(original.context)).not.toContain('PRIVATE_WORKOUT_NOTE');
  expect(original.context.version).toBe(3);
  await health();
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('review-required');
  expect(review.contextChanges).toHaveLength(1);
  expect(review.contextChanges[0]?.entity).toBe('health');
  expect(JSON.stringify(review)).not.toContain('PRIVATE_WORKOUT_NOTE');
  const key = randomUUID();
  await expect(applyProposal({ ...input, idempotencyKey: key })).rejects.toMatchObject({
    code: 'stale_context',
  });
  const applied = await applyProposal({
    ...input,
    idempotencyKey: key,
    reviewedContextDigest: review.currentContextDigest,
  });
  expect(applied.changes).toEqual(original.changes);
  const [stored] =
    await connection()`select commands,changes,context,digest from host.proposals where id=${input.id}`;
  expect(stored).toEqual(original);
  expect((await loadWorkspace()).workouts[0]?.notes).toBe('PRIVATE_WORKOUT_NOTE');
});
it('rejects a further context change between review and apply without partial writes', async () => {
  const { input } = await proposal();
  await health();
  const review = await reviewProposal(input);
  await health(6500);
  const key = randomUUID();
  await expect(
    applyProposal({
      ...input,
      idempotencyKey: key,
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
  expect((await loadWorkspace()).workouts[0]?.durationSeconds).toBe(3600);
  expect(await connection()`select key from host.idempotency where key=${key}`).toHaveLength(0);
  const latest = await reviewProposal(input);
  await applyProposal({
    ...input,
    idempotencyKey: key,
    reviewedContextDigest: latest.currentContextDigest,
  });
});
async function saveRun(id: string, date: string, durationSeconds: number) {
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Synthetic run',
          sport: 'running',
          schedule: { kind: 'independent', date },
          durationSeconds,
        },
      },
    ],
  });
}
it('returns the planned load of the saved state the review reads, on every review', async () => {
  const readByAgentId = '00000000-0000-4000-8000-000000000011';
  const outsideGrantId = '00000000-0000-4000-8000-000000000012';
  const savedAfterId = '00000000-0000-4000-8000-000000000013';
  await saveRun(readByAgentId, '2026-10-22', 1800);
  await saveRun(outsideGrantId, '2026-10-18', 1200);
  const { input } = await proposal();
  const review = await reviewProposal({ ...input, weekStartsOn: 0 });
  expect((await proposalDetails({ id: input.id })).agentLabel).toBe('Review test');
  const days = review.plannedLoad?.weeks[0]?.dailyDurationSeconds;
  expect(days?.[0]).toMatchObject({
    date: '2026-10-18',
    now: { value: 1200 },
    afterProposal: { value: 1200 },
  });
  expect(days?.[3]?.now.value).toBe(0);
  expect(days?.[6]).toMatchObject({
    date: '2026-10-24',
    now: { value: 3600 },
    afterProposal: { value: 1800 },
  });
  expect(review.contextChanges).toEqual([]);
  expect(review.plannedLoad?.weeks).toMatchObject([
    {
      weekStart: '2026-10-18',
      now: { sessions: 3, durationSeconds: { value: 6600 } },
      afterProposal: { sessions: 3, durationSeconds: { value: 4800 } },
    },
  ]);
  expect(review.plannedLoad?.movedOutWorkouts).toEqual([]);
  await saveRun(savedAfterId, '2026-10-21', 600);
  const retried = await reviewProposal({ ...input, weekStartsOn: 0 });
  expect(retried.plannedLoad?.weeks[0]?.dailyDurationSeconds?.[3]?.now.value).toBe(600);
  expect(retried.contextChanges).toHaveLength(1);
  expect(retried.plannedLoad?.weeks).toMatchObject([
    {
      now: { sessions: 4, durationSeconds: { value: 7200 } },
      afterProposal: { sessions: 4, durationSeconds: { value: 5400 } },
    },
  ]);
});
it('cuts the weeks of the planned load where the client says weeks start', async () => {
  const { input } = await proposal();
  const weekOf = async (weekStartsOn: 0 | 1) =>
    (await reviewProposal({ ...input, weekStartsOn })).plannedLoad?.weeks.map(
      (week) => week.weekStart,
    );
  expect(await weekOf(1)).toEqual(['2026-10-19']);
  expect(await weekOf(0)).toEqual(['2026-10-18']);
});
it('returns no planned load without the week start, or for a proposal that cannot apply', async () => {
  const { input } = await proposal();
  expect((await reviewProposal(input)).plannedLoad).toBeUndefined();
  expect((await reviewProposal({ ...input, weekStartsOn: 1 })).plannedLoad).toBeDefined();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { title: 'Owner changed this' },
      },
    ],
  });
  const review = await reviewProposal({ ...input, weekStartsOn: 1 });
  expect(review.applicability).toBe('conflict');
  expect(review.plannedLoad).toBeUndefined();
});
it('requires replacement for conflicting mutations even with a fresh context digest', async () => {
  const { input } = await proposal();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { title: 'Owner changed this' },
      },
    ],
  });
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('conflict');
  expect(review.conflicts).toHaveLength(1);
  await expect(
    applyProposal({
      ...input,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: review.conflicts[0]?.code });
});
it('detects a changed expanded diff even when a record revision was not bumped', async () => {
  const { input } = await proposal();
  await connection()`update training.records set data=jsonb_set(data,'{title}','"Unexpected correction"') where id=${workoutId}`;
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('conflict');
  expect(review.conflicts[0]).toMatchObject({
    code: 'proposal_changed',
    message:
      'The resulting edits differ from the proposed changes. Request a replacement proposal.',
  });
});
const planId = '00000000-0000-4000-8000-000000000001';
const mondayRunId = '00000000-0000-4000-8000-000000000003';
const thursdayIntervalsId = '00000000-0000-4000-8000-000000000004';
const shortenIntervals = {
  action: 'workout.update',
  id: thursdayIntervalsId,
  expectedRevision: 1,
  values: { durationSeconds: 3000 },
};
const renameMondayRun = {
  action: 'workout.update',
  id: mondayRunId,
  expectedRevision: 1,
  values: { title: 'Recovery run' },
};
const movePlanStart = {
  action: 'plan.update',
  id: planId,
  expectedRevision: 1,
  values: { startDate: '2026-10-20' },
};
async function planProposal(command: object) {
  const createPlanWorkout = (day: number, id: string, title: string) => ({
    action: 'workout.create',
    values: { id, title, sport: 'running', schedule: { kind: 'plan', planId, day } },
  });
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      { action: 'plan.create', values: { id: planId, title: 'Build', startDate: '2026-10-19' } },
      createPlanWorkout(1, mondayRunId, 'Easy run'),
      createPlanWorkout(4, thursdayIntervalsId, 'Intervals'),
    ],
  });
  const grant = await pairAgent({ label: 'Plan test', role: 'Plan' });
  const submitted = await submitProposal(grant.token, {
    commands: [command],
    summary: 'Plan change',
    contextDigest: (await contextForToken(grant.token)).contextDigest,
    idempotencyKey: randomUUID(),
  });
  return { id: submitted.id, digest: submitted.digest };
}
it('applies a proposal on one plan workout once the owner reviews an edit of another workout', async () => {
  const input = await planProposal(shortenIntervals);
  await mutate({ idempotencyKey: randomUUID(), commands: [renameMondayRun] });
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('review-required');
  expect(review.contextChanges.map((change) => change.id)).toEqual([mondayRunId]);
  const key = randomUUID();
  await expect(applyProposal({ ...input, idempotencyKey: key })).rejects.toMatchObject({
    code: 'stale_context',
  });
  await applyProposal({
    ...input,
    idempotencyKey: key,
    reviewedContextDigest: review.currentContextDigest,
  });
  const { workouts } = await loadWorkspace();
  expect(workouts.find((w) => w.id === thursdayIntervalsId)?.durationSeconds).toBe(3000);
  expect(workouts.find((w) => w.id === mondayRunId)?.title).toBe('Recovery run');
});
it.each([
  [
    'an owner edit of the proposed workout',
    shortenIntervals,
    { ...shortenIntervals, values: { title: 'Owner intervals' } },
    'STALE_REVISION',
  ],
  ['an owner move of the plan start', shortenIntervals, movePlanStart, 'STALE_REVISION'],
  [
    'an owner edit of a workout the proposed plan move shifts',
    movePlanStart,
    renameMondayRun,
    'proposal_changed',
  ],
])('still conflicts after %s', async (_, proposed, ownerCommand, code) => {
  const input = await planProposal(proposed);
  await mutate({ idempotencyKey: randomUUID(), commands: [ownerCommand] });
  const review = await reviewProposal(input);
  expect(review.applicability).toBe('conflict');
  expect(review.conflicts[0]?.code).toBe(code);
});
it('rejects tampering with stored commands while retaining the submitted digest', async () => {
  const { input } = await proposal();
  await connection()`update host.proposals set summary='Tampered summary' where id=${input.id}`;
  await expect(reviewProposal(input)).rejects.toMatchObject({ code: 'digest_mismatch' });
});
it('rolls back domain, audit, proposal and idempotency writes when audit persistence fails', async () => {
  const { input } = await proposal();
  const sql = connection();
  await sql`create function host.reject_review_test() returns trigger language plpgsql as 'begin raise exception ''synthetic audit failure''; end'`;
  await sql`create trigger reject_review_test before insert on host.changes for each row execute function host.reject_review_test()`;
  const key = randomUUID();
  try {
    await expect(applyProposal({ ...input, idempotencyKey: key })).rejects.toThrow(
      'synthetic audit failure',
    );
    expect((await loadWorkspace()).workouts[0]?.durationSeconds).toBe(3600);
    expect((await reviewProposal(input)).applicability).toBe('ready');
    expect(await sql`select key from host.idempotency where key=${key}`).toHaveLength(0);
  } finally {
    await sql`drop trigger reject_review_test on host.changes`;
    await sql`drop function host.reject_review_test()`;
  }
});

it('checks marked rides without saving, checks again at submission and binds requirements to review and apply', async () => {
  const { preflightProposal } = await import('../../plugins/agent-bridge/service');
  const { setPluginActivation } = await import('../../packages/host/src/plugins');
  const providers = await import('../../instance/registry.workout-validators');
  // A previous test run may have left the live plugin enabled.
  await setPluginActivation({ id: 'cycling-zwo-export', enabled: false });
  const { grant, context } = await readBeforeProposal();
  const runId = randomUUID(),
    key = randomUUID();
  const build = (distance: boolean, contextDigest = context.contextDigest) => ({
    contextDigest,
    summary: 'A Zwift workout and a run',
    idempotencyKey: key,
    requirements: { zwiftWorkoutIds: [workoutId] },
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: {
          steps: [
            {
              kind: 'work',
              durationSeconds: distance ? null : 240,
              distanceMeters: distance ? 800 : null,
              target: { kind: 'powerPercentFtp', percent: 85 },
            },
          ],
        },
      },
      {
        action: 'workout.create',
        values: {
          id: runId,
          title: 'Easy run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-10-24' },
        },
      },
    ],
  });
  expect(context.capabilities.zwiftWorkouts).toBe(false);
  await expect(preflightProposal(grant.token, build(false))).rejects.toMatchObject({
    code: 'zwift_unavailable',
    message: expect.stringContaining('Ask the owner to enable it in Plugins'),
  });
  await expect(submitProposal(grant.token, build(false))).rejects.toMatchObject({
    code: 'zwift_unavailable',
    message: expect.stringContaining('Ask the owner to enable it in Plugins'),
  });
  const uninstalled = vi.spyOn(providers, 'workoutValidators', 'get').mockReturnValue({});
  try {
    await expect(preflightProposal(grant.token, build(false))).rejects.toMatchObject({
      code: 'zwift_unavailable',
      message: expect.stringContaining('Ask the owner or server operator'),
    });
  } finally {
    uninstalled.mockRestore();
  }
  await setPluginActivation({ id: 'cycling-zwo-export', enabled: true });
  const enabledContext = await contextForToken(grant.token);
  expect(enabledContext.capabilities.zwiftWorkouts).toBe(true);
  for (const submit of [preflightProposal, submitProposal])
    await expect(
      submit(grant.token, build(true, enabledContext.contextDigest)),
    ).rejects.toMatchObject({
      code: 'zwift_incompatible',
      details: [{ path: ['workouts', workoutId, 'steps', '0', 'distanceMeters'] }],
    });
  expect(
    await preflightProposal(grant.token, build(false, enabledContext.contextDigest)),
  ).toMatchObject({
    status: 'checked',
    readyForZwift: [workoutId],
  });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  expect(await connection()`select key from host.idempotency where key=${key}`).toHaveLength(0);
  const proposed = await submitProposal(grant.token, build(false, enabledContext.contextDigest));
  const input = { id: proposed.id, digest: proposed.digest };
  expect(await reviewProposal(input)).toMatchObject({
    applicability: 'ready',
    readyForZwift: [workoutId],
  });
  await expect(
    submitProposal(grant.token, {
      ...build(false, enabledContext.contextDigest),
      requirements: { zwiftWorkoutIds: [runId] },
    }),
  ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  const sql = connection();
  await sql`update host.proposals set context=jsonb_set(context,'{requirements,zwiftWorkoutIds}',${sql.json([runId])}) where id=${proposed.id}`;
  await expect(applyProposal({ ...input, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'digest_mismatch',
  });
  expect((await loadWorkspace()).workouts.map((w) => [w.id, w.revision])).toEqual([[workoutId, 1]]);
});

it('rechecks saved FTP and live or installed capability between review and apply', async () => {
  const { setPluginActivation } = await import('../../packages/host/src/plugins');
  const providers = await import('../../instance/registry.workout-validators');
  await setPluginActivation({ id: 'cycling-zwo-export', enabled: true });
  const profile = (ftpWatts: number | null, expectedRevision: number | null) =>
    mutate({
      idempotencyKey: randomUUID(),
      commands: [{ action: 'profile.set', expectedRevision, values: { ftpWatts } }],
    });
  await profile(250, null);
  const { grant, context } = await readBeforeProposal();
  const proposal = await submitProposal(grant.token, {
    idempotencyKey: randomUUID(),
    summary: 'Ride at 200 watts',
    contextDigest: context.contextDigest,
    requirements: { zwiftWorkoutIds: [workoutId] },
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: {
          steps: [
            {
              kind: 'work',
              durationSeconds: 240,
              target: { kind: 'powerWatts', min: 200, max: 200 },
            },
          ],
        },
      },
    ],
  });
  const input = { id: proposal.id, digest: proposal.digest },
    apply = { ...input, idempotencyKey: randomUUID() };
  expect(await reviewProposal(input)).toMatchObject({
    applicability: 'ready',
    readyForZwift: [workoutId],
  });
  await setPluginActivation({ id: 'cycling-zwo-export', enabled: false });
  expect(await reviewProposal(input)).toMatchObject({
    applicability: 'conflict',
    conflicts: [
      {
        code: 'zwift_unavailable',
        message: expect.stringContaining('Enable it in Plugins to review or apply'),
      },
    ],
  });
  await expect(applyProposal(apply)).rejects.toMatchObject({
    code: 'zwift_unavailable',
    message: expect.stringContaining('Enable it in Plugins to review or apply'),
  });
  await setPluginActivation({ id: 'cycling-zwo-export', enabled: true });
  const installed = vi.spyOn(providers, 'workoutValidators', 'get').mockReturnValue({});
  try {
    expect(await reviewProposal(input)).toMatchObject({
      applicability: 'conflict',
      conflicts: [
        {
          code: 'zwift_unavailable',
          message: expect.stringContaining('Ask the server operator'),
        },
      ],
    });
    await expect(applyProposal(apply)).rejects.toMatchObject({
      code: 'zwift_unavailable',
      message: expect.stringContaining('Ask the server operator'),
    });
  } finally {
    installed.mockRestore();
  }
  await profile(null, 1);
  expect(await reviewProposal(input)).toMatchObject({
    applicability: 'conflict',
    conflicts: [{ code: 'zwift_incompatible' }],
  });
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'zwift_incompatible' });
  expect((await loadWorkspace()).workouts[0]?.revision).toBe(1);
  await profile(275, 2);
  const revised = await reviewProposal(input);
  expect(revised).toMatchObject({ applicability: 'review-required', readyForZwift: [workoutId] });
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'stale_context' });
  await applyProposal({ ...apply, reviewedContextDigest: revised.currentContextDigest });
  expect((await loadWorkspace()).workouts[0]?.revision).toBe(2);
});

it('compares both weeks of a move with unchanged sessions outside the grant on each side', async () => {
  const date = { from: '2026-10-23', to: '2026-10-26' };
  await saveRun(randomUUID(), '2026-10-19', 1200);
  await saveRun(workoutId, date.from, 1800);
  await saveRun(randomUUID(), '2026-10-28', 2400);
  const { token } = await pairAgent({ label: 'Move a run', workoutDates: date });
  const read = await contextForToken(token, date);
  const { id, digest } = await submitProposal(token, {
    contextDigest: read.contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Move Friday to Monday',
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { schedule: { kind: 'independent', date: date.to } },
      },
    ],
  });
  const review = await reviewProposal({ id, digest, weekStartsOn: 1 });
  const weeks = review.plannedLoad?.weeks;
  expect(weeks?.map((week) => week.weekStart)).toEqual(['2026-10-19', '2026-10-26']);
  expect(
    weeks?.map((week) =>
      week.dailyDurationSeconds?.map((day) => [day.now.value, day.afterProposal.value]),
    ),
  ).toEqual([
    [
      [1200, 1200],
      [0, 0],
      [0, 0],
      [0, 0],
      [1800, 0],
      [0, 0],
      [0, 0],
    ],
    [
      [0, 1800],
      [0, 0],
      [2400, 2400],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  ]);
  expect((await contextForToken(token, date)).context.workouts.map((w) => w.id)).toEqual([
    workoutId,
  ]);
});

it('counts unchanged days in the owner week for a one-day proposal without expanding the agent read', async () => {
  const day = '2026-10-21';
  const date = { from: day, to: day };
  await saveRun(randomUUID(), '2026-10-19', 1200);
  await saveRun(workoutId, day, 1800);
  await saveRun(randomUUID(), '2026-10-23', 2400);
  const { token } = await pairAgent({ label: 'One day', workoutDates: date });
  const read = await contextForToken(token, date);
  expect(read.context.workouts.map((w) => w.id)).toEqual([workoutId]);
  const { id, digest } = await submitProposal(token, {
    contextDigest: read.contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Shorten Wednesday',
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { durationSeconds: 900 },
      },
    ],
  });
  const review = await reviewProposal({ id, digest, weekStartsOn: 1 });
  expect(review.contextChanges).toEqual([]);
  expect(review.plannedLoad?.weeks).toMatchObject([
    {
      weekStart: '2026-10-19',
      now: { sessions: 3, durationSeconds: { value: 5400 } },
      afterProposal: { sessions: 3, durationSeconds: { value: 4500 } },
    },
  ]);
  expect((await contextForToken(token, date)).context.workouts.map((w) => w.id)).toEqual([
    workoutId,
  ]);
});

// Keep the athlete's calendar independent of the database clock used for pairing.
const calendar = vi.hoisted(() => ({ today: '2026-10-19' }));
beforeEach(() => {
  calendar.today = '2026-10-19';
});
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => calendar.today,
}));
