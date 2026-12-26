import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { ObjectivePage, ObjectiveValues } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { objectivesForToken, weeklyReviewForToken } from '../../plugins/agent-bridge/public/server';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { ownerObjectives } from '../../plugins/training/objective-read';
import {
  benchmarkActivityId,
  benchmarkWorkoutId,
  owner,
  seedBenchmarks,
} from '../fixtures/benchmark-recordings';
import { hillGap, objectiveId, phaseId } from '../fixtures/phase-objectives';
import { isolatedDatabaseUrl } from '../support/test-database';

const sessionId = randomUUID();
const phase = { phaseId };
const from = '2031-03-31',
  to = '2031-04-27';
const dates = { week: '2025-12-16', planningWeek: '2031-04-24' };
const planning = { from, to, objectives: { read: true, propose: false } };
const history = {
  from: '2025-01-01',
  to: '2025-12-31',
  weekStartsOn: 1,
  categories: ['training', 'activities'],
  benchmarks: { results: true, define: false, link: false, schedule: false },
};
const connect = (p = {}, h = {}) =>
  createGrant({
    version: 2,
    label: 'Weekly objective',
    planning: { ...planning, ...p },
    history: { ...history, ...h },
  });
const edit = {
  action: 'workout.update',
  id: sessionId,
  expectedRevision: 1,
  values: { durationSeconds: 1200 },
};
function reference(page: ObjectivePage) {
  const { objective } = page.objectives[0]!;
  const source = objective.source;
  return {
    phaseId: page.phaseId,
    phaseRevision: page.phaseRevision,
    objectiveId: objective.id,
    objectiveRevision: objective.revision,
    contextDigest: page.contextDigest,
    sourceRevision:
      source?.kind === 'benchmark' ? source.ref.sourceRevision : (source?.sourceRevision ?? null),
  };
}
async function setObjective(benchmark = false) {
  const b = (await loadWorkspace()).benchmarks[0]!;
  const page = await ownerObjectives({
    phaseId,
    candidate: benchmark
      ? { benchmarkId: b.id, attemptId: b.links.at(-1)!.attemptId }
      : { workoutId: benchmarkWorkoutId, feedback: false },
  });
  const values: ObjectiveValues = {
    ...hillGap,
    title: 'Repeatable effort',
    method: 'Repeat the trainer test at the same cadence.',
    startDate: from,
    reviewFrom: '2031-04-21',
    reviewDate: to,
    source: page.candidate!,
    ...(benchmark && {
      measure: { kind: 'measurable', unit: 'W', direction: 'higher', baseline: 210, target: 215 },
    }),
  };
  await owner([
    {
      action: 'objective.create',
      id: objectiveId,
      phaseId,
      expectedPhaseRevision: page.phaseRevision,
      contextDigest: page.contextDigest,
      values,
    },
  ]);
  return values;
}
async function request(token: string, page: ObjectivePage) {
  const week = await weeklyReviewForToken(token, { ...dates, objective: reference(page) });
  const { contextDigest } = await contextForToken(token);
  return {
    summary: 'Keep the ride short before the trainer test. Check cadence in the warm-up.',
    commands: [edit],
    weeklyEvidence: week.weeklyEvidence,
    contextDigest,
    idempotencyKey: randomUUID(),
  };
}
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
  await owner([
    {
      action: 'plan.create',
      values: { id: randomUUID(), title: 'Trainer block', startDate: from },
    },
    {
      action: 'period.create',
      values: { id: phaseId, name: 'Taper', role: 'taper', startDate: from, endDate: to },
    },
    {
      action: 'workout.create',
      values: {
        id: sessionId,
        title: 'Ride',
        sport: 'cycling',
        schedule: { kind: 'independent', date: dates.planningWeek },
        durationSeconds: 2700,
      },
    },
  ]);
});

