import { matchesReview } from '../../plugins/agent-bridge/workout-match-review';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import {
  operationContracts,
  type WorkoutMatchChoice,
  type WorkoutMatchRequest,
  type Workout,
} from '@athlete-panel/contracts';
import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';
import { atomicWorkoutLinks } from '../fixtures/atomic-workout-links';
import { readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate } from '../../plugins/training/service';
import { todayInTimeZone } from '../../plugins/training/dates';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  proposalDetails,
  rejectProposal,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { garminMatchFixture, matchWeek, running } from '../fixtures/garmin-matches';

const database = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = database;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
afterAll(closeDatabase);
const window = { from: matchWeek, to: '2026-10-11' };
const today = todayInTimeZone();
const { easy, steady, jog, river, canal, park, town, state } = garminMatchFixture();
const target = (w: Workout): WorkoutMatchRequest => ({
  workoutId: w.id,
  expectedRevision: w.revision,
  expectedActivityRevision: null,
});
const choose = (w: Workout, r: typeof river): WorkoutMatchChoice => ({
  kind: 'link',
  workoutId: w.id,
  expectedRevision: w.revision,
  activityId: r.id,
  activityRevision: r.revision,
  finalSport: running,
});
const both = [choose(easy, canal), choose(steady, river)];
const access = {
  label: 'Shared runs',
  version: 2,
  planning: {
    from: today,
    to: null,
    workoutDates: { from: null, to: null },
    allowWorkoutActivityLinks: true,
  },
  history: {
    from: null,
    to: today,
    categories: ['training', 'activities'],
    includeNotes: false,
    weekStartsOn: 1,
  },
};
beforeEach(async () => {
  const sql = connection();
  await sql`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  await sql`delete from host.settings where key='maintenance'`;
  for (const w of state.workouts) {
    const data = { ...w, sportSubgroup: null };
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},${w.revision},${sql.json(data)})`;
  }
  for (const r of state.activities)
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${r.id},${r.revision},${sql.json(r)})`;
});
async function request(grant = access) {
  const {
    token,
    grant: { id },
  } = await createGrant(grant);
  const read = await contextForToken(token, window);
  const body = {
    commands: [],
    workoutMatches: [easy, steady, jog].map(target),
    contextDigest: read.contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Match the runs from last week',
  };
  return { token, body, grantId: id };
}
async function draft() {
  const { token, body, grantId } = await request();
  const { id, digest } = await submitProposal(token, body);
  const review = (workoutChoices: WorkoutMatchChoice[] = []) =>
    reviewProposal({ id, digest, workoutChoices });
  const ready = async (workoutChoices = both) => {
    const preview = await review(workoutChoices);
    expect(preview.conflicts).toEqual([]);
    expect(preview.workoutMatches?.ready).toBe(true);
    return {
      id,
      digest,
      workoutChoices,
      reviewedContextDigest: preview.currentContextDigest,
      workoutReviewProof: preview.workoutMatches!.proof,
      idempotencyKey: randomUUID(),
    };
  };
  return { review, ready, id, digest, grantId };
}
async function saved() {
  const sql = connection();
  return (
    await sql<
      { data: Workout }[]
    >`select data from training.records where kind='workout' order by id`
  ).map((r) => r.data);
}
it('projects only shared evidence, and reissues the preview for each selection without writing', async () => {
  const before = await saved();
  const { token, body } = await request();
  const checked = await preflightProposal(token, body);
  expect(checked.workoutMatches?.rows.map((r) => r.candidates.length)).toEqual([1, 2, 1]);
  expect(JSON.stringify(checked)).not.toMatch(
    /Shortened for a meeting|externalId|synthetic-run|Stayed on|HeartRate|feedback/,
  );
  const { review, ready, id, digest } = await draft();
  const first = await review();
  expect(first.workoutMatches).toMatchObject({ ready: false, actions: [] });
  expect(first.workoutMatches?.proof).toBeUndefined();
  expect((await review()).currentContextDigest).not.toEqual(first.currentContextDigest);
  expect(first.workoutMatches!.rows[2]).toMatchObject({
    status: 'excluded',
    candidates: [{ exclusion: 'linked', elevationMeters: null }],
  });
  expect(first.workoutMatches!.rows[1].candidates[1].elevationMeters).toBe(0);
  expect((await review([both[0]])).workoutMatches!.ready).toBe(false);
  const selection = await ready();
  const again = await ready();
  expect(selection.reviewedContextDigest).not.toEqual(again.reviewedContextDigest);
  const skip: WorkoutMatchChoice = {
    kind: 'skip',
    workoutId: easy.id,
    expectedRevision: easy.revision,
  };
  const skipped = await review([skip, both[1]]);
  expect(skipped.workoutMatches!.weeks[0]).toMatchObject({
    planned: { value: 9900 },
    before: { value: 14640 },
    after: { value: 12240 },
  });
  expect(skipped.workoutMatches!.actions).toEqual([
    expect.objectContaining({
      activityId: river.id,
      activityRevision: river.revision,
      expectedActivityRevision: null,
    }),
  ]);
  await expect(
    applyProposal({ ...selection, workoutChoices: [both[0], choose(steady, town)] }),
  ).rejects.toMatchObject({ code: 'stale_match' });
  await expect(applyProposal({ ...selection, workoutReviewProof: undefined })).rejects.toThrow();
  await expect(applyProposal({ id, digest, idempotencyKey: randomUUID() })).rejects.toThrow();
  await expect(applyProposal({ ...selection, workoutChoices: [skip, both[1]] })).rejects.toThrow();
  await rejectProposal({ id, idempotencyKey: randomUUID() });
  expect(await saved()).toEqual(before);
  expect(await connection()`select id from host.changes`).toHaveLength(0);
});
it('applies two approved links exactly once and restores the partial result with audit Undo', async () => {
  const before = await saved();
  const sql = connection();
  const recordings = await sql`select data from activity_records.records order by id`;
  const { ready, id } = await draft();
  const submission = await ready();
  const result = await applyProposal(submission);
  expect((await applyProposal(submission)).id).toBe(result.id);
  expect(result.changes).toHaveLength(2);
  expect(await sql`select id from host.changes`).toHaveLength(1);
  expect((await proposalDetails({ id })).changes).toHaveLength(2);
  expect((await saved())[1].completion).toMatchObject({
    activityId: river.id,
    status: 'partial',
    durationSeconds: 2520,
    reason: steady.completion!.reason,
    rpe: 4,
    notes: steady.completion!.notes,
    feedback: steady.completion!.feedback,
  });
  await undoChange({ id: result.id, idempotencyKey: randomUUID() });
  expect((await saved()).map((w) => w.completion)).toEqual(before.map((w) => w.completion));
  expect(await sql`select data from activity_records.records order by id`).toEqual(recordings);
});
it.each(['revoked', 'expired', 'narrowed', 'occupied', 'activity', 'workout', 'identity'] as const)(
  'rejects a %s change without saving the other link',
  async (kind) => {
    const { ready, grantId } = await draft();
    const submission = await ready();
    const sql = connection();
    if (kind === 'revoked') await sql`update host.grants set revoked=true where id=${grantId}`;
    if (kind === 'expired') await sql`update host.grants set expires_at=now() where id=${grantId}`;
    if (kind === 'narrowed')
      await sql`update host.grants set scope=jsonb_set(scope,'{history,categories}','["training"]') where id=${grantId}`;
    if (kind === 'activity')
      await sql`update activity_records.records set revision=3,data=jsonb_set(data,'{revision}','3') where id=${river.id}`;
    if (kind === 'identity')
      await sql`update activity_records.records set data=jsonb_set(data,'{externalId}','"different"') where id=${river.id}`;
    if (kind === 'workout')
      await sql`update training.records set revision=4,data=jsonb_set(data,'{revision}','4') where id=${steady.id}`;
    if (kind === 'occupied')
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.link',
            id: jog.id,
            expectedRevision: jog.revision,
            activityId: river.id,
          },
        ],
      });
    const prior = await saved();
    await expect(applyProposal(submission)).rejects.toThrow();
    expect(await saved()).toEqual(prior);
    expect((await proposalDetails({ id: submission.id })).status).toBe('pending');
  },
);

it('refuses old grants, activity opt-outs, unrelated dates, duplicate targets and agent-selected writes', async () => {
  for (const allowWorkoutActivityLinks of [false, undefined]) {
    const { token } = await createGrant({
      ...access,
      planning: { ...access.planning, allowWorkoutActivityLinks },
    });
    const { contextDigest } = await contextForToken(token, window);
    await expect(
      submitProposal(token, {
        summary: 'Match',
        idempotencyKey: randomUUID(),
        contextDigest,
        commands: [],
        workoutMatches: [target(easy)],
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  }
  await expect(
    createGrant({ ...access, history: { ...access.history, categories: ['training'] } }),
  ).rejects.toMatchObject({ code: 'invalid_scope' });
  const { token, body } = await request();
  const narrow = await contextForToken(token, { from: matchWeek, to: matchWeek });
  await expect(
    preflightProposal(token, { ...body, contextDigest: narrow.contextDigest }),
  ).rejects.toThrow();
  for (const input of [
    { ...body, workoutMatches: [target(easy), target(easy)] },
    { ...body, workoutMatches: [{ ...target(easy), expectedActivityRevision: 2 }] },
    { ...body, workoutMatches: [{ ...target(easy), finalSport: running }] },
    { ...body, workoutMatches: [{ ...target(easy), activityId: canal.id }] },
    {
      ...body,
      commands: [
        { action: 'workout.link', id: easy.id, expectedRevision: 3, activityId: canal.id },
      ],
    },
    {
      ...body,
      commands: [
        { action: 'workout.update', id: easy.id, expectedRevision: 3, values: { title: 'Edit' } },
      ],
    },
  ])
    await expect(submitProposal(token, input)).rejects.toThrow();
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('does not disclose the owner of a claim outside the planning window', async () => {
  const sql = connection();
  await sql`update training.records set data=jsonb_set(jsonb_set(data,'{schedule,date}','"2026-09-10"'),'{completion,performedDate}','"2026-09-10"') where id=${state.workouts[3].id}`;
  const { token, body } = await request();
  const read = await preflightProposal(token, body);
  expect(JSON.stringify(read)).not.toContain('Saturday 5K');
  expect(read.workoutMatches?.rows[2].candidates[0]).toMatchObject({
    id: park.id,
    exclusion: 'linked',
  });
});

it('binds skips, rejects a second claim and keeps an unlogged workout pending until Apply', async () => {
  const sql = connection();
  await sql`update training.records set data=jsonb_set(jsonb_set(data,'{schedule,date}','"2026-10-08"'),'{order}','2') where id=${jog.id}`;
  await sql`update training.records set data=jsonb_set(data,'{order}','1') where id=${state.workouts[3].id}`;
  const { review, ready } = await draft();
  const duplicate = await review([...both, choose(jog, river)]);
  expect(duplicate.applicability).toBe('conflict');
  expect(duplicate.workoutMatches).toBeUndefined();
  const submission = await ready([...both, choose(jog, town)]);
  expect((await saved())[2].completion).toBeNull();
  const { id } = await applyProposal(submission);
  expect((await saved())[2].completion).toMatchObject({ status: 'completed', activityId: town.id });
  await undoChange({ id, idempotencyKey: randomUUID() });
  expect((await saved())[2].completion).toBeNull();
});

it('respects skips, fails closed on a later edit and never falls back to unlink', async () => {
  const { ready } = await draft();
  const skip: WorkoutMatchChoice = {
    kind: 'skip',
    workoutId: easy.id,
    expectedRevision: easy.revision,
  };
  const { id } = await applyProposal(await ready([skip, both[1]]));
  expect((await saved())[0].completion).toEqual(easy.completion);
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.update',
        id: steady.id,
        expectedRevision: 4,
        values: { title: 'Later owner edit' },
      },
    ],
  });
  await expect(undoChange({ id, idempotencyKey: randomUUID() })).rejects.toThrow();
  expect((await saved())[1]).toMatchObject({
    title: 'Later owner edit',
    completion: { activityId: river.id },
  });
});

it('refuses browser-supplied sport changes and leaves an incompatible partial workout alone on skip', async () => {
  const sql = connection();
  await sql`update training.records set data=${sql.json(steady)} where id=${steady.id}`;
  const { review, ready } = await draft();
  const proposed = await review();
  expect(proposed.workoutMatches?.rows[1].candidates.map((c) => c.exclusion)).toEqual([
    'sport',
    'sport',
  ]);
  expect((await review(both)).applicability).toBe('conflict');
  const before = await saved();
  const applied = await applyProposal(
    await ready([
      both[0],
      { kind: 'skip', workoutId: steady.id, expectedRevision: steady.revision },
    ]),
  );
  expect(applied.changes.map((c) => c.id)).toEqual([easy.id]);
  expect((await saved())[1]).toEqual(before[1]);
});

it('binds review to this proposal and serializes competing owner approvals', async () => {
  const one = await draft();
  const two = await draft();
  const first = await one.ready();
  const second = await two.ready();
  await expect(
    applyProposal({
      ...second,
      workoutReviewProof: first.workoutReviewProof,
      reviewedContextDigest: first.reviewedContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_match' });
  const results = await Promise.allSettled([applyProposal(first), applyProposal(second)]);
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(await connection()`select id from host.changes`).toHaveLength(1);
  expect(
    (await saved())
      .map((w) => w.completion?.activityId)
      .filter(Boolean)
      .sort(),
  ).toEqual([river.id, canal.id, park.id].sort());
});

it('blocks review and Apply when Garmin is disabled after owner selection', async () => {
  const { ready, review } = await draft();
  const submission = await ready();
  const sql = connection();
  const before = await saved();
  try {
    await sql`update host.plugin_activation set enabled=false where id='garmin'`;
    expect((await review(both)).conflicts).toContainEqual(
      expect.objectContaining({ code: 'forbidden' }),
    );
    await expect(applyProposal(submission)).rejects.toThrow();
    await expect(createGrant(access)).rejects.toMatchObject({ code: 'invalid_scope' });
    expect(await saved()).toEqual(before);
  } finally {
    await sql`update host.plugin_activation set enabled=true where id='garmin'`;
  }
});

const { recovery, correction, update } = atomicWorkoutLinks();
const skipSteady: WorkoutMatchChoice = {
  kind: 'skip',
  workoutId: steady.id,
  expectedRevision: steady.revision,
};
async function combined(
  permissions = { allowWorkoutSportCorrections: true, allowWorkoutActivityLinks: true },
) {
  const sql = connection();
  await sql`update training.records set data=${sql.json(steady)} where id=${steady.id}`;
  await sql`insert into training.records(kind,id,revision,data) values('workout',${recovery.id},${recovery.revision},${sql.json({ ...recovery, notes: 'Private recovery note' })})`;
  const { token, grant } = await createGrant({
    ...access,
    planning: { ...access.planning, ...permissions },
  });
  const { contextDigest } = await contextForToken(token, { from: matchWeek, to: '2026-10-18' });
  const body = {
    contextDigest,
    commands: [correction, update],
    workoutMatches: [target(steady)],
    summary: 'Correct the run, match its recording and shorten recovery.',
    idempotencyKey: randomUUID(),
  };
  async function submit() {
    const { id, digest } = await submitProposal(token, body);
    const review = (workoutChoices: WorkoutMatchChoice[] = []) =>
      reviewProposal({ id, digest, workoutChoices });
    const ready = async (choice: WorkoutMatchChoice = choose(steady, river)) => {
      const preview = await review([choice]);
      expect(preview.conflicts).toEqual([]);
      expect(preview.workoutMatches?.ready).toBe(true);
      return {
        id,
        digest,
        workoutChoices: [choice],
        reviewedContextDigest: preview.currentContextDigest,
        workoutReviewProof: preview.workoutMatches!.proof,
        idempotencyKey: randomUUID(),
      };
    };
    return { id, digest, review, ready };
  }
  return { token, grant, body, submit };
}

it('reviews the correction and recovery first, then commits three logical actions in two writes and restores both', async () => {
  const { token, body, submit } = await combined();
  const sql = connection();
  const before = await saved();
  const activities = () => sql`select data from activity_records.records order by id`;
  const recordings = await activities();
  const preview = await preflightProposal(token, body);
  expect(preview.workoutMatches?.rows[0]).toMatchObject({
    planned: { sportSubgroup: 'trail_running' },
    finalSport: running,
    status: 'choose',
    manual: { reason: '' },
  });
  expect(preview.workoutMatches?.rows[0].candidates.map((c) => c.durationSeconds)).toEqual([
    2520, 2460,
  ]);
  const { id, review, ready } = await submit();
  const pending = await proposalDetails({ id });
  expect(pending.workoutMatches).toBe(true);
  expect(pending.changes).toHaveLength(2);
  expect(pending.reviewActions?.map((a) => a.kind).sort()).toEqual(['change', 'sportCorrection']);
  expect(JSON.stringify(pending)).not.toContain('Private recovery note');
  const initial = await review();
  expect(initial.workoutMatches).toMatchObject({ actions: [], ready: false });
  const selected = await review([choose(steady, river)]);
  expect(selected.workoutMatches?.weeks[0]).toMatchObject({
    planned: { value: 9900 },
    before: { value: 14640 },
    after: { value: 12240 },
  });
  expect(selected.workoutMatches?.actions).toEqual([atomicWorkoutLinks().link]);
  const old = await ready(choose(steady, town));
  const approval = await ready();
  expect(approval.reviewedContextDigest).not.toBe(old.reviewedContextDigest);
  await expect(applyProposal(old)).rejects.toMatchObject({ code: 'stale_match' });
  await expect(applyProposal({ ...approval, workoutReviewProof: undefined })).rejects.toThrow();
  await expect(applyProposal({ ...approval, workoutChoices: [skipSteady] })).rejects.toThrow();
  await expect(
    applyProposal({ ...approval, reviewedContextDigest: old.reviewedContextDigest }),
  ).rejects.toThrow();
  expect(await saved()).toEqual(before);
  expect(await proposalDetails({ id })).toEqual(pending);
  expect(await sql`select id from host.changes`).toHaveLength(0);
  const applied = await applyProposal(approval);
  expect(await applyProposal(approval)).toEqual(applied);
  expect(await sql`select id from host.changes`).toHaveLength(1);
  const receipt = await proposalDetails({ id });
  expect(receipt.status).toBe('applied');
  expect(receipt.reviewActions).toEqual(applied.reviewActions);
  expect(operationContracts['agent-bridge'].apply.output.parse(applied).reviewActions).toEqual(
    receipt.reviewActions,
  );
  expect(JSON.stringify(receipt)).not.toContain('Private recovery note');
  expect(receipt.changes).toHaveLength(2);
  const index = receipt.changes.findIndex((c) => c.id === steady.id);
  expect(receipt.reviewActions).toHaveLength(3);
  expect(receipt.reviewActions?.filter((a) => a.changeIndex === index).map((a) => a.kind)).toEqual([
    'sportCorrection',
    'activityLink',
  ]);
  expect(JSON.stringify({ initial, pending, preview, receipt, applied })).not.toMatch(
    /Shortened for a meeting|externalId|synthetic-run|Stayed on|as expected/,
  );
  const lists = await transaction((tx) => readAgentWorkspaceLists(tx));
  expect(lists.proposals.find((p) => p.id === id)?.affectedCount).toBe(3);
  const current = await saved();
  expect(current.find((w) => w.id === steady.id)).toMatchObject({
    revision: steady.revision + 1,
    sportSubgroup: null,
    completion: {
      status: 'partial',
      reason: 'Shortened for a meeting',
      durationSeconds: 2520,
      activityId: river.id,
      feedback: steady.completion!.feedback,
      notes: steady.completion!.notes,
    },
  });
  expect(current.find((w) => w.id === recovery.id)).toMatchObject({
    revision: 2,
    durationSeconds: 1800,
  });
  expect(await activities()).toEqual(recordings);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await saved()).map(({ revision: _revision, ...w }) => w)).toEqual(
    before.map(({ revision: _revision, ...w }) => w),
  );
  expect(await activities()).toEqual(recordings);
});

it('honors explicit skip without dropping authorized changes and refuses an earlier link approval', async () => {
  const { submit } = await combined();
  const { ready, id } = await submit();
  const first = await ready();
  const skip = await ready(skipSteady);
  await expect(applyProposal(first)).rejects.toMatchObject({ code: 'stale_match' });
  const result = await applyProposal(skip);
  expect(result.changes).toHaveLength(2);
  expect((await proposalDetails({ id })).reviewActions?.map((a) => a.kind).sort()).toEqual([
    'change',
    'sportCorrection',
  ]);
  const after = await saved();
  expect(after.find((w) => w.id === steady.id)).toMatchObject({
    sportSubgroup: null,
    completion: steady.completion,
  });
  expect(after.find((w) => w.id === recovery.id)?.durationSeconds).toBe(1800);
});

it('clears the reviewed selection on revisit and rejects every action without changing training', async () => {
  const { submit } = await combined();
  const before = await saved();
  const { id, review, ready } = await submit();
  const prior = await ready();
  expect((await review()).workoutMatches?.proof).toBeUndefined();
  await expect(applyProposal(prior)).rejects.toMatchObject({ code: 'stale_match' });
  const pending = await ready();
  await rejectProposal({ id, idempotencyKey: randomUUID() });
  expect((await proposalDetails({ id })).status).toBe('rejected');
  await expect(applyProposal(pending)).rejects.toThrow();
  expect(await saved()).toEqual(before);
  expect(await connection()`select id from host.changes`).toHaveLength(0);
  expect(
    await connection()`select proposal_id from agent_bridge.workout_reviews where proposal_id=${id}`,
  ).toHaveLength(0);
});

it.each(['allowWorkoutSportCorrections', 'allowWorkoutActivityLinks'] as const)(
  'checks the independent %s permission before offering mixed matches',
  async (permission) => {
    const { token, body, submit } = await combined({
      allowWorkoutSportCorrections: true,
      allowWorkoutActivityLinks: true,
      [permission]: false,
    });
    await expect(preflightProposal(token, body)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(submit()).rejects.toMatchObject({ code: 'forbidden' });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  },
);

it('refuses unmatched revisions, hidden notes, raw links, unrelated workflows and out-of-window edits at submission', async () => {
  const { token, body } = await combined();
  const { contextDigest } = await contextForToken(token, window);
  const badCommands = [
    [correction, { ...update, values: { notes: 'Replace private notes' } }],
    [correction, { ...update, values: { schedule: { kind: 'independent', date: '2026-11-02' } } }],
    [correction, { ...update, expectedRevision: 2 }],
    [{ ...correction, expectedActivityRevision: 2 }, update],
    [correction, { ...update, id: steady.id }],
    [update, update],
    [
      correction,
      {
        action: 'workout.link',
        id: steady.id,
        expectedRevision: steady.revision,
        activityId: river.id,
      },
    ],
    [
      correction,
      {
        action: 'workout.complete',
        id: steady.id,
        expectedRevision: steady.revision,
        values: steady.completion,
      },
    ],
  ];
  for (const payload of [
    ...badCommands.map((commands) => ({ ...body, commands })),
    { ...body, contextDigest },
    { ...body, workoutMatches: [{ ...target(steady), expectedRevision: 4 }] },
    { ...body, workoutChoices: [choose(steady, river)] },
    { ...body, athleteReported: true },
  ]) {
    await expect(preflightProposal(token, payload)).rejects.toThrow();
    await expect(submitProposal(token, payload)).rejects.toThrow();
  }
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it.each([
  'sport opt-out',
  'link opt-out',
  'dates',
  'activities',
  'revocation',
  'expired',
  'source',
  'occupied',
  'recovery',
  'manual',
  'commands',
  'actions',
  'snapshot',
] as const)('blocks the whole mixed proposal after a change to %s', async (kind) => {
  const { grant, submit, token, body } = await combined();
  const { id, ready } = await submit();
  const approval = await ready();
  const sql = connection();
  switch (kind) {
    case 'sport opt-out':
      await sql`update host.grants set scope=scope#-'{planning,allowWorkoutSportCorrections}' where id=${grant.id}`;
      break;
    case 'link opt-out':
      await sql`update host.grants set scope=scope#-'{planning,allowWorkoutActivityLinks}' where id=${grant.id}`;
      break;
    case 'dates':
      await sql`update host.grants set scope=jsonb_set(scope,'{planning,workoutDates,to}','"2026-10-10"') where id=${grant.id}`;
      break;
    case 'activities':
      await sql`update host.grants set scope=jsonb_set(scope,'{history,categories}','["training"]') where id=${grant.id}`;
      break;
    case 'revocation':
      await sql`update host.grants set revoked=true where id=${grant.id}`;
      break;
    case 'expired':
      await sql`update host.grants set expires_at=now() where id=${grant.id}`;
      break;
    case 'source':
      await sql`update activity_records.records set revision=3,data=jsonb_set(data,'{revision}','3') where id=${river.id}`;
      break;
    case 'occupied':
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.link',
            id: jog.id,
            expectedRevision: jog.revision,
            activityId: river.id,
          },
        ],
      });
      break;
    case 'recovery':
      await mutate({
        idempotencyKey: randomUUID(),
        commands: [{ ...update, values: { durationSeconds: 2100 } }],
      });
      break;
    case 'manual':
      await sql`update training.records set revision=4,data=jsonb_set(data,'{revision}','4') where id=${steady.id}`;
      break;
    case 'commands':
      await sql`update host.proposals set commands=jsonb_set(commands,'{0,action}','"workout.link"') where id=${id}`;
      break;
    case 'actions':
      await sql`update host.proposals set context=context#-'{reviewActions,1}' where id=${id}`;
      break;
    case 'snapshot':
      await sql`update host.proposals set context=context#-'{snapshot,activities,0}' where id=${id}`;
      break;
  }
  const before = await saved();
  const audit = await sql`select id from host.changes order by id`;
  if (
    ['sport opt-out', 'link opt-out', 'dates', 'activities', 'revocation', 'expired'].includes(kind)
  )
    await expect(submitProposal(token, body)).rejects.toThrow();
  await expect(applyProposal(approval)).rejects.toThrow();
  expect(await saved()).toEqual(before);
  expect(await sql`select id from host.changes order by id`).toEqual(audit);
  expect((await sql`select status from host.proposals where id=${id}`)[0].status).toBe('pending');
});

