import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { changeWorkoutDates } from '../../plugins/agent-bridge/connections';
import { loadWorkspace } from '../../instance/services';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { ownerObjectives } from '../../plugins/training/objective-read';
import { outcomeDecisions } from '../../plugins/agent-bridge/outcomes';
import { ownerOutcome } from '../../plugins/training/outcome-read';
import {
  objectivesForToken,
  outcomeForToken,
  weeklyReviewForToken,
  benchmarksForToken,
} from '../../plugins/agent-bridge/public/server';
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
import { coachingHistory } from '../../plugins/agent-bridge/coaching-memory';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { isolatedDatabaseUrl } from '../support/test-database';
import { owner, seedBenchmarks, benchmarkActivityId } from '../fixtures/benchmark-recordings';
import { block } from '../fixtures/training-outcome';
import { indoorPower } from '../fixtures/benchmarks';

const { setup, query, values, answer, create, workouts } = block();
const { phaseId } = query;
// Exercise past and current blocks without moving the credential expiry clock.
const calendar = vi.hoisted(() => ({ today: '2026-01-01' }));
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => calendar.today,
}));
const planning = { from: '2031-04-01', to: '2031-04-06' };
const workoutDates = { from: '2025-01-01', to: planning.to };
const connect = (dates = workoutDates) =>
  pairAgent({ label: 'Review last block', workoutDates: dates });
const selectedPower = (rides: { id: string }[]) =>
  pairAgent({ recordings: rides.slice(1, 3).map((a) => ({ id: a.id, sensors: ['power'] })) });