it('reads an authorized phase and benchmark without a snapshot and keeps objective writes separate', async () => {
  const { token } = await connect();
  expect((await objectivesForToken(token, phase)).objectives).toEqual([]);
  expect((await weeklyReviewForToken(token, dates)).basis.objective).toBeUndefined();
  await setObjective(true);
  const week = await weeklyReviewForToken(token, dates);
  const selected = week.planning!.phases[0]!;
  const page = await objectivesForToken(token, { phaseId: selected.id });
  expect(page.phaseRevision).toBe(selected.revision);
  expect(page.objectives).toEqual((await ownerObjectives(phase)).objectives);
  const objective = reference(page);
  expect(objective.sourceRevision).toHaveLength(64);
  const review = await weeklyReviewForToken(token, { ...dates, objective });
  expect(review.basis.objective).toMatchObject({
    phaseId,
    phaseRevision: 1,
    objectiveId,
    objectiveRevision: 1,
    sourceRevision: objective.sourceRevision,
    evidenceStatus: 'current',
    startDate: from,
    reviewFrom: '2031-04-21',
    reviewDate: to,
    ownerPath: page.objectives[0]!.ownerPath,
  });
  expect(review.weeklyEvidence?.query.objective).toEqual(objective);
  expect(review.basis.actual.sessions).toBe(1);
  expect(await connection()`select 1 from agent_bridge.planning_reads`).toHaveLength(0);
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  const body = await request(token, page);
  const retire = {
    action: 'objective.retire',
    id: objectiveId,
    phaseId,
    expectedPhaseRevision: 1,
    expectedRevision: 1,
    contextDigest: page.contextDigest,
  };
  const objectiveOnly = { ...body, contextDigest: page.contextDigest, commands: [retire] };
  await expect(
    preflightProposal(token, { ...objectiveOnly, weeklyEvidence: undefined }),
  ).rejects.toMatchObject({ status: 403 });
  for (const commands of [[retire], [edit, retire]]) {
    await expect(preflightProposal(token, { ...objectiveOnly, commands })).rejects.toMatchObject({
      code: 'mixed_objective',
    });
    await expect(submitProposal(token, { ...objectiveOnly, commands })).rejects.toMatchObject({
      code: 'mixed_objective',
    });
  }
  await expect(
    preflightProposal(token, { ...body, contextDigest: page.contextDigest }),
  ).rejects.toMatchObject({ status: 409 });
  const { id, digest } = await submitProposal(token, body);
  const checked = await reviewProposal({ id, digest });
  expect(checked.weeklyBasis?.objective).toEqual(review.basis.objective);
  expect(checked.objective).toBeUndefined();
  await applyProposal({
    id,
    digest,
    reviewedContextDigest: checked.currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  const saved = await loadWorkspace();
  expect(saved.workouts.find((w) => w.id === sessionId)?.durationSeconds).toBe(1200);
  expect(saved.periods[0]!.revision).toBe(1);
  expect(saved.objectives).toEqual([page.objectives[0]!.objective]);
});

it('refuses weekly evidence on a permitted objective-only edit', async () => {
  await setObjective();
  const { token } = await connect({ objectives: { read: true, propose: true } });
  const page = await objectivesForToken(token, phase);
  const { weeklyEvidence } = await request(token, page);
  const { contextDigest } = page;
  const proposal = {
    contextDigest,
    idempotencyKey: randomUUID(),
    summary: 'Retire the trainer check.',
    commands: [
      {
        action: 'objective.retire',
        phaseId,
        id: objectiveId,
        expectedRevision: 1,
        expectedPhaseRevision: page.phaseRevision,
        contextDigest,
      },
    ],
  };
  await expect(preflightProposal(token, proposal)).resolves.toMatchObject({
    status: 'checked',
    objective: { after: { objective: { status: 'retired' } } },
  });
  await expect(submitProposal(token, { ...proposal, weeklyEvidence })).rejects.toMatchObject({
    code: 'mixed_objective',
  });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('omits unsupported objectives without broadening access or substituting a similar week', async () => {
  await setObjective(true);
  const { token } = await connect();
  const objective = reference(await objectivesForToken(token, phase));
  for (const grant of [
    await connect({ objectives: undefined }),
    await connect({ from: '2031-04-21' }),
    await connect({}, { benchmarks: undefined }),
  ]) {
    const basic = await weeklyReviewForToken(grant.token, dates);
    expect(basic.basis.objective).toBeUndefined();
    expect(JSON.stringify(basic)).not.toContain('Repeatable effort');
    await expect(weeklyReviewForToken(grant.token, { ...dates, objective })).rejects.toMatchObject({
      status: 403,
    });
  }
  const limited = await connect({}, { benchmarks: undefined });
  const withheld = await objectivesForToken(limited.token, phase);
  expect(withheld.objectives[0]!.evidenceStatus).toBe('withheld');
  await expect(
    weeklyReviewForToken(limited.token, { ...dates, objective: reference(withheld) }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(weeklyReviewForToken(token, { week: dates.week, objective })).rejects.toMatchObject({
    code: 'out_of_scope',
  });
  for (const patch of [
    { phaseRevision: 2 },
    { objectiveRevision: 2 },
    { sourceRevision: null },
    { contextDigest: '0'.repeat(64) },
  ]) {
    await expect(
      weeklyReviewForToken(token, { ...dates, objective: { ...objective, ...patch } }),
    ).rejects.toMatchObject({ code: 'stale_objective' });
  }
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
});

it.each(['phase', 'objective', 'source', 'retirement'])(
  'blocks weekly review and apply after a %s change',
  async (reason) => {
    const values = await setObjective();
    const { token } = await connect();
    const page = await objectivesForToken(token, phase);
    const body = await request(token, page);
    const { id, digest } = await submitProposal(token, body);
    const previous = await reviewProposal({ id, digest });
    expect(previous.weeklyBasis?.objective?.evidenceStatus).toBe('reported');
    if (reason === 'phase')
      await owner([
        {
          action: 'period.update',
          id: phaseId,
          expectedRevision: 1,
          values: { focus: 'New constraints' },
        },
      ]);
    if (reason === 'source') {
      const a = (await loadWorkspace()).activities.find((a) => a.id === benchmarkActivityId)!;
      await transaction((tx) =>
        recordsRepository.save(
          'activity',
          { ...a, revision: a.revision + 1, distanceMeters: 9000 },
          tx,
        ),
      );
    }
    if (reason === 'objective' || reason === 'retirement') {
      const target = {
        id: objectiveId,
        phaseId,
        expectedPhaseRevision: 1,
        expectedRevision: 1,
        contextDigest: (await ownerObjectives(phase)).contextDigest,
      };
      await owner([
        reason === 'objective'
          ? { ...target, action: 'objective.revise', values: { ...values, title: 'Updated goal' } }
          : { ...target, action: 'objective.retire' },
      ]);
    }
    const review = await reviewProposal({ id, digest });
    expect(review.applicability).toBe('conflict');
    expect(review.weeklyBasis).toBeUndefined();
    await expect(
      applyProposal({
        id,
        digest,
        reviewedContextDigest: previous.currentContextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_objective' });
    await expect(preflightProposal(token, body)).rejects.toMatchObject({ code: 'stale_objective' });
    if (reason !== 'objective') {
      const current = await objectivesForToken(token, phase);
      await expect(
        weeklyReviewForToken(token, { ...dates, objective: reference(current) }),
      ).rejects.toMatchObject({ code: 'stale_objective' });
    }
    expect((await loadWorkspace()).workouts.find((w) => w.id === sessionId)?.durationSeconds).toBe(
      2700,
    );
  },
);
