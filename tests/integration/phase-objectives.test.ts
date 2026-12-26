import { recordsRepository } from '../../plugins/activity-records/repository';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { type ObjectivePage, type ObjectiveValues } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { ownerObjectives } from '../../plugins/training/objective-read';
import { undoChange } from '../../plugins/training/service';
import { objectivesForToken } from '../../plugins/agent-bridge/public/server';
import {
  createGrant,
  preflightProposal,
  submitProposal,
  reviewProposal,
  applyProposal,
  revokeGrant,
  rejectProposal,
  contextForToken,
} from '../../plugins/agent-bridge/service';
import { savePowerStream } from '../../plugins/activity-records/public/server';
import {
  owner,
  seedBenchmarks,
  benchmarkWorkoutId,
  benchmarkActivityId,
} from '../fixtures/benchmark-recordings';
import { indoorPower } from '../fixtures/benchmarks';
import { hillGap, phaseId, objectiveId } from '../fixtures/phase-objectives';
const q = { phaseId },
  planId = randomUUID(),
  eventId = randomUUID();
const phase = {
  id: phaseId,
  name: 'Hill endurance',
  role: 'build' as const,
  startDate: hillGap.startDate,
  endDate: hillGap.reviewDate,
};
const planning = {
  from: phase.startDate,
  to: phase.endDate,
  allowPhaseChanges: false,
  objectives: { read: true, propose: true },
};
const history = {
  from: '2025-01-01',
  to: '2025-12-31',
  categories: ['training', 'activities'],
  weekStartsOn: 1,
  benchmarks: { results: true, define: false, link: false, schedule: false },
};
const connect = (patch = {}, h: unknown = history) =>
  createGrant({
    version: 2,
    label: 'Synthetic trail coaching',
    planning: { ...planning, ...patch },
    history: h,
  });
