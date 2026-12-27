import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from 'vitest';
import { type CommandInput, workoutSchema } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { seedProviders } from '../support/providers';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate } from '../../plugins/training/service';
import { todayInTimeZone, addDays } from '../../plugins/training/dates';
import { changeWorkoutDates } from '../../plugins/agent-bridge/connections';
import { readHistory } from '../../plugins/agent-bridge/history';
import {
  applyProposal,
  contextForToken,
  createGrant,
  submitProposal,
  reviewProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { syntheticDay } from '../fixtures/historical';

const database = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = database;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,garmin.coverage`;
  await connection()`delete from host.settings where key='maintenance'`;
});
afterEach(() => vi.useRealTimers());
afterAll(closeDatabase);
const today = todayInTimeZone();
const last = addDays(today, -4),
  next = addDays(today, 2);
const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const open = { from: null, to: null };
const dates = [last, today, next];
const ids = dates.map(() => randomUUID());
const access = (
  workoutDates: { from: string | null; to: string | null } = open,
  day = today,
  raceIds?: string[],
) =>
  createGrant({
    label: 'Private coaching',
    version: 2,
    planning: { from: day, to: null, workoutDates, allowWorkoutLogs: true, raceIds },
    history: {
      from: null,
      to: day,
      categories: ['training', 'activities'],
      includeNotes: false,
      weekStartsOn: 1,
    },
  });
async function seed() {
  await owner(
    dates.map((date, i) => ({
      action: 'workout.create',
      values: {
        id: ids[i],
        title: 'Run ' + date,
        sport: 'running',
        schedule: { kind: 'independent', date },
        notes: 'PRIVATE',
      },
    })),
  );
}
const changes = () => [
  {
    action: 'workout.complete',
    id: ids[0],
    expectedRevision: 1,
    values: { performedDate: last, status: 'completed', durationSeconds: 2400 },
  },
  { action: 'workout.update', id: ids[1], expectedRevision: 1, values: { title: 'Easy run' } },
  {
    action: 'workout.update',
    id: ids[2],
    expectedRevision: 1,
    values: { schedule: { kind: 'independent', date: addDays(next, 1) } },
  },
];
async function draft(token: string, contextDigest: string, commands = changes()) {
  const proposal = await submitProposal(token, {
    summary: 'Log the run and adjust recovery',
    commands,
    contextDigest,
    idempotencyKey: randomUUID(),
  });
  return { id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() };
}
it('reviews past, present and future once with a selected race, replays and undoes the batch', async () => {
  await seed();
  const id = randomUUID();
  await owner([
    {
      action: 'event.create',
      values: { id, kind: 'race', title: 'Autumn 10K', date: addDays(today, 40) },
    },
  ]);
  const { token } = await access(open, today, [id]);
  const read = await contextForToken(token, { from: last, to: addDays(next, 1) });
  expect(read.context.workouts).toHaveLength(3);
  expect(JSON.stringify(read)).not.toContain('PRIVATE');
  expect(read.scope.raceIds).toEqual([id]);
  const receipt = await draft(token, read.contextDigest);
  expect(await reviewProposal({ id: receipt.id, digest: receipt.digest })).toMatchObject({
    applicability: 'ready',
  });
  const result = await applyProposal(receipt);
  expect(result.changes).toHaveLength(3);
  expect((await applyProposal(receipt)).id).toBe(result.id);
  await undoChange({ id: result.id, idempotencyKey: randomUUID() });
  expect(
    (await contextForToken(token)).context.workouts.every(
      (w) => w.completion === null && w.title.startsWith('Run '),
    ),
  ).toBe(true);
});
it.each(['expired', 'revoked', 'stale'])('prevents partial changes when %s', async (kind) => {
  await seed();
  const { token, grant } = await access();
  const receipt = await draft(token, (await contextForToken(token)).contextDigest);
  const sql = connection();
  if (kind === 'revoked') await sql`update host.grants set revoked=true where id=${grant.id}`;
  if (kind === 'expired')
    await sql`update host.grants set expires_at=now()-interval '1 minute' where id=${grant.id}`;
  if (kind === 'stale')
    await owner([
      {
        action: 'workout.update',
        id: ids[2]!,
        expectedRevision: 1,
        values: { title: 'Owner revision' },
      },
    ]);
  await expect(applyProposal(receipt)).rejects.toMatchObject({
    status: kind === 'stale' ? 409 : 403,
  });
  expect(
    (await sql`select revision from training.records where id in (${ids[0]!},${ids[1]!})`).map(
      (r) => r.revision,
    ),
  ).toEqual([1, 1]);
});
it('limits both reads and edits to approved dates and the exact planning snapshot', async () => {
  await seed();
  const { token } = await access({ from: today, to: next });
  const read = await contextForToken(token);
  expect(read.workoutWindow).toEqual({ from: today, to: next });
  expect(read.context.workouts).toHaveLength(2);
  await expect(contextForToken(token, { from: last, to: next })).rejects.toMatchObject({
    code: 'out_of_scope',
  });
  await expect(
    readHistory(token, 'records', { category: 'workouts', from: last, to: today }),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  for (const command of [changes()[0]!, changes()[2]!])
    await expect(draft(token, read.contextDigest, [command])).rejects.toMatchObject({
      code: 'out_of_scope',
    });
  const all = await access();
  const one = await contextForToken(all.token, { from: today, to: today });
  await expect(draft(all.token, one.contextDigest, [changes()[0]!])).rejects.toMatchObject({
    code: 'out_of_scope',
  });
});
it('advances at local midnight and keeps the same day through the Paris autumn clock change', async () => {
  await owner([
    {
      action: 'profile.set',
      expectedRevision: null,
      values: { displayName: 'Athlete', timezone: 'Europe/Paris' },
    },
  ]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-10-26T21:59:59Z'));
  const { token } = await access(open, '2030-10-26');
  const old = await readHistory(token, 'discover');
  expect(old.query.to).toBe('2030-10-26');
  vi.setSystemTime(new Date('2030-10-26T22:00:00Z'));
  await expect(
    readHistory(token, 'discover', { reviewToken: old.reviewToken }),
  ).rejects.toMatchObject({ code: 'history_changed' });
  const sql = connection();
  const record = syntheticDay('2030-10-27', 0).activities[0]!;
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${record.id},1,${sql.json(record)})`;
  for (const instant of ['2030-10-27T00:30:00Z', '2030-10-27T01:30:00Z', '2030-10-27T22:59:59Z']) {
    vi.setSystemTime(new Date(instant));
    const page = await readHistory(token, 'records', { category: 'activities' });
    expect(page.query.to).toBe('2030-10-27');
    expect(page.records?.[0]?.id).toBe(record.id);
  }
  vi.setSystemTime(new Date('2030-10-27T23:00:00Z'));
  expect((await readHistory(token, 'discover')).query.to).toBe('2030-10-28');
});
it('uses stable same-day history pages and keeps a large archive out of a small planning read', async () => {
  await seed();
  const sql = connection();
  const date = addDays(today, -1000);
  const record = workoutSchema.parse({
    id: randomUUID(),
    revision: 1,
    title: 'Archive',
    sport: 'running',
    schedule: { kind: 'independent', date },
  });
  await sql`insert into training.records(kind,id,revision,data) select 'workout',id,1,${sql.json(record)}::jsonb||jsonb_build_object('id',id) from (select gen_random_uuid()::text as id from generate_series(1,1600)) as archive`;
  const { token } = await access();
  const read = await contextForToken(token);
  expect(read.context.workouts).toHaveLength(3);
  const [row] =
    await sql`select jsonb_array_length(snapshot->'workouts') as count from agent_bridge.planning_reads where digest=${read.contextDigest}`;
  expect(row?.count).toBe(3);
  const first = await readHistory(token, 'records', {
    category: 'workouts',
    from: date,
    to: date,
    limit: 10,
  });
  const query = { ...first.query, reviewToken: first.reviewToken, cursor: first.nextCursor! };
  const second = await readHistory(token, 'records', query);
  expect(new Set([...first.records!, ...second.records!].map((r) => r.id)).size).toBe(20);
  expect((await readHistory(token, 'records', query)).records).toEqual(second.records);
  await expect(contextForToken(token, { from: date, to: date })).rejects.toMatchObject({
    code: 'context_too_large',
  });
});