it('allows exactly one competing approval and refuses a partial undo after a later recovery edit', async () => {
  const { submit } = await combined();
  const { ready } = await submit();
  const approval = await ready();
  const responses = await Promise.allSettled([
    applyProposal(approval),
    applyProposal({ ...approval, idempotencyKey: randomUUID() }),
  ]);
  expect(responses.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const [batch] = await connection()`select id from host.changes`;
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [{ ...update, expectedRevision: 2, values: { durationSeconds: 2100 } }],
  });
  const before = await saved();
  await expect(undoChange({ id: batch.id, idempotencyKey: randomUUID() })).rejects.toThrow();
  expect(await saved()).toEqual(before);
  expect(before.find((w) => w.id === steady.id)?.completion?.activityId).toBe(river.id);
});

it('keeps the normal planned edit when a separate standalone recording is chosen', async () => {
  const { token, body } = await combined({
    allowWorkoutActivityLinks: true,
    allowWorkoutSportCorrections: false,
  });
  const { id, digest } = await submitProposal(token, {
    ...body,
    commands: [update],
    workoutMatches: [target(easy)],
  });
  expect((await proposalDetails({ id })).reviewActions).toEqual([
    { kind: 'change', changeIndex: 0 },
  ]);
  const workoutChoices = [choose(easy, canal)];
  const review = await reviewProposal({ id, digest, workoutChoices });
  const result = await applyProposal({
    id,
    digest,
    idempotencyKey: randomUUID(),
    workoutChoices,
    reviewedContextDigest: review.currentContextDigest,
    workoutReviewProof: review.workoutMatches!.proof,
  });
  expect(result.reviewActions?.map((a) => a.kind).sort()).toEqual(['activityLink', 'change']);
  expect(result.changes).toHaveLength(2);
});

it('allows a fresh match preview after an unrelated workout changes in the window', async () => {
  const { id, review, ready } = await draft();
  const first = await ready();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: randomUUID(),
          title: 'Extra ride',
          sport: 'cycling',
          durationSeconds: 2400,
          schedule: { kind: 'independent', date: window.to },
        },
      },
    ],
  });
  await expect(applyProposal(first)).rejects.toMatchObject({ status: 409 });
  const refreshed = await review(both);
  expect(refreshed.conflicts).toEqual([]);
  expect(matchesReview(id, refreshed, both)).toBe(true);
  await expect(applyProposal(await ready())).resolves.toHaveProperty('id');
});