const command = (page: ObjectivePage, values: ObjectiveValues = hillGap) => ({
  action: 'objective.create' as const,
  id: objectiveId,
  phaseId,
  expectedPhaseRevision: page.phaseRevision,
  contextDigest: page.contextDigest,
  values,
});
const proposal = <T extends { contextDigest: string }>(c: T) => ({
  summary: 'Review one training objective',
  idempotencyKey: randomUUID(),
  contextDigest: c.contextDigest,
  commands: [c],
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
  await owner([
    {
      action: 'plan.create',
      values: { id: planId, title: 'Winter trail', startDate: phase.startDate },
    },
    { action: 'period.create', values: phase },
    {
      action: 'event.create',
      values: { id: eventId, title: 'Winter trail race', kind: 'race', date: phase.endDate },
    },
  ]);
});
it('scopes a read independently from an edit, dates, phase changes and scheduling', async () => {
  for (const patch of [{ objectives: undefined }, { from: '2027-02-01', to: '2027-02-02' }]) {
    await expect(objectivesForToken((await connect(patch)).token, q)).rejects.toMatchObject({
      status: 403,
    });
  }
  const readOnly = await connect({ objectives: { read: true, propose: false } });
  const page = await objectivesForToken(readOnly.token, q);
  await expect(submitProposal(readOnly.token, proposal(command(page)))).rejects.toMatchObject({
    status: 403,
  });
  const { token } = await connect();
  const current = await objectivesForToken(token, q);
  const c = command(current);
  await expect(
    preflightProposal(token, proposal({ ...c, values: { ...hillGap, reviewDate: '2027-02-01' } })),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    submitProposal(token, {
      ...proposal(c),
      commands: [c, { action: 'period.delete', id: phaseId, expectedRevision: 1 }],
    }),
  ).rejects.toMatchObject({ code: 'mixed_objective' });
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
  expect(await connection()`select 1 from agent_bridge.planning_reads`).toHaveLength(0);
  await owner([command(await ownerObjectives(q))]);
  const rows = (await objectivesForToken(readOnly.token, q)).objectives;
  expect(rows).toEqual((await ownerObjectives(q)).objectives);
  expect(JSON.stringify(await contextForToken(readOnly.token))).not.toContain(hillGap.title);
  expect(rows[0]?.delta?.value).toBe(-4);
});
it('reviews one exact target, rejects stale phase edits and preserves later independent changes on undo', async () => {
  await owner([
    command(await ownerObjectives(q), { ...hillGap, measure: { ...hillGap.measure, target: 10 } }),
  ]);
  const { token } = await connect();
  const revise = async () => ({
    ...command(await objectivesForToken(token, q)),
    action: 'objective.revise' as const,
    expectedRevision: 1,
  });
  const stale = ref(await submitProposal(token, proposal(await revise())));
  await owner([
    { action: 'period.update', id: phaseId, expectedRevision: 1, values: { focus: 'Even pacing' } },
  ]);
  expect((await reviewProposal(stale)).applicability).toBe('conflict');
  await rejectProposal({ id: stale.id });
  const c = await revise();
  const checked = await preflightProposal(token, proposal(c));
  const pending = ref(await submitProposal(token, proposal(c)));
  const review = await reviewProposal(pending);
  expect(review.objective).toEqual(checked.objective);
  expect(review.objective).toMatchObject({
    before: { objective: { measure: { target: 10 } } },
    after: { objective: { revision: 2, measure: { target: 8 } }, delta: { value: -4 } },
  });
  await expect(applyProposal({ ...pending, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'stale_context',
  });
  const audit = await applyProposal({
    ...pending,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: review.currentContextDigest,
  });
  await owner([
    {
      action: 'period.update',
      id: phaseId,
      expectedRevision: 2,
      values: { focus: 'Later phase edit' },
    },
  ]);
  await undoChange({ id: audit.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).objectives).toMatchObject([
    { revision: 3, measure: { target: 10 } },
  ]);
  expect((await loadWorkspace()).periods[0]?.focus).toBe('Later phase edit');
});
it('pins the full benchmark citation, hides withheld values and blocks a changed recording at apply', async () => {
  const attempt = (await loadWorkspace()).benchmarks[0]!.links.at(-1)!;
  const candidate = { benchmarkId: indoorPower.id, attemptId: attempt.attemptId };
  const page = await ownerObjectives({ ...q, candidate });
  const values: ObjectiveValues = {
    ...hillGap,
    title: 'Power test',
    source: page.candidate!,
    measure: { kind: 'measurable', unit: 'W', direction: 'higher', baseline: 210, target: 215 },
  };
  await owner([command(page, values)]);
  const { token } = await connect();
  const read = await objectivesForToken(token, q);
  expect(read.objectives).toEqual((await ownerObjectives(q)).objectives);
  for (const h of [
    null,
    { ...history, benchmarks: undefined },
    { ...history, benchmarks: { ...history.benchmarks, activityIds: [] } },
  ]) {
    const hidden = await objectivesForToken((await connect({}, h)).token, q);
    expect(hidden.objectives[0]).toMatchObject({
      evidenceStatus: 'withheld',
      delta: null,
      objective: { source: null, measure: { baseline: null } },
    });
    expect(JSON.stringify(hidden)).not.toContain(benchmarkActivityId);
  }
  const draft = {
    ...command(read, { ...values, title: 'Power on the trainer' }),
    action: 'objective.revise',
    expectedRevision: 1,
  };
  const pending = ref(await submitProposal(token, proposal(draft)));
  const reviewedContextDigest = (await reviewProposal(pending)).currentContextDigest;
  await transaction((tx) =>
    savePowerStream(tx, {
      activityId: benchmarkActivityId,
      localDate: '2025-12-16',
      startedAt: '2025-12-16T12:00:00.000Z',
      sampleSeconds: 1,
      watts: Array(2400).fill(230),
      lapIndex: Array.from({ length: 2400 }, (_, i) => (i < 720 ? 0 : i < 1920 ? 1 : 2)),
      distanceMeters: null,
    }),
  );
  expect((await ownerObjectives(q)).objectives[0]).toMatchObject({
    evidenceStatus: 'changed',
    objective: read.objectives[0]!.objective,
  });
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(
    applyProposal({ ...pending, reviewedContextDigest, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ status: 409 });
});
it('keeps the original source, review date and percentage target through race moves and phase conflicts', async () => {
  const page = await ownerObjectives({
    ...q,
    candidate: { workoutId: benchmarkWorkoutId, feedback: false },
  });
  const values = {
    ...hillGap,
    source: page.candidate!,
    race: { eventId, revision: 1, date: phase.endDate, title: 'Winter trail race' },
  };
  await owner([command(page, values)]);
  const previous = await ownerObjectives(q);
  await owner([
    { action: 'event.update', id: eventId, expectedRevision: 1, values: { date: '2027-02-07' } },
  ]);
  expect((await ownerObjectives(q)).objectives[0]).toMatchObject({
    evidenceStatus: 'changed',
    objective: values,
    delta: { value: -4 },
  });
  await expect(
    owner([{ ...command(previous, values), action: 'objective.revise', expectedRevision: 1 }]),
  ).rejects.toMatchObject({ code: 'stale_objective' });
  await expect(
    owner([
      { action: 'period.delete', id: phaseId, expectedRevision: 1 },
      { action: 'period.create', values: { ...phase, id: randomUUID() } },
    ]),
  ).rejects.toThrow(/original phase/);
  const fresh = await ownerObjectives(q);
  await owner([
    {
      action: 'objective.retire',
      id: objectiveId,
      expectedRevision: 1,
      expectedPhaseRevision: 1,
      phaseId,
      contextDigest: fresh.contextDigest,
    },
  ]);
  await owner([{ action: 'period.delete', id: phaseId, expectedRevision: 1 }]);
  expect((await loadWorkspace()).objectives[0]).toMatchObject({ status: 'retired', phaseId });
});
it('supports qualitative checks, revoked and expired proposals, and conflicting undo', async () => {
  const values: ObjectiveValues = {
    ...hillGap,
    measure: { kind: 'qualitative', check: 'Same effort at the finish' },
  };
  for (const revoke of [true, false]) {
    const { token, grant } = await connect();
    const pending = ref(
      await submitProposal(token, proposal(command(await objectivesForToken(token, q), values))),
    );
    if (revoke) await revokeGrant({ id: grant.id });
    else
      await connection()`update host.grants set expires_at=now()-interval '1 minute' where id=${grant.id}`;
    expect((await reviewProposal(pending)).applicability).toBe(revoke ? 'revoked' : 'expired');
    await expect(objectivesForToken(token, q)).rejects.toMatchObject({ status: 401 });
  }
  const saved = await owner([command(await ownerObjectives(q), values)]);
  const page = await ownerObjectives(q);
  expect(page.objectives[0]?.evidenceStatus).toBe('qualitative');
  await owner([
    {
      ...command(page, { ...hillGap, measure: { ...hillGap.measure, baseline: null } }),
      action: 'objective.revise',
      expectedRevision: 1,
    },
  ]);
  await expect(undoChange({ id: saved.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    status: 409,
  });
  expect((await ownerObjectives(q)).objectives[0]?.evidenceStatus).toBe('awaiting-measurement');
});
it('pins the exact protocol version across replacement and rejects invented baselines', async () => {
  const b = (await loadWorkspace()).benchmarks[0]!;
  const candidate = { benchmarkId: b.id, attemptId: b.links.at(-1)!.attemptId };
  const page = await ownerObjectives({ ...q, candidate });
  const source = page.candidate!;
  const values: ObjectiveValues = {
    ...hillGap,
    source,
    measure: { kind: 'measurable', unit: 'W', direction: 'higher', baseline: 210, target: 215 },
  };
  await expect(
    owner([command(page, { ...values, source: { ...source, title: 'Wrong test' } })]),
  ).rejects.toMatchObject({ code: 'stale_objective' });
  await owner([command(page, values)]);
  const replacement = {
    metric: 'averagePower',
    timing: 'elapsed',
    direction: 'higher',
    unit: 'W',
    durationSeconds: 1800,
  } as const;
  await owner([
    {
      action: 'benchmark.revise',
      id: b.id,
      expectedRevision: b.revision,
      protocol: replacement,
    },
  ]);
  const changed = await ownerObjectives(q);
  expect(changed.objectives[0]).toMatchObject({
    evidenceStatus: 'changed',
    objective: {
      source: { ref: { protocolVersion: 2 }, protocol: { durationSeconds: 1200 } },
      measure: { baseline: 210, target: 215 },
    },
  });
  const { token } = await connect();
  const scoped = await objectivesForToken(token, q);
  expect(scoped.objectives).toEqual(changed.objectives);
  await expect(
    owner([{ ...command(changed, values), action: 'objective.revise', expectedRevision: 1 }]),
  ).rejects.toMatchObject({ code: 'stale_objective' });

  const retire = {
    action: 'objective.retire',
    id: objectiveId,
    phaseId,
    expectedRevision: 1,
    expectedPhaseRevision: scoped.phaseRevision,
    contextDigest: scoped.contextDigest,
  };
  const pending = ref(await submitProposal(token, proposal(retire)));
  const reviewedContextDigest = (await reviewProposal(pending)).currentContextDigest;
  await owner([
    {
      action: 'benchmark.revise',
      id: b.id,
      expectedRevision: b.revision + 1,
      protocol: { ...replacement, durationSeconds: 2400 },
    },
  ]);
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(
    applyProposal({ ...pending, reviewedContextDigest, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ status: 409 });
  expect(scoped.objectives[0]?.eligibility).toContain('Protocol changed from v2 to v3');
  expect((await ownerObjectives(q)).objectives[0]?.eligibility).toContain('v2 to v4');
});
it('keeps a reported 12% baseline and 8% target when a linked recording changes under the same ID', async () => {
  const candidate = { workoutId: benchmarkWorkoutId, feedback: false };
  const page = await ownerObjectives({ ...q, candidate });
  await owner([command(page, { ...hillGap, source: page.candidate! })]);
  const old = await ownerObjectives(q);
  const a = (await loadWorkspace()).activities.find((a) => a.id === benchmarkActivityId)!;
  await transaction((tx) =>
    recordsRepository.save(
      'activity',
      { ...a, revision: a.revision + 1, distanceMeters: 9000 },
      tx,
    ),
  );
  const next = await ownerObjectives(q);
  expect(next.objectives[0]).toMatchObject({
    objective: { measure: { baseline: 12, target: 8 } },
    delta: { value: -4 },
    evidenceStatus: 'changed',
  });
  expect(next.objectives[0]?.objective).toEqual(old.objectives[0]?.objective);
  const hidden = await objectivesForToken(
    (await connect({}, { ...history, categories: ['training'], benchmarks: undefined })).token,
    q,
  );
  expect(hidden.objectives[0]?.evidenceStatus).toBe('withheld');
  expect(JSON.stringify(hidden)).not.toContain(benchmarkActivityId);
  await expect(
    owner([
      {
        ...command(next, { ...hillGap, source: page.candidate! }),
        action: 'objective.revise',
        expectedRevision: 1,
      },
    ]),
  ).rejects.toMatchObject({ code: 'stale_objective' });
});
it.each(['activity', 'power stream'])(
  'rechecks a corrected %s even while the supporting workout remains partial',
  async (correction) => {
    const candidate = { workoutId: benchmarkWorkoutId, feedback: false };
    const selected = await ownerObjectives({ ...q, candidate });
    await owner([command(selected, { ...hillGap, source: selected.candidate! })]);
    const activity = (await loadWorkspace()).activities.find((a) => a.id === benchmarkActivityId)!;
    const partial = { ...activity, revision: activity.revision + 1, trainerPartial: true };
    await transaction((tx) => recordsRepository.save('activity', partial, tx));
    const { token } = await connect();
    const page = await objectivesForToken(token, q);
    expect(page.objectives[0]?.eligibility).toContain('Partial workout');
    const retirement = {
      action: 'objective.retire',
      phaseId,
      id: objectiveId,
      expectedPhaseRevision: page.phaseRevision,
      expectedRevision: 1,
      contextDigest: page.contextDigest,
    };
    const pending = ref(await submitProposal(token, proposal(retirement)));
    const reviewedContextDigest = (await reviewProposal(pending)).currentContextDigest;
    await transaction(async (tx) => {
      if (correction === 'activity') {
        await recordsRepository.save(
          'activity',
          { ...partial, revision: partial.revision + 1, distanceMeters: 9500 },
          tx,
        );
      } else {
        await savePowerStream(tx, {
          activityId: partial.id,
          localDate: partial.localDate,
          startedAt: partial.startedAt,
          sampleSeconds: 1,
          watts: Array(2400).fill(230),
          lapIndex: null,
          distanceMeters: null,
        });
      }
    });
    const next = await objectivesForToken(token, q);
    expect(next.objectives).toEqual(page.objectives);
    expect(next.contextDigest).not.toBe(page.contextDigest);
    expect((await reviewProposal(pending)).applicability).toBe('conflict');
    await expect(
      applyProposal({ ...pending, reviewedContextDigest, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await ownerObjectives(q)).objectives[0]?.objective.status).toBe('active');
  },
);
it('requires feedback access, withholds private notes and never infers a baseline from skipped work', async () => {
  const workoutId = randomUUID(),
    date = '2025-12-01',
    candidate = { workoutId, feedback: true };
  await owner([
    {
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Climb',
        sport: 'running',
        durationSeconds: 600,
        schedule: { kind: 'independent', date },
      },
    },
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: {
        performedDate: date,
        status: 'completed',
        feedback: { feeling: 'hard', limiterNote: 'Hidden private note' },
      },
    },
  ]);
  const page = await ownerObjectives({ ...q, candidate });
  await owner([
    command(page, {
      ...hillGap,
      source: page.candidate!,
      measure: { ...hillGap.measure, baseline: null },
    }),
  ]);
  const limited = await connect();
  expect((await objectivesForToken(limited.token, q)).objectives[0]?.evidenceStatus).toBe(
    'withheld',
  );
  await expect(objectivesForToken(limited.token, { ...q, candidate })).rejects.toMatchObject({
    status: 403,
  });
  const full = await connect({}, { ...history, includeFollowUp: true });
  const authorized = await objectivesForToken(full.token, q);
  expect(authorized.objectives[0]).toMatchObject({
    evidenceStatus: 'awaiting-measurement',
    delta: null,
  });
  expect(JSON.stringify(authorized)).not.toContain('Hidden private note');
  await owner([
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: { performedDate: date, status: 'skipped' },
    },
  ]);
  const changed = await ownerObjectives(q);
  expect(changed.objectives[0]).toMatchObject({ evidenceStatus: 'changed', delta: null });
  expect(changed.objectives[0]?.eligibility).toContain('Skipped');
  await expect(
    ownerObjectives({ ...q, candidate: { workoutId, feedback: false } }),
  ).rejects.toMatchObject({ status: 403 });
});
it('rejects concurrent edits, keeps copies empty and stops an outstanding retirement if the plan is unscheduled', async () => {
  const { token } = await connect();
  const draft = ref(
    await submitProposal(token, proposal(command(await objectivesForToken(token, q)))),
  );
  const audit = await applyProposal({
    ...draft,
    idempotencyKey: randomUUID(),
    reviewedContextDigest: (await reviewProposal(draft)).currentContextDigest,
  });
  expect(audit.changes).toMatchObject([{ entity: 'objective' }]);
  const fresh = await ownerObjectives(q);
  const stale = {
    ...command(fresh, { ...hillGap, title: 'Even pace' }),
    action: 'objective.revise' as const,
    expectedRevision: 1,
  };
  await owner([stale]);
  await expect(owner([stale])).rejects.toMatchObject({ code: 'stale_objective' });
  await expect(
    owner([{ ...stale, contextDigest: (await ownerObjectives(q)).contextDigest }]),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  const copy = await owner([
    {
      action: 'plan.duplicate',
      id: planId,
      expectedRevision: 1,
      values: { title: 'Next block', startDate: null },
    },
  ]);
  expect(copy.changes.map((c) => c.entity)).toEqual(['plan']);
  const contextDigest = (await objectivesForToken(token, q)).contextDigest;
  const retire = {
    action: 'objective.retire',
    id: objectiveId,
    expectedRevision: 2,
    phaseId,
    expectedPhaseRevision: 1,
    contextDigest,
  };
  const pending = ref(await submitProposal(token, proposal(retire)));
  expect((await reviewProposal(pending)).objective?.after.objective.status).toBe('retired');
  await owner([
    { action: 'plan.update', id: planId, expectedRevision: 1, values: { startDate: null } },
  ]);
  expect((await reviewProposal(pending)).applicability).toBe('conflict');
  await expect(objectivesForToken(token, q)).rejects.toMatchObject({ status: 403 });
  expect((await loadWorkspace()).objectives).toMatchObject([
    { phaseId, status: 'active', revision: 2 },
  ]);
});