it('requires both note permissions for a historical read, omits private activity and health evidence and denies a split-date source', async () => {
  await seed();
  await owner([
    {
      action: 'workout.complete',
      id: ids[1]!,
      expectedRevision: 1,
      values: { performedDate: last, status: 'completed', notes: 'PRIVATE' },
    },
  ]);
  const { token } = await createGrant({
    version: 2,
    label: 'Private',
    planning: {
      from: today,
      to: null,
      includeNotes: true,
      workoutDates: open,
      allowWorkoutLogs: true,
    },
    history: {
      from: null,
      to: today,
      categories: ['training'],
      includeNotes: false,
      weekStartsOn: 1,
    },
  });
  const sql = connection();
  const data = syntheticDay(last, 0);
  for (const [kind, record] of [
    ['activity', data.activities[0]!],
    ['health', data.health[0]!],
  ] as const)
    await sql`insert into activity_records.records(kind,id,revision,data) values(${kind},${record.id},1,${sql.json(record)})`;
  const read = await contextForToken(token);
  expect(read.context).toMatchObject({ health: [], healthWeeks: [], activities: [] });
  expect(JSON.stringify(read)).not.toContain('PRIVATE');
  expect((await contextForToken(token, { from: today, to: today })).context.workouts).toHaveLength(
    0,
  );
  await expect(readHistory(token, 'records', { category: 'activities' })).rejects.toMatchObject({
    status: 403,
  });
});
it('keeps the original approval day and independent proposal deadline for saved scopes', async () => {
  await seed();
  const { grant, token } = await createGrant({
    version: 2,
    label: 'Previous approval',
    planning: { from: today, to: null },
    history: { from: null, to: last, categories: ['training'], weekStartsOn: 1 },
  });
  const original = await contextForToken(token);
  expect(original.context.workouts).toHaveLength(2);
  expect((await readHistory(token, 'discover')).query.to).toBe(last);
  await expect(contextForToken(token, { from: last, to: today })).rejects.toMatchObject({
    code: 'invalid_window',
  });
  await expect(draft(token, original.contextDigest, [changes()[0]!])).rejects.toMatchObject({
    status: 403,
  });
  const proposal = await draft(token, original.contextDigest, [changes()[1]!]);
  await connection()`update host.grants set expires_at=now()-interval '1 minute' where id=${grant.id}`;
  expect((await applyProposal(proposal)).changes).toHaveLength(1);
});