const next = randomUUID();
const edit = {
  action: 'workout.update',
  id: next,
  expectedRevision: 1,
  values: { durationSeconds: 1800 },
};
const ref = ({ id, digest }: { id: string; digest: string }) => ({ id, digest });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  calendar.today = '2026-01-01';
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.power_streams,activity_records.power_curves`;
  await owner([
    ...setup,
    {
      action: 'workout.create',
      values: {
        id: next,
        title: 'Trail run',
        sport: 'running',
        schedule: { kind: 'independent', date: planning.from },
        durationSeconds: 2700,
      },
    },
  ]);
});
async function start(custom = values) {
  await owner([create(await ownerObjectives({ phaseId }), custom)]);
}
async function weeklySelection(token: string) {
  const page = await objectivesForToken(token, { phaseId });
  const objective = {
    phaseId,
    phaseRevision: page.phaseRevision,
    objectiveId: query.objectiveId,
    objectiveRevision: 1,
    sourceRevision: null,
    contextDigest: page.contextDigest,
  };
  return { objective, week: '2025-11-28', planningWeek: planning.from };
}
async function proposal(token: string, weekly = false) {
  const outcome = await outcomeForToken(token, query);
  const week = weekly
    ? await weeklyReviewForToken(token, {
        ...(await weeklySelection(token)),
        outcomeEvidence: outcome.evidence,
      })
    : null;
  if (week)
    expect(week.basis.outcome).toMatchObject({
      status: outcome.status,
      ownerPath: outcome.ownerPath,
    });
  const { contextDigest } = await contextForToken(token, { from: planning.from, to: planning.to });
  return {
    contextDigest,
    commands: [edit],
    summary: 'Shorten the run before testing again.',
    idempotencyKey: randomUUID(),
    ...(week ? { weeklyEvidence: week.weeklyEvidence } : { outcomeEvidence: outcome.evidence }),
  };
}
it('keeps 16 of 16, athlete feedback and a skipped test separate, with no writes', async () => {
  await start();
  await owner([answer(28, { kind: 'excluded', reason: 'Skipped' })]);
  const { token } = await connect();
  const result = await outcomeForToken(token, query);
  const { evidence: _owner, ...expected } = await ownerOutcome(query);
  expect(result).toMatchObject(expected);
  expect(result).toMatchObject({
    status: 'insufficient evidence',
    attendance: { completed: 16, planned: 16 },
    experience: { limiters: ['legs'] },
    followUp: null,
    excluded: 1,
  });
  expect(
    await connection()`select 1 from agent_bridge.planning_reads union all select 1 from host.proposals`,
  ).toHaveLength(0);
  expect(result.experience?.note).toBe('The last climb still felt hard.');
  for (const g of [
    await pairAgent({ role: 'Plan' }),
    await pairAgent({ role: 'Analyse' }),
    await connect({ ...workoutDates, to: '2025-10-31' }),
  ])
    await expect(outcomeForToken(g.token, query)).rejects.toMatchObject({ status: 403 });
});
it('only accepts direct, current athlete answers for a qualitative check', async () => {
  await start({ ...values, measure: { kind: 'qualitative', check: 'Even effort?' } });
  await expect(owner([answer(28, 9)])).rejects.toThrow();
  await owner([answer(28, { kind: 'assessment', assessment: 'met' })]);
  expect(await ownerOutcome(query)).toMatchObject({ status: 'met', actualChange: null });
  expect(await outcomeForToken((await connect()).token, query)).toMatchObject({
    status: 'met',
    actualChange: null,
  });
});
it.each([false, true])(
  'replays the exact outcome at review and apply, weekly %s',
  async (weekly) => {
    await start();
    const id = randomUUID();
    await owner([answer(21, 8)]);
    await owner([answer(28, 9, id)]);
    const { token } = await connect();
    const body = await proposal(token, weekly);
    expect(await outcomeForToken(token, query)).toMatchObject({
      eligible: 2,
      status: 'progressing',
      actualChange: { value: -3, unit: 'percentage points' },
      remaining: { value: 1 },
    });
    await preflightProposal(token, body);
    const draft = ref(await submitProposal(token, body));
    const reviewed = await reviewProposal(draft);
    expect(reviewed.applicability).toBe('ready');
    expect((reviewed.outcome ?? reviewed.weeklyBasis?.outcome)?.followUp?.value).toBe(9);
    await owner([answer(28, 12, id, 1)]);
    expect((await reviewProposal(draft)).conflicts[0]?.code).toBe('stale_outcome');
    await expect(
      applyProposal({
        ...draft,
        reviewedContextDigest: reviewed.currentContextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_outcome' });
    await expect(preflightProposal(token, body)).rejects.toMatchObject({ code: 'stale_outcome' });
    await rejectProposal({ id: draft.id });
    expect((await loadWorkspace()).workouts.find((w) => w.id === next)?.durationSeconds).toBe(2700);
  },
);
it('rejects a missing or forged coverage fingerprint when replaying a new proposal', async () => {
  await start();
  const { token } = await connect();
  const body = await proposal(token);
  const evidence = (await outcomeForToken(token, query)).evidence;
  expect(evidence.coverageDigest).toMatch(/^[a-f0-9]{64}$/);
  for (const coverageDigest of [undefined, 'f'.repeat(64)])
    await expect(
      preflightProposal(token, {
        ...body,
        outcomeEvidence: { ...evidence, coverageDigest },
      }),
    ).rejects.toMatchObject({ code: 'stale_outcome' });
});
it('checks objective access independently when reviewing a multisport substitution', async () => {
  await start();
  const report = randomUUID();
  await owner([answer(28, 9, report)]);
  const { token } = await connect();
  const combined = {
    ...(await weeklySelection(token)),
    outcomeEvidence: (await outcomeForToken(token, query)).evidence,
    multisport: true,
  };
  const week = await weeklyReviewForToken(token, combined);
  expect(week.basis.outcome?.followUp?.value).toBe(9);
  expect(week.multisport?.current).toMatchObject({
    from: week.basis.from,
    to: week.basis.to,
    sessions: 4,
    runningSeconds: { value: 10800 },
  });
  const limited = await pairAgent({ role: 'Plan' });
  await expect(weeklyReviewForToken(limited.token, combined)).rejects.toMatchObject({
    status: 403,
    code: 'forbidden',
  });
  const sports = await weeklyReviewForToken(limited.token, {
    week: combined.week,
    multisport: true,
  });
  expect(sports.basis).not.toHaveProperty('outcome');
  expect(sports.multisport).toMatchObject({
    current: { sessions: 4 },
  });
  expect(sports.multisport?.current).not.toHaveProperty('reports');

  const substitution = {
    contextDigest: (await contextForToken(token, { from: planning.from, to: planning.to }))
      .contextDigest,
    idempotencyKey: randomUUID(),
    weeklyEvidence: week.weeklyEvidence,
    commands: [{ ...edit, values: { sport: 'cycling', sportSubgroup: 'indoor_cycling' } }],
    summary: 'Replace the easy run with a ride before testing again.',
  };
  const preview = await preflightProposal(token, substitution);
  const draft = ref(await submitProposal(token, substitution));
  const review = await reviewProposal(draft);
  expect(review.applicability).toBe('ready');
  expect(review.weeklyBasis?.outcome).toEqual(week.basis.outcome);
  expect(review.sportImpact?.evidence).toEqual(week.multisport);
  expect(review.sportImpact?.sports).toEqual(preview.weekly?.sports);
  await owner([answer(28, 12, report, 1)]);
  expect((await reviewProposal(draft)).conflicts[0]?.code).toBe('stale_outcome');
  await rejectProposal({ id: draft.id });
});
it('compares a coaching decision with the same bounded workout dates on a fresh read', async () => {
  await start();
  await owner([answer(28, 9)]);
  const { token } = await connect();
  const proposalId = await acceptDecision(token);
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId, reassess: false },
  ]);
  await owner([answer(29, 8)]);
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId, reassess: true },
  ]);
});
it('preserves accepted history and marks it for reassessment without rewriting a decision', async () => {
  await start();
  await owner([answer(28, 9)]);
  const { token } = await pairAgent();
  const coachingDecision = {
    objective: values.title,
    decision: 'Retest',
    rationale: 'Still above target.',
  };
  const draft = ref(await submitProposal(token, { ...(await proposal(token)), coachingDecision }));
  const review = await reviewProposal(draft);
  const saved = await applyProposal({
    ...draft,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: review.currentContextDigest,
  });
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId: draft.id, reassess: false },
  ]);
  await owner([answer(29, 8)]);
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId: draft.id, reassess: true },
  ]);
  expect((await coachingHistory())[0]?.decision).toEqual(coachingDecision);
  const another = await pairAgent();
  expect((await outcomeForToken(another.token, query)).priorDecisions).toEqual([
    { proposalId: draft.id, reassess: true },
  ]);
  await owner([
    { ...edit, action: 'workout.update', expectedRevision: 2, values: { durationSeconds: 900 } },
  ]);
  await expect(undoChange({ id: saved.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
});
it.each(['expiry', 'revoked', 'scope'])('blocks %s even after an exact preview', async (reason) => {
  await start();
  await owner([answer(28, 9)]);
  const { token, grant } = await connect();
  const draft = ref(await submitProposal(token, await proposal(token)));
  const review = await reviewProposal(draft);
  if (reason === 'revoked') await revokeGrant({ id: grant.id });
  if (reason === 'expiry')
    await connection()`update host.grants set expires_at=now() where id=${grant.id}`;
  if (reason === 'scope')
    await changeWorkoutDates({ id: grant.id, previous: workoutDates, dates: planning });
  expect((await reviewProposal(draft)).applicability).not.toBe('ready');
  await expect(
    applyProposal({
      ...draft,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toThrow();
  await expect(outcomeForToken(token, query)).rejects.toThrow();
});
async function power(reviewDate = '2025-12-21') {
  const rides = await seedBenchmarks();
  const b = (await loadWorkspace()).benchmarks[0]!;
  const page = await ownerObjectives({
    phaseId,
    candidate: { benchmarkId: b.id, attemptId: b.links[1]!.attemptId },
  });
  await owner([
    {
      action: 'period.update',
      id: phaseId,
      expectedRevision: 1,
      values: { endDate: '2025-12-21' },
    },
  ]);
  await start({
    ...values,
    reviewDate,
    source: page.candidate!,
    measure: { kind: 'measurable', unit: 'W', direction: 'higher', baseline: 194, target: 215 },
  });
  return rides;
}

it('intersects benchmark attempts with sensor and recording selection before computing a change', async () => {
  const rides = await power();
  const { token } = await connect();
  const result = await outcomeForToken(token, query);
  expect(result).toMatchObject({
    status: 'progressing',
    actualChange: { value: 16, unit: 'W' },
    eligible: 2,
    excluded: 2,
    followUp: { ref: { activityId: benchmarkActivityId, lap: 2 } },
  });
  expect(result.comparisonPath).toContain('/activities?');
  expect(result.comparisonPath).toEqual((await ownerOutcome(query)).comparisonPath);
  const limited = await selectedPower(rides);
  const selected = await outcomeForToken(limited.token, query);
  expect(selected).toMatchObject({ eligible: 1, excluded: 0, followUp: { value: 200 } });
  expect(JSON.stringify(selected)).not.toContain(benchmarkActivityId);
  await expect(
    outcomeForToken(
      (await pairAgent({ recordings: rides.map((a) => ({ id: a.id, sensors: [] })) })).token,
      query,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await transaction((tx) =>
    recordsRepository.save('activity', { ...rides[1]!, revision: 2, averagePowerWatts: 240 }, tx),
  );
  expect(await outcomeForToken(token, query)).toMatchObject({
    status: 'insufficient evidence',
    baseline: 194,
    row: { evidenceStatus: 'changed' },
  });
});
it('pins a requested benchmark retest and refuses a superseded protocol', async () => {
  await power();
  const { token } = await connect();
  const outcome = await outcomeForToken(token, query);
  const { contextDigest, definitions } = await benchmarksForToken(token, {
    benchmarkId: indoorPower.id,
  });
  const command = {
    action: 'benchmark.schedule',
    id: indoorPower.id,
    expectedRevision: definitions[0]!.revision,
    tests: [{ date: planning.from, attemptId: randomUUID(), workoutId: randomUUID() }],
  };
  const body = {
    summary: 'Repeat the 20-minute test',
    contextDigest,
    outcomeEvidence: outcome.evidence,
    idempotencyKey: randomUUID(),
    commands: [command],
  };
  const draft = ref(await submitProposal(token, body));
  const review = await reviewProposal(draft);
  expect(review.outcome?.status).toBe('progressing');
  await owner([
    {
      action: 'benchmark.revise',
      id: command.id,
      expectedRevision: command.expectedRevision,
      protocol: {
        ...indoorPower.protocols[0]!,
        metric: 'averagePower',
        unit: 'W',
        timing: 'elapsed',
        direction: 'higher',
        durationSeconds: 900,
      },
    },
  ]);
  expect((await outcomeForToken(token, query)).status).toBe('insufficient evidence');
  expect((await reviewProposal(draft)).applicability).toBe('conflict');
  await expect(
    applyProposal({
      ...draft,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow();
});
it('blocks review and apply when the selected lap is replaced', async () => {
  const rides = await power();
  const { token } = await connect();
  const body = await proposal(token);
  const draft = ref(await submitProposal(token, body));
  const review = await reviewProposal(draft);
  expect(review.outcome?.followUp?.ref?.activityId).toBe(benchmarkActivityId);
  await transaction((tx) =>
    recordsRepository.save(
      'activity',
      { ...rides.at(-1)!, revision: 2, averagePowerWatts: 170 },
      tx,
    ),
  );
  expect((await reviewProposal(draft)).conflicts[0]?.code).toBe('stale_outcome');
  await expect(
    applyProposal({
      ...draft,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'stale_outcome' });
});
it('keeps outcome edits separate from optional decisions and historical objective changes through undo', async () => {
  await start();
  await owner([answer(28, 9)]);
  const { token } = await connect();
  const body = await proposal(token);
  await expect(
    preflightProposal(token, {
      ...body,
      coachingDecision: {
        objective: values.title,
        decision: 'Retest',
        rationale: 'Still above target.',
      },
    }),
  ).resolves.toMatchObject({ status: 'checked' });
  const draft = ref(await submitProposal(token, body));
  const review = await reviewProposal(draft);
  const saved = await applyProposal({
    ...draft,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: review.currentContextDigest,
  });
  await undoChange({ id: saved.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts.find((w) => w.id === next)?.durationSeconds).toBe(2700);
  const revise = async (token: string) => {
    const { contextDigest } = await objectivesForToken(token, { phaseId });
    const outcome = await outcomeForToken(token, query);
    return submitProposal(token, {
      contextDigest,
      summary: 'Adjust the next hill test.',
      idempotencyKey: randomUUID(),
      outcomeEvidence: outcome.evidence,
      commands: [
        {
          action: 'objective.revise',
          id: query.objectiveId,
          phaseId,
          expectedRevision: 1,
          expectedPhaseRevision: 1,
          contextDigest,
          values: { ...values, title: 'Retest hill repeats' },
        },
      ],
    });
  };
  await expect(revise(token)).rejects.toThrow();
  calendar.today = '2025-11-01';
  const writer = await connect();
  calendar.today = '2026-01-01';
  const revised = ref(await revise(writer.token));
  const checked = await reviewProposal(revised);
  expect(checked.objective?.after.objective.title).toBe('Retest hill repeats');
  expect(checked.outcome?.status).toBe('progressing');
  await rejectProposal({ id: revised.id });
  expect((await ownerOutcome(query)).title).toBe(values.title);
});
it('reports only completed evidence up to the athlete day in a current block', async () => {
  await start();
  await owner([answer(21, 9)]);
  await owner([answer(28, 8)]);
  calendar.today = '2025-11-24';
  const active = await connect();
  const result = await outcomeForToken(active.token, query);
  expect(result).toMatchObject({
    status: 'progressing',
    eligible: 1,
    excluded: 0,
    experience: null,
  });
  expect(result.limitations).toContain('Only shared dates are included.');
  const gap = await connect({ ...workoutDates, from: '2025-11-27' });
  await expect(outcomeForToken(gap.token, query)).rejects.toMatchObject({ status: 403 });
});

const mixedPlanning = {
  from: '2025-11-16',
  to: '2025-11-29',
};
const early = { ...values, reviewFrom: '2025-11-10', reviewDate: '2025-11-15' };
const current = { ...values, startDate: mixedPlanning.from };
const objectiveDraft = (contextDigest: string, command: object) => ({
  contextDigest,
  summary: 'Review the next test.',
  idempotencyKey: randomUUID(),
  commands: [{ phaseId, expectedPhaseRevision: 1, contextDigest, ...command }],
});

it('keeps the retired historical objective in the digest through create, revise, review and apply', async () => {
  await start(early);
  await owner([
    {
      action: 'objective.retire',
      phaseId,
      id: query.objectiveId,
      expectedRevision: 1,
      expectedPhaseRevision: 1,
      contextDigest: (await ownerObjectives({ phaseId })).contextDigest,
    },
  ]);
  calendar.today = mixedPlanning.from;
  const { token } = await connect();
  const id = randomUUID();
  const first = await objectivesForToken(token, { phaseId });
  expect(first.objectives.map((r) => r.objective.status)).toEqual(['retired']);
  for (const [command, title] of [
    [{ action: 'objective.create', id }, 'Check hill repeats'],
    [{ action: 'objective.revise', id, expectedRevision: 1 }, 'Review the gap'],
  ] as const) {
    const page = await objectivesForToken(token, { phaseId });
    expect(page.objectives.some((r) => r.objective.id === query.objectiveId)).toBe(true);
    const input = objectiveDraft(page.contextDigest, { ...command, values: { ...current, title } });
    const preview = await preflightProposal(token, input);
    const draft = ref(await submitProposal(token, input));
    const review = await reviewProposal(draft);
    expect(review.applicability).toBe('ready');
    expect(review.objective).toEqual(preview.objective);
    expect(review.objective?.after.objective.title).toBe(title);
    await applyProposal({
      ...draft,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    });
    await expect(preflightProposal(token, input)).rejects.toMatchObject({
      code: 'stale_objective',
    });
  }
  const limited = await connect({ ...workoutDates, from: mixedPlanning.from });
  await expect(objectivesForToken(limited.token, { phaseId })).rejects.toMatchObject({
    code: 'forbidden',
  });
  const retire = { action: 'objective.retire', id, expectedRevision: 2 };
  const shared = await objectivesForToken(token, { phaseId });
  expect(shared.objectives).toHaveLength(2);
  await expect(
    preflightProposal(
      token,
      objectiveDraft(shared.contextDigest, {
        ...retire,
        action: 'objective.revise',
        values,
      }),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const pending = ref(await submitProposal(token, objectiveDraft(shared.contextDigest, retire)));
  const review = await reviewProposal(pending);
  await owner([
    {
      ...retire,
      action: 'objective.revise',
      phaseId,
      expectedPhaseRevision: 1,
      contextDigest: (await ownerObjectives({ phaseId })).contextDigest,
      values: current,
    },
  ]);
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(
    applyProposal({
      ...pending,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'stale_objective' });
});

it.each([early, values])(
  'keeps historical or overlapping read targets outside planning writes ($reviewDate)',
  async (target) => {
    await start(target);
    calendar.today = mixedPlanning.from;
    const { token } = await connect();
    const page = await objectivesForToken(token, { phaseId });
    expect(page.objectives[0]?.objective.id).toBe(query.objectiveId);
    for (const action of ['objective.retire', 'objective.revise']) {
      const input = objectiveDraft(page.contextDigest, {
        action,
        id: query.objectiveId,
        expectedRevision: 1,
        ...(action === 'objective.revise' && { values: current }),
      });
      await expect(preflightProposal(token, input)).rejects.toMatchObject({ status: 403 });
      await expect(submitProposal(token, input)).rejects.toMatchObject({ status: 403 });
    }
    expect((await ownerObjectives({ phaseId })).objectives[0]?.objective.revision).toBe(1);
  },
);

it('does not turn a history-only plan into a planning target', async () => {
  // The plan starts on Nov 2 and has no workout scheduled on Nov 16.
  const { token } = await connect({ ...workoutDates, to: mixedPlanning.from });
  const page = await objectivesForToken(token, { phaseId });
  const input = objectiveDraft(page.contextDigest, {
    action: 'objective.create',
    id: query.objectiveId,
    values: { ...current, reviewDate: mixedPlanning.from },
  });
  await expect(preflightProposal(token, input)).rejects.toMatchObject({ status: 403 });
  expect((await loadWorkspace()).objectives).toEqual([]);
});

async function acceptDecision(token: string, weekly = false) {
  const draft = ref(
    await submitProposal(token, {
      ...(await proposal(token, weekly)),
      coachingDecision: {
        objective: values.title,
        decision: 'Retest',
        rationale: 'Still above target.',
      },
    }),
  );
  const review = await reviewProposal(draft);
  await applyProposal({
    ...draft,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: review.currentContextDigest,
  });
  return draft.id;
}
async function ownerDecisions() {
  return outcomeDecisions((await ownerOutcome(query)).evidence);
}
it.each([false, true])(
  'shows older decisions without reopening an expired connection, weekly %s',
  async (weekly) => {
    await start();
    await owner([answer(28, 9)]);
    const { token, grant } = await connect();
    const proposalId = await acceptDecision(token, weekly);
    const sql = connection();
    await sql`update host.proposals set context=context #- '{outcomeEvidence,coverageDigest}' #- '{weeklyEvidence,query,outcomeEvidence,coverageDigest}' where id=${proposalId}`;
    await sql`update host.grants set expires_at=now(), scope='{"version":99}' where id=${grant.id}`;
    const fresh = await connect();
    const unavailable = [{ proposalId, reassess: false, differentCoverage: true }];
    expect(await ownerDecisions()).toEqual(unavailable);
    await owner([answer(29, 8)]);
    expect((await outcomeForToken(fresh.token, query)).priorDecisions).toEqual(unavailable);
    expect(await ownerDecisions()).toEqual(unavailable);
    await sql`update agent_bridge.coaching_decisions set hidden=true where proposal_id=${proposalId}`;
    expect(await ownerDecisions()).toEqual([]);
  },
);
it('flags a revised phase when the evidence still covers the same review dates', async () => {
  await start();
  await owner([answer(28, 9)]);
  const { token } = await connect();
  const proposalId = await acceptDecision(token);
  expect(await ownerDecisions()).toEqual([{ proposalId, reassess: false }]);
  await owner([
    {
      action: 'period.update',
      id: phaseId,
      expectedRevision: 1,
      values: { name: 'Climbing strength' },
    },
  ]);
  expect(await ownerDecisions()).toEqual([{ proposalId, reassess: true }]);
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId, reassess: true },
  ]);
});
it('distinguishes benchmark exclusions after the review window even with identical attendance', async () => {
  await power('2025-12-10');
  calendar.today = '2025-12-12';
  const { token } = await connect();
  const proposalId = await acceptDecision(token);
  const agent = await outcomeForToken(token, query);
  const full = await ownerOutcome(query);
  expect(agent.attendance).toEqual(full.attendance);
  expect(agent.eligible).toBe(full.eligible);
  expect(agent.excluded).toBeLessThan(full.excluded);
  expect(agent.priorDecisions).toEqual([{ proposalId, reassess: false }]);
  expect(await ownerDecisions()).toEqual([
    { proposalId, reassess: false, differentCoverage: true },
  ]);
});
it('compares only matching recording coverage across fresh and revoked connections', async () => {
  const rides = await power();
  const restricted = await selectedPower(rides);
  const proposalId = await acceptDecision(restricted.token);
  const coverage = [{ proposalId, reassess: false, differentCoverage: true }];
  expect(await ownerDecisions()).toEqual(coverage);
  expect((await outcomeForToken(restricted.token, query)).priorDecisions).toEqual([
    { proposalId, reassess: false },
  ]);
  const other = await connect();
  expect((await outcomeForToken(other.token, query)).priorDecisions).toEqual(coverage);
  await revokeGrant({ id: restricted.grant.id });
  await expect(outcomeForToken(restricted.token, query)).rejects.toThrow();
  await connection()`update host.grants set scope='{"version":99}' where id=${restricted.grant.id}`;
  const same = await pairAgent({
    recordings: rides
      .slice(1, 3)
      .reverse()
      .map(({ id }) => ({ id, sensors: ['power'] })),
  });
  expect((await outcomeForToken(same.token, query)).priorDecisions).toEqual([
    { proposalId, reassess: false },
  ]);
  expect(await ownerDecisions()).toEqual(coverage);
  await transaction((tx) =>
    recordsRepository.save('activity', { ...rides[2]!, revision: 2, averagePowerWatts: 205 }, tx),
  );
  expect(await ownerDecisions()).toEqual(coverage);
  expect((await outcomeForToken(same.token, query)).priorDecisions).toEqual([
    { proposalId, reassess: true },
  ]);
  // A different connection never borrows the earlier recording selection.
  expect((await outcomeForToken(other.token, query)).priorDecisions).toEqual(coverage);
});
it('keeps a weekly decision tied to its approved dates and checks corrections within them', async () => {
  await start();
  const id = randomUUID();
  await owner([answer(21, 9, id)]);
  calendar.today = '2025-11-24';
  const { token } = await pairAgent();
  const proposalId = await acceptDecision(token, true);
  const coverage = [{ proposalId, reassess: false, differentCoverage: true }];
  expect(await ownerDecisions()).toEqual(coverage);
  await owner([answer(28, 8)]);
  expect(await ownerDecisions()).toEqual(coverage);
  const restricted = await outcomeForToken(token, query);
  expect(restricted).toMatchObject({
    eligible: 1,
    experience: null,
    priorDecisions: [{ proposalId, reassess: false }],
  });
  await owner([answer(21, 10, id, 1)]);
  expect(await ownerDecisions()).toEqual(coverage);
  expect((await outcomeForToken(token, query)).priorDecisions).toEqual([
    { proposalId, reassess: true },
  ]);
});

it('rejects a reported test on or before the linked workout and accepts a later completion', async () => {
  const page = await ownerObjectives({
    phaseId,
    candidate: { workoutId: workouts.get(21), feedback: false },
  });
  await owner([create(page, { ...values, source: page.candidate! })]);
  for (const day of [19, 21])
    await expect(owner([answer(day, 9)])).rejects.toThrow('after the baseline');
  await owner([answer(28, 9)]);
  expect(await ownerOutcome(query)).toMatchObject({
    status: 'progressing',
    eligible: 1,
    excluded: 0,
  });
});
