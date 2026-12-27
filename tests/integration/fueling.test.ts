import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { emptyRaceNutrition, type CommandInput } from '@athlete-panel/contracts';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import { readFueling } from '../../plugins/race-analysis/public/server';
import { fuelingForToken } from '../../plugins/agent-bridge/public/server';
import { pendingRaces } from '../../plugins/agent-bridge/workspace-lists';
import {
  createGrant,
  contextForToken,
  applyProposal,
  reviewProposal,
  submitProposal,
  rejectProposal,
  preflightProposal,
  revokeGrant,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { ownerConditions, saveConditions } from '../../plugins/activity-records/effort-conditions';
import { todayInTimeZone, addDays } from '../../plugins/training/public/shared';

const raceId = randomUUID(),
  workoutId = randomUUID(),
  logId = randomUUID(),
  productId = randomUUID(),
  past = randomUUID();
const today = todayInTimeZone('UTC'),
  date = addDays(today, -10),
  next = addDays(today, 5),
  raceDate = addDays(today, 20);
const mix = {
  id: productId,
  name: 'Citrus',
  kind: 'drink',
  carbohydrateGrams: 25,
  fluidMillilitres: 250,
  sodiumMilligrams: 110,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'untested',
} as const;
const trial = { productId, servings: 2.5, waterMillilitres: 125, durationSeconds: 6000 };
const owner = (...commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const planning = {
  from: today,
  to: raceDate,
  includeNotes: true,
  includeRehearsals: true,
  raceIds: [raceId],
};
const history = {
  from: date,
  to: today,
  categories: ['training'],
  weekStartsOn: 1,
  includeNotes: false,
  includeFollowUp: true,
};
const races = { from: date, to: today, raceIds: [past], read: true };
const grant = (h: object | null = history, p: object | null = planning) =>
  createGrant({ version: 2, label: 'Practice', history: h, planning: p });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves`;
  await owner(
    {
      action: 'profile.set',
      expectedRevision: null,
      values: {
        displayName: 'Synthetic owner',
        timezone: 'UTC',
        nutrition: { products: [mix], carryCapacityMillilitres: null, preferences: '' },
      },
    },
    {
      action: 'event.create',
      values: { id: raceId, kind: 'race', title: 'Cedar', date: raceDate },
    },
    { action: 'event.create', values: { id: past, kind: 'race', title: 'Fern', date } },
    {
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Ridge loop',
        sport: 'running',
        schedule: { kind: 'independent', date },
      },
    },
  );
  await owner(
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: {
        status: 'completed',
        performedDate: date,
        durationSeconds: 6000,
        feedback: { limiters: ['heat'], limiterNote: 'private note' },
      },
    },
    {
      action: 'rehearsal.create',
      values: {
        id: logId,
        eventId: raceId,
        workoutId,
        items: [
          {
            productName: mix.name,
            plannedServings: 3,
            takenServings: 2,
            carbohydrateGrams: 25,
            fluidMillilitres: 250,
            sodiumMilligrams: 110,
          },
        ],
        extraFluidMillilitres: 250,
        stomach: 'comfortable',
        conditions: 'private conditions',
        lesson: 'private lesson',
      },
    },
    {
      action: 'raceReview.create',
      values: {
        eventId: past,
        raceDate: date,
        planned: null,
        outcome: 'finished',
        startedAt: '23:30',
        finishedAt: { dayOffset: 1, time: '01:10' },
        extraFluidMillilitres: 750,
        stomach: 'mild',
        limiters: ['fueling'],
        extraFuel: {
          productName: 'Bar',
          takenServings: 2,
          carbohydrateGrams: 25,
          fluidMillilitres: 0,
          sodiumMilligrams: null,
        },
      },
    },
  );
});
it('matches owner rates, keeps a changed product out of the snapshot and denies missing grants', async () => {
  const { token, grant: g } = await grant();
  const own = await readSnapshot((tx) => readFueling(tx, { raceId }, null));
  const page = await fuelingForToken(token, { raceId });
  expect(page.sessions).toHaveLength(1);
  expect(page.sessions[0].reported).toEqual(own.sessions.find((s) => s.id === logId)?.reported);
  expect(page.sessions[0]).toMatchObject({
    planned: { carbohydrate: { perHour: 45 } },
    reported: { carbohydrate: { perHour: 30 }, fluid: { perHour: 450 } },
    feedback: { stomach: 'comfortable', limiters: ['heat'] },
  });
  expect(JSON.stringify(page)).not.toContain('private');
  expect(page.sessions[0].conditions).toBeUndefined();
  expect(await connection()`select * from agent_bridge.planning_reads`).toHaveLength(0);
  expect(JSON.stringify((await contextForToken(token)).context.rehearsals)).not.toContain(
    'private',
  );
  await owner({
    action: 'profile.set',
    expectedRevision: 1,
    values: {
      nutrition: {
        products: [{ ...mix, carbohydrateGrams: 60, sodiumMilligrams: 333 }],
        carryCapacityMillilitres: null,
        preferences: '',
      },
    },
  });
  expect((await fuelingForToken(token, { raceId })).sessions[0].reported).toEqual(
    page.sessions[0].reported,
  );
  await expect(fuelingForToken(token, { raceId: past })).rejects.toMatchObject({
    code: 'forbidden',
  });
  for (const p of [null, { ...planning, includeRehearsals: false }]) {
    const other = await grant(history, p);
    await expect(fuelingForToken(other.token, { raceId })).rejects.toMatchObject({
      code: 'forbidden',
    });
  }
  const narrow = await grant({ ...history, includeFollowUp: false });
  expect((await fuelingForToken(narrow.token, { raceId })).sessions[0].feedback).toBeUndefined();
  expect((await contextForToken(narrow.token)).context.rehearsals?.[0].stomach).toBeNull();
  const short = await grant({ ...history, from: today });
  expect((await fuelingForToken(short.token, { raceId })).sessions).toEqual([]);
  await revokeGrant({ id: g.id });
  await expect(fuelingForToken(token, { raceId })).rejects.toMatchObject({ code: 'invalid_grant' });
});
it('checks overnight selections and keeps race intake, duration, weather, and symptoms independent', async () => {
  const read = async (rights: object) =>
    fuelingForToken((await grant({ ...history, raceHistory: { ...races, ...rights } })).token, {
      raceId,
    });
  const raceIntake = { read: true },
    raceResults = { read: true },
    raceFeedback = { read: true };
  expect((await read({ raceResults })).sessions).toHaveLength(1);
  expect((await read({ raceIntake, to: date })).sessions).toHaveLength(1);
  const result = (await read({ raceIntake })).sessions.find((s) => s.source === 'review')!;
  expect(result.feedback).toBeUndefined();
  expect(result.durationSeconds).toBeNull();
  expect(result.reported?.fluid).toMatchObject({ total: 750, perHour: null });
  const all = await read({ raceIntake, raceResults, raceFeedback });
  expect(all.sessions.find((s) => s.source === 'review')).toMatchObject({
    durationSeconds: 6000,
    timeSource: 'review clocks',
    reported: { fluid: { perHour: 450 } },
    feedback: { stomach: 'mild' },
  });
  const only = await grant({ ...history, raceHistory: { ...races, raceIntake } }, null);
  expect(
    (await fuelingForToken(only.token, { raceId: past })).sessions.map((s) => s.parentId),
  ).toEqual([past]);
  await expect(fuelingForToken(only.token, { raceId: past, trial })).rejects.toMatchObject({
    code: 'forbidden',
  });
});
async function proposal(token: string) {
  const page = await fuelingForToken(token, { raceId, trial });
  expect(page.trial?.intake.carbohydrate.perHour).toBe(37.5);
  expect(page.trial?.status).toBe('untested');
  const payload = {
    idempotencyKey: randomUUID(),
    contextDigest: (await contextForToken(token)).contextDigest,
    summary: 'Try the mix',
    fuelingEvidence: page.fuelingEvidence,
    commands: [
      {
        action: 'workout.create',
        values: {
          title: 'Fueling rehearsal',
          notes: page.trial!.instruction,
          sport: 'running',
          durationSeconds: 6000,
          schedule: { kind: 'independent', date: next },
        },
      },
    ],
  };
  return payload;
}
it('reviews one trial, rejects without edits, then applies and undoes only the workout', async () => {
  const { token } = await grant();
  const before = await loadWorkspace();
  const body = await proposal(token);
  expect(await preflightProposal(token, body)).toMatchObject({
    status: 'checked',
    fueling: { trial: { status: 'untested' } },
  });
  const { id, digest } = await submitProposal(token, body);
  const review = await reviewProposal({ id, digest });
  expect(review).toMatchObject({
    applicability: 'ready',
    fueling: { trial: { status: 'untested' } },
  });
  expect(await pendingRaces({ raceIds: [raceId] })).toContainEqual({
    raceId,
    kind: 'rehearsal',
    proposalId: id,
  });
  await expect(applyProposal({ id, digest, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  await rejectProposal({ id });
  expect(await loadWorkspace()).toEqual(before);
  const second = await submitProposal(token, { ...body, idempotencyKey: randomUUID() });
  const confirmed = { id: second.id, digest: second.digest };
  const approval = await reviewProposal(confirmed);
  const applied = await applyProposal({
    ...confirmed,
    confirmedFueling: true,
    reviewedContextDigest: approval.currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  const after = await loadWorkspace();
  expect(after.workouts).toHaveLength(2);
  expect(after.profile).toEqual(before.profile);
  expect(after.rehearsals).toEqual(before.rehearsals);
  expect(after.racePlans).toEqual(before.racePlans);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).workouts).toEqual(before.workouts);
});
it('refuses owner logging, deleting and settings, including a mixed command, then blocks stale evidence', async () => {
  const { token } = await grant();
  const body = await proposal(token);
  for (const command of [
    { action: 'rehearsal.delete', id: logId, expectedRevision: 1 },
    { action: 'rehearsal.create', values: (await loadWorkspace()).rehearsals[0] },
    { action: 'nutrition.update', expectedRevision: 1, values: { preferences: 'Try it' } },
  ]) {
    await expect(submitProposal(token, { ...body, commands: [command] })).rejects.toThrow();
    await expect(
      submitProposal(token, { ...body, commands: [...body.commands, command] }),
    ).rejects.toThrow();
  }
  const { id, digest } = await submitProposal(token, body);
  const first = await reviewProposal({ id, digest });
  await owner({
    action: 'rehearsal.update',
    id: logId,
    expectedRevision: 1,
    values: { extraFluidMillilitres: 300 },
  });
  expect(await reviewProposal({ id, digest })).toMatchObject({ applicability: 'conflict' });
  await expect(
    applyProposal({
      id,
      digest,
      confirmedFueling: true,
      reviewedContextDigest: first.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow();
  expect((await loadWorkspace()).workouts).toHaveLength(1);
});
it('replays scoped conditions and refuses a changed report or expired approval', async () => {
  const { token, grant: g } = await grant({
    ...history,
    conditions: { read: true, propose: false },
  });
  const target = { kind: 'workout', id: workoutId };
  const actor = { actor: 'owner' } as const;
  const { contextDigest } = await ownerConditions(target, actor);
  await saveConditions(
    {
      target,
      source: 'report',
      values: { temperature: { value: 26, unit: 'C' }, coverage: { kind: 'effort' } },
      contextDigest,
      idempotencyKey: randomUUID(),
    },
    actor,
  );
  const warm = await fuelingForToken(token, { raceId, temperature: 'warm' });
  expect(warm.included).toBe(1);
  expect(warm.observation).toContain('Too few');
  const { id, digest } = await submitProposal(token, await proposal(token));
  const saved = await ownerConditions(target, actor);
  await saveConditions(
    {
      target,
      source: 'report',
      values: { temperature: { value: 17, unit: 'C' }, coverage: { kind: 'effort' } },
      contextDigest: saved.contextDigest,
      idempotencyKey: randomUUID(),
    },
    actor,
  );
  expect(await reviewProposal({ id, digest })).toMatchObject({ applicability: 'conflict' });
  await connection()`update host.grants set expires_at=now() where id=${g.id}`;
  await expect(fuelingForToken(token, { raceId })).rejects.toMatchObject({ code: 'invalid_grant' });
});
it('requires a separate nutrition plan for the selected race', async () => {
  const { token } = await grant();
  const { fuelingEvidence } = await fuelingForToken(token, { raceId });
  const plan = {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      courseId: null,
      briefing: '',
      pacing: [],
      nutrition: {
        ...emptyRaceNutrition,
        schedule: [{ productId, servings: 1, everyMinutes: 30 }],
      },
    },
  };
  const { id, digest } = await submitProposal(token, {
    commands: [plan],
    fuelingEvidence,
    summary: 'Practice plan',
    contextDigest: (await contextForToken(token)).contextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(await reviewProposal({ id, digest })).toMatchObject({
    applicability: 'ready',
    fueling: { raceId },
  });
});

import { insertClimb } from '../support/activity-comparisons';

it('compares only shared recordings through the common equal time calculation without sensors', async () => {
  const ids = [randomUUID(), randomUUID()];
  for (const [i, activityId] of ids.entries()) {
    const day = addDays(today, -i - 1),
      id = randomUUID();
    await transaction((tx) => insertClimb(tx, i, day, activityId));
    await owner({
      action: 'workout.create',
      values: {
        id,
        title: 'Practice ride',
        sport: 'cycling',
        schedule: { kind: 'independent', date: day },
      },
    });
    await owner(
      { action: 'workout.link', id, expectedRevision: 1, activityId },
      {
        action: 'rehearsal.create',
        values: {
          eventId: raceId,
          workoutId: id,
          items: [],
          extraFluidMillilitres: 100,
          stomach: null,
          conditions: '',
          lesson: '',
        },
      },
    );
  }
  const h = { ...history, categories: ['training', 'activities'] };
  const read = async (rights: object) => fuelingForToken((await grant(rights)).token, { raceId });
  expect((await read(history)).sessions[0].durationSeconds).toBeNull();
  expect((await read(h)).performance).toBeUndefined();
  const shared = await read({ ...h, activityComparisons: { recordings: 'all', sensors: [] } });
  expect(shared.performance?.evidence.query).toMatchObject({
    method: 'equal time',
    metric: 'distance',
    length: 570,
    sensors: [],
  });
  expect(JSON.stringify(shared)).not.toMatch(
    /private-source|averagePowerWatts|averageHeartRateBpm/,
  );
});

it('blocks withdrawn approval and preserves a later owner edit on undo', async () => {
  const first = await grant();
  const pending = await submitProposal(first.token, await proposal(first.token));
  await revokeGrant({ id: first.grant.id });
  await expect(
    applyProposal({
      id: pending.id,
      digest: pending.digest,
      confirmedFueling: true,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow();
  const { token } = await grant();
  const { id, digest } = await submitProposal(token, await proposal(token));
  const review = await reviewProposal({ id, digest });
  const applied = await applyProposal({
    id,
    digest,
    confirmedFueling: true,
    reviewedContextDigest: review.currentContextDigest,
    idempotencyKey: randomUUID(),
  });
  const workout = (await loadWorkspace()).workouts.find((w) => w.title === 'Fueling rehearsal')!;
  await owner({
    action: 'workout.update',
    id: workout.id,
    expectedRevision: workout.revision,
    values: { title: 'Owner revision' },
  });
  await expect(undoChange({ id: applied.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
  expect((await loadWorkspace()).workouts.some((w) => w.title === 'Owner revision')).toBe(true);
});

it('respects both aliases of an overnight manual race, the saved time source and the shared window', async () => {
  const sql = connection();
  const link = {
    id: randomUUID(),
    eventId: past,
    activityId: workoutId,
    revision: 1,
    date,
    title: 'Private race',
    activityRevision: 2,
    provider: 'manual',
    route: null,
    recording: 'Recorded',
  };
  await sql`insert into training.records(kind,id,revision,data) values('raceLink',${link.id},1,${sql.json(link)})`;
  const target = { kind: 'workout', id: workoutId },
    actor = { actor: 'owner' } as const;
  await saveConditions(
    {
      target,
      source: 'report',
      values: { temperature: { value: 26, unit: 'C' }, coverage: { kind: 'effort' } },
      contextDigest: (await ownerConditions(target, actor)).contextDigest,
      idempotencyKey: randomUUID(),
    },
    actor,
  );
  const h = {
    ...history,
    conditions: { read: true, propose: false },
    categories: ['training', 'activities'],
  };
  const raceHistory = { ...races, raceIntake: { read: true } };
  const read = async (granted: object) => fuelingForToken((await grant(granted)).token, { raceId });
  for (const partial of [h, { ...h, raceHistory: { ...raceHistory, to: date } }]) {
    const page = await read(partial);
    expect(page.sessions).toHaveLength(1);
    expect(page.sessions[0].conditions).toBeUndefined();
    expect(page.sessions[0].reported?.fluid.perHour).toBe(450);
  }
  const page = await read({ ...h, raceHistory });
  expect(page.sessions).toHaveLength(2);
  expect(page.included).toBe(1);
  for (const row of page.sessions) {
    expect(row.conditions?.startedAt).toBeNull();
    expect(row.conditions?.observations[0]?.values.temperature?.value).toBe(26);
  }
  expect(JSON.stringify(page)).not.toMatch(/T23:30|T01:10|clockSource|Private race/);
});