it('only lets an owner revise current private workout dates and blocks a draft made with different access', async () => {
  await seed();
  const { grant, token } = await access();
  const read = await contextForToken(token);
  const proposal = await draft(token, read.contextDigest);
  const id = grant.id;
  const limited = { from: today, to: next };
  const edit = { id, previous: open, dates: limited };
  await changeWorkoutDates(edit);
  await changeWorkoutDates(edit);
  await expect(
    changeWorkoutDates({ ...edit, dates: { from: today, to: today } }),
  ).rejects.toMatchObject({ code: 'stale_grant' });
  const current = await contextForToken(token);
  expect(current.scope).toEqual({ ...read.scope, workoutDates: limited });
  expect(current.expiresAt).toEqual(read.expiresAt);
  expect(current.context.workouts).toHaveLength(2);
  await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'out_of_scope' });
  await expect(draft(token, read.contextDigest)).rejects.toMatchObject({ status: 403 });
  await changeWorkoutDates({ id, previous: limited, dates: open });
  expect((await contextForToken(token)).context.workouts).toHaveLength(3);
  await connection()`update host.grants set revoked=true where id=${id}`;
  await expect(changeWorkoutDates(edit)).rejects.toMatchObject({ code: 'invalid_grant' });
  const legacy = await createGrant({
    version: 2,
    label: 'Existing approval',
    planning: { from: today, to: null },
    history: null,
  });
  await expect(changeWorkoutDates({ ...edit, id: legacy.grant.id })).rejects.toMatchObject({
    code: 'forbidden',
  });
});
