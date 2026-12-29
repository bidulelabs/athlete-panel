import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { profileSchema, workoutSchema } from '@athlete-panel/contracts';
import * as sources from '../../instance/history-services';
import { loadWorkspace } from '../../instance/services';
import { connection, closeDatabase } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { weeklyReviewForToken } from '../../plugins/agent-bridge/weekly-review';
import {
  applyProposal,
  contextForToken,
  preflightProposal,
  rejectProposal,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { readHistory } from '../../plugins/agent-bridge/history';
import { mutate } from '../../plugins/training/service';

import { weeklySummary } from '../../plugins/training/summary';
import { syntheticDay, historyId } from '../fixtures/historical';
import { isolatedDatabaseUrl } from '../support/test-database';

const url = isolatedDatabaseUrl();
const history = { from: '2026-03-23', to: '2026-03-29' };
const planning = { from: '2031-03-31', to: '2031-04-06' };
const query = { week: history.from, planningWeek: planning.from };
const read = (token: string) => weeklyReviewForToken(token, query);
const connect = (workoutDates = { from: history.from, to: planning.to }) =>
  pairAgent({ label: 'Synthetic week', workoutDates });
const run = historyId(41),
  ride = historyId(42),
  other = historyId(43);
const schedule = (date: string) => ({ kind: 'independent', date });
const edit = (id: string, durationSeconds: number, expectedRevision = 1) => ({
  action: 'workout.update',
  id,
  expectedRevision,
  values: { durationSeconds },
});
const commands = [edit(run, 1800), edit(ride, 1200)];
const summary =
  'Keep Thursday easy and shorten Friday for the Saturday race. Check effort after the warm-up.';
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  const { activities, workouts } = syntheticDay('2026-03-24', 1);
  const a = { ...activities[0]!, durationSeconds: 3000 };
  const w = workoutSchema.parse({
    ...workouts[0],
    schedule: schedule(history.from),
    completion: {
      ...workouts[0]!.completion,
      status: 'partial',
      durationSeconds: 3000,
      reason: 'PRIVATE',
      feedback: { limiters: ['legs'], limiterNote: 'PRIVATE' },
    },
  });
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},1,${sql.json(a)})`;
  await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},1,${sql.json(w)})`;
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      ...[
        [run, '2031-04-03', 'Steady run', 'running', 3000],
        [ride, '2031-04-04', 'Ride', 'cycling', 2700],
        [other, '2031-04-01', 'Easy run', 'running', 600],
      ].map(([id, date, title, sport, durationSeconds]) => ({
        action: 'workout.create',
        values: {
          id,
          title,
          sport,
          schedule: schedule(String(date)),
          durationSeconds,
          notes: 'PRIVATE',
        },
      })),
      {
        action: 'event.create',
        values: { kind: 'race', date: '2031-04-05', title: 'Weekend 10K', notes: 'PRIVATE' },
      },
      {
        action: 'period.create',
        values: {
          name: 'Race week',
          role: 'taper',
          startDate: planning.from,
          endDate: planning.to,
          focus: 'Arrive fresh',
        },
      },
    ],
  });
});
async function noDraft() {
  const [counts] =
    await connection()`select (select count(*)::int from host.proposals) proposals,(select count(*)::int from agent_bridge.planning_reads) snapshots`;
  expect(counts).toEqual({ proposals: 0, snapshots: 0 });
}
it('reviews one linked effort once, with owner parity, moved dates, scoped feedback and no saved read', async () => {
  const { token } = await connect();
  const discover = await readHistory(token, 'discover');
  const review = await read(token);
  const owner = weeklySummary(await loadWorkspace(), history.from);
  expect(review.basis).toMatchObject({
    from: history.from,
    to: history.to,
    partial: false,
    planned: { sessions: 1, durationSeconds: { value: 3600 } },
    actual: { sessions: 1, durationSeconds: { value: 3000 } },
    partialSessions: 1,
  });
  expect(review.basis.actual.durationSeconds).toEqual(owner.actual.durationSeconds);
  expect(review.basis.planned?.durationSeconds).toEqual(owner.planned.durationSeconds);
  expect(review.sports[0]).toMatchObject({
    sport: 'running',
    actual: { durationSeconds: { value: 3000 } },
    planned: { durationSeconds: { value: 3600 } },
  });
  expect(review.plannedSessions![0]).toMatchObject({
    date: history.from,
    performedDate: '2026-03-24',
    status: 'partial',
  });
  expect(review.recordedSessions).toMatchObject([
    {
      source: 'activity',
      workoutId: review.plannedSessions![0].id,
      scheduledDate: history.from,
      date: '2026-03-24',
    },
  ]);
  expect(review.basis.daysWithoutRecords).toHaveLength(5);
  expect(review.limitations).toMatchObject({ eligible: 1, missing: 0, factors: { legs: 1 } });
  expect(review.planning?.events).toMatchObject([{ title: 'Weekend 10K' }]);
  expect(review.planning?.phases).toMatchObject([{ focus: 'Arrive fresh' }]);
  expect(JSON.stringify(review)).not.toContain('PRIVATE');
  expect(
    (
      await readHistory(token, 'summary', { reviewToken: discover.reviewToken, period: 'week' })
    ).summaries?.find((r) => r.category === 'actual')?.durationSeconds,
  ).toEqual(owner.actual.durationSeconds);
  expect(await read(token)).toEqual(review);
  await noDraft();
});
it('clips a partial review and denies planning outside the selected dates or role', async () => {
  const a = await connect({ from: '2026-03-24', to: '2026-03-26' });
  const activities = await weeklyReviewForToken(a.token, { week: '2026-03-25' });
  expect(activities.basis).toMatchObject({
    partial: true,
    training: true,
    actual: { sessions: 1 },
  });
  expect(activities.basis.chartsPath).toBe('/charts');
  expect(activities).not.toHaveProperty('planning');
  expect(activities).not.toHaveProperty('weeklyEvidence');
  expect(JSON.stringify(activities)).not.toContain('Steady run');
  await expect(read(a.token)).rejects.toMatchObject({ code: 'out_of_scope' });
  const clipped = await connect({ from: history.from, to: history.from });
  const limited = await weeklyReviewForToken(clipped.token, { week: history.from });
  expect(limited.plannedSessions).toMatchObject([{ status: 'unknown', performedDate: null }]);
  expect(limited.recordedSessions).toEqual([]);
  const t = await connect();
  const denied = await pairAgent({ role: 'Analyse' });
  await expect(read(denied.token)).rejects.toMatchObject({ status: 403 });
  await expect(weeklyReviewForToken(t.token, { week: '2026-03-01' })).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    weeklyReviewForToken(t.token, { ...query, planningWeek: '2031-04-20' }),
  ).rejects.toMatchObject({ status: 403 });
  await revokeGrant({ id: t.grant.id });
  await expect(read(t.token)).rejects.toMatchObject({ status: 401 });
  await noDraft();
});
it.each([
  ['sunday', '2026-03-22', '2026-03-28'],
  ['monday', '2026-03-23', '2026-03-29'],
])('uses profile-local %s weeks across DST', async (preference, from, to) => {
  const sql = connection();
  const profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    timezone: 'Europe/Paris',
    weekStartsOnPreference: preference,
  });
  await sql`insert into athlete.records(kind,id,revision,data) values('profile','owner',1,${sql.json(profile)})`;
  const { token } = await connect({ from: '2026-03-01', to: '2026-04-10' });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-29T22:30:00Z'));
  const last = await weeklyReviewForToken(token, { week: 'last' });
  expect(last.basis).toMatchObject({ from, to, partial: false, inProgress: false });
  const current = await weeklyReviewForToken(token, { week: 'current' });
  expect(current.basis).toMatchObject({ to: '2026-03-30', partial: true, inProgress: true });
});
it('uses the authorized weekly range for totals even if the planning read only covers Thursday', async () => {
  const { token } = await connect();
  const { weeklyEvidence } = await read(token);
  const { contextDigest } = await contextForToken(token, { from: '2031-04-03', to: '2031-04-03' });
  const preview = await preflightProposal(token, {
    weeklyEvidence,
    commands: [edit(run, 1800)],
    contextDigest,
    summary,
    idempotencyKey: randomUUID(),
  });
  expect(preview.weekly).toMatchObject({
    now: { durationSeconds: { value: 6300 } },
    afterProposal: { durationSeconds: { value: 5100 } },
  });
});
async function prepare() {
  const { token, grant } = await connect();
  const { weeklyEvidence } = await read(token);
  const { contextDigest } = await contextForToken(token, { from: planning.from, to: planning.to });
  const body = { weeklyEvidence, commands, contextDigest, summary, idempotencyKey: randomUUID() };
  return { token, grant, body };
}
async function submitted() {
  const { token, grant, body } = await prepare();
  const { id, digest } = await submitProposal(token, body);
  const input = { id, digest };
  const review = await reviewProposal({ ...input, weekStartsOn: 1 });
  expect(review.applicability).toBe('ready');
  return {
    token,
    grant,
    body,
    input,
    apply: {
      ...input,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    },
  };
}
it('checks only the two requested changes and scoped load, then reuses one review and rejects without applying', async () => {
  const { token, body } = await prepare();
  const checked = await preflightProposal(token, body);
  expect(checked).toMatchObject({
    status: 'checked',
    weekly: {
      now: { durationSeconds: { value: 6300 } },
      afterProposal: { durationSeconds: { value: 3600 } },
    },
  });
  expect(
    checked.weekly?.changes
      .map((c) => [c.id, c.before.durationSeconds, c.after.durationSeconds])
      .sort(),
  ).toEqual([
    [run, 3000, 1800],
    [ride, 2700, 1200],
  ]);
  expect(checked.weekly?.sports).toMatchObject([
    {
      sport: 'cycling',
      now: { durationSeconds: { value: 2700 } },
      afterProposal: { durationSeconds: { value: 1200 } },
    },
    {
      sport: 'running',
      now: { durationSeconds: { value: 3600 } },
      afterProposal: { durationSeconds: { value: 2400 } },
    },
  ]);
  expect(JSON.stringify(checked)).not.toContain('PRIVATE');
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  const draft = await submitProposal(token, body);
  const input = { id: draft.id, digest: draft.digest };
  expect(await submitProposal(token, body)).toEqual(draft);
  expect((await read(token)).planning?.overlaps.map((o) => o.proposalId)).toEqual([
    draft.id,
    draft.id,
  ]);
  const foreign = await connect();
  expect((await read(foreign.token)).planning?.overlaps).toEqual([]);
  await expect(
    submitProposal(token, { ...body, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: 'pending_weekly_edit' });
  const review = await reviewProposal({ ...input, weekStartsOn: 0 });
  expect(review.plannedLoad?.weekStartsOn).toBe(1);
  expect(review).toMatchObject({
    weeklyBasis: { actual: { durationSeconds: { value: 3000 } } },
    plannedLoad: {
      weeks: [
        {
          now: { durationSeconds: { value: 6300 } },
          afterProposal: { durationSeconds: { value: 3600 } },
        },
      ],
    },
  });
  await expect(applyProposal({ ...input, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  await rejectProposal({ id: draft.id });
  await expect(applyProposal({ ...input, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'proposal_unavailable',
  });
  expect((await loadWorkspace()).workouts.find((w) => w.id === run)?.durationSeconds).toBe(3000);
});
it.each(['calendar', 'recording', 'revoke', 'expiry'])(
  'rechecks %s at owner review and apply',
  async (reason) => {
    const { grant, input, apply } = await submitted();
    if (reason === 'calendar')
      await mutate({ idempotencyKey: randomUUID(), commands: [edit(other, 900)] });
    if (reason === 'recording')
      await connection()`update activity_records.records set revision=revision+1,data=jsonb_set(data,'{durationSeconds}','2950') where kind='activity'`;
    if (reason === 'revoke') await revokeGrant({ id: grant.id });
    if (reason === 'expiry')
      await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
    const review = await reviewProposal(input);
    const code = ['calendar', 'recording'].includes(reason)
      ? 'stale_weekly_evidence'
      : 'invalid_grant';
    expect(review.conflicts[0]?.code).toBe(code);
    expect(review.weeklyBasis).toBeUndefined();
    await expect(applyProposal(apply)).rejects.toMatchObject({ code });
    expect((await loadWorkspace()).workouts.find((w) => w.id === run)?.durationSeconds).toBe(3000);
  },
);
it.each([false, true])(
  'applies once with atomic conflict-safe undo (later edit %s)',
  async (changed) => {
    const { token, body, input, apply } = await submitted();
    const saved = await applyProposal(apply);
    expect(await applyProposal(apply)).toEqual(saved);
    expect((await submitProposal(token, body)).id).toBe(input.id);
    await expect(applyProposal({ ...apply, idempotencyKey: randomUUID() })).rejects.toMatchObject({
      status: 409,
    });
    if (changed) await mutate({ idempotencyKey: randomUUID(), commands: [edit(run, 2400, 2)] });
    const undo = undoChange({ id: saved.id, idempotencyKey: randomUUID() });
    if (changed) await expect(undo).rejects.toMatchObject({ code: 'undo_conflict' });
    else await undo;
    const state = await loadWorkspace();
    expect(state.workouts.find((w) => w.id === run)?.durationSeconds).toBe(changed ? 2400 : 3000);
    expect(state.workouts.find((w) => w.id === ride)?.durationSeconds).toBe(changed ? 1200 : 2700);
  },
);

it('previews only permitted dates and refuses mixed commands, completed sessions and other grant evidence', async () => {
  const { token, body } = await prepare();
  const last = '2031-04-03';
  const narrow = await connect({ from: history.from, to: last });
  const { weeklyEvidence } = await read(narrow.token);
  const { contextDigest } = await contextForToken(narrow.token, { from: planning.from, to: last });
  const request = { ...body, contextDigest, weeklyEvidence };
  await expect(preflightProposal(narrow.token, request)).rejects.toMatchObject({ status: 403 });
  const preview = await preflightProposal(narrow.token, { ...request, commands: [commands[0]] });
  expect(preview.weekly).toMatchObject({
    partial: true,
    from: planning.from,
    to: last,
    now: { durationSeconds: { value: 3600 } },
    afterProposal: { durationSeconds: { value: 2400 } },
  });
  expect(JSON.stringify(preview)).not.toContain(ride);
  await expect(preflightProposal(token, { ...body, weeklyEvidence })).rejects.toMatchObject({
    code: 'stale_weekly_evidence',
  });
  await expect(
    preflightProposal(token, {
      ...body,
      commands: [...commands, { action: 'workout.delete', id: other, expectedRevision: 1 }],
    }),
  ).rejects.toMatchObject({ code: 'invalid_weekly_target' });
  await expect(
    preflightProposal(token, { ...body, commands: [commands[0], commands[0]] }),
  ).rejects.toMatchObject({ code: 'invalid_weekly_target' });
  await expect(
    preflightProposal(token, {
      ...body,
      commands: [edit(syntheticDay('2026-03-24', 1).workouts[0]!.id, 500)],
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    preflightProposal(token, {
      ...body,
      commands: [{ ...commands[0], values: { schedule: schedule('2031-04-07') } }],
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('requires a new review after a correction before submission and accepts only explicit replacements', async () => {
  const { token, body } = await prepare();
  const first = await submitProposal(token, body);
  const revision = await submitProposal(token, {
    ...body,
    replaces: [first.id],
    idempotencyKey: randomUUID(),
    commands: [edit(run, 1500)],
  });
  const review = await reviewProposal({ id: revision.id, digest: revision.digest });
  expect(review.applicability).toBe('ready');
  await mutate({ idempotencyKey: randomUUID(), commands: [edit(other, 720)] });
  await expect(
    preflightProposal(token, { ...body, commands: [edit(other, 800, 2)] }),
  ).rejects.toMatchObject({ code: 'stale_weekly_evidence' });
});

it('accepts a third revision through its verified parent and supersedes both prior drafts on apply', async () => {
  const { token, body } = await prepare();
  const first = await submitProposal(token, body);
  const second = await submitProposal(token, {
    ...body,
    replaces: [first.id],
    idempotencyKey: randomUUID(),
    commands: [edit(run, 1500)],
  });
  const third = {
    ...body,
    replaces: [second.id],
    idempotencyKey: randomUUID(),
    commands: [edit(run, 1200)],
  };
  await expect(preflightProposal(token, { ...third, replaces: [first.id] })).rejects.toMatchObject({
    code: 'pending_weekly_edit',
  });
  await expect(preflightProposal(token, third)).resolves.toMatchObject({ status: 'checked' });
  const { id, digest } = await submitProposal(token, third);
  const review = await reviewProposal({ id, digest });
  await applyProposal({
    id,
    digest,
    reviewedContextDigest: review.currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  const rows =
    await connection()`select id from host.proposals where status='superseded' and superseded_by=${id}`;
  expect(rows.map((row) => row.id).sort()).toEqual([first.id, second.id].sort());
  expect((await loadWorkspace()).workouts.find((w) => w.id === run)?.durationSeconds).toBe(1200);
});

it('checks historical access before scanning and again before returning scoped links', async () => {
  const original = sources.historicalRecords;
  const rows = vi.spyOn(sources, 'historicalRecords');
  const denied = await connect({ from: planning.from, to: planning.to });
  await expect(read(denied.token)).rejects.toMatchObject({ status: 403 });
  expect(rows).not.toHaveBeenCalled();
  const { grant, token } = await connect();
  rows.mockImplementationOnce(async (tx, q, h) => {
    const records = await original(tx, q, h);
    await revokeGrant({ id: grant.id });
    return records;
  });
  await expect(read(token)).rejects.toMatchObject({ code: 'invalid_grant' });
  expect(rows.mock.calls.map(([, q]) => q.category)).toEqual(['workouts', 'activities']);
  await noDraft();
});
