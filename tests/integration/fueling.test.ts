import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { activitySchema, emptyRaceNutrition, type CommandInput } from '@athlete-panel/contracts';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import { readFueling } from '../../plugins/race-analysis/public/server';
import { fuelingForToken } from '../../plugins/agent-bridge/public/server';
import { pendingRaces } from '../../plugins/agent-bridge/workspace-lists';
import {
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
import { bindRecording } from '../../plugins/activity-records/public/server';
import { RecordingBuilder } from '../../plugins/race-analysis/recording-data';
import { reviewActivity } from '../../plugins/race-analysis/race-review';
import { insertClimb } from '../support/activity-comparisons';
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
const races = { from: date, to: today, raceIds: [past] };
const grant = (options: Parameters<typeof pairAgent>[0] = {}) =>
  pairAgent({
    label: 'Practice',
    races: [raceId],
    pastRaces: { from: today, to: today, raceIds: 'all' },
    ...options,
  });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves,activity_records.race_recordings,activity_records.recording_data`;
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
  expect(page.sessions[0].lesson).toBe('private lesson');
  expect(page.sessions[0].conditions?.target).toMatchObject({ kind: 'workout', id: workoutId });
  expect(await connection()`select * from agent_bridge.planning_reads`).toHaveLength(0);
  expect(JSON.stringify((await contextForToken(token)).context.rehearsals)).toContain('private');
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
  for (const other of [await pairAgent({ role: 'Plan' }), await pairAgent()]) {
    await expect(fuelingForToken(other.token, { raceId })).rejects.toMatchObject({
      code: 'forbidden',
    });
  }
  const short = await grant({ workoutDates: { from: today, to: today } });
  expect((await fuelingForToken(short.token, { raceId })).sessions).toEqual([]);
  await revokeGrant({ id: g.id });
  await expect(fuelingForToken(token, { raceId })).rejects.toMatchObject({ code: 'invalid_grant' });
});
it('shares overnight race intake, duration, weather, and symptoms only when both days are approved', async () => {
  const clipped = await grant({ pastRaces: { ...races, to: date } });
  expect((await fuelingForToken(clipped.token, { raceId })).sessions).toHaveLength(1);
  const all = await fuelingForToken((await grant({ pastRaces: races })).token, { raceId });
  expect(all.sessions.find((s) => s.source === 'review')).toMatchObject({
    durationSeconds: 6000,
    timeSource: 'review clocks',
    reported: { fluid: { perHour: 450 } },
    feedback: { stomach: 'mild' },
  });
  const only = await pairAgent({ pastRaces: races });
  expect(
    (await fuelingForToken(only.token, { raceId: past })).sessions.map((s) => s.parentId),
  ).toEqual([past]);
  await expect(fuelingForToken(only.token, { raceId: past, trial })).rejects.toMatchObject({
    code: 'forbidden',
  });
});
it('keeps scheduled and performed days within workout dates on both rehearsal reads', async () => {
  const { token } = await grant({ workoutDates: { from: date, to: date } });
  const page = await fuelingForToken(token, { raceId });
  expect(page.sessions).toHaveLength(1);
  expect(page.sessions[0].feedback?.stomach).toBe('comfortable');
  expect((await contextForToken(token)).context.rehearsals).toMatchObject([
    { stomach: 'comfortable' },
  ]);
  // The athlete trained a day earlier than planned. Only one side is shared.
  await connection()`update training.records set data=jsonb_set(data,'{schedule,date}',to_jsonb(${addDays(date, 1)}::text)) where id=${workoutId}`;
  expect((await contextForToken(token)).context.rehearsals).toEqual([]);
  expect((await fuelingForToken(token, { raceId })).sessions).toEqual([]);
  await expect(fuelingForToken(token, { raceId, focusId: logId })).rejects.toMatchObject({
    status: 403,
  });
  const wider = await grant({ workoutDates: { from: date, to: today } });
  expect((await fuelingForToken(wider.token, { raceId })).sessions[0]?.feedback?.stomach).toBe(
    'comfortable',
  );
  expect(
    (await contextForToken(wider.token, { from: today, to: today })).context.rehearsals,
  ).toEqual([]);
});
it('uses only shared manual race links for dated fueling duration, independently of rehearsal selection', async () => {
  await linkRace(workoutId, 'manual');
  const { token } = await pairAgent({ pastRaces: races, workoutDates: { from: date, to: today } });
  const review = async () => (await fuelingForToken(token, { raceId: past })).sessions;
  expect(await review()).toMatchObject([{ source: 'review', durationSeconds: 6000 }]);
  await connection()`update training.records set data=jsonb_set(data,'{schedule,date}',to_jsonb(${addDays(date, -1)}::text)) where id=${workoutId}`;
  expect(await review()).toMatchObject([
    { source: 'review', durationSeconds: 6000, timeSource: 'review clocks' },
  ]);
});
it('keeps a trial within explicit workout dates even with the future race selected', async () => {
  const { token } = await grant({ workoutDates: { from: date, to: today } });
  const body = await proposal(token);
  await expect(preflightProposal(token, body)).rejects.toMatchObject({ status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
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
  const outcomeEvidence = {
    query: { version: 1, phaseId: randomUUID(), objectiveId: randomUUID(), objectiveRevision: 1 },
    basisDigest: 'a'.repeat(64),
    digest: 'b'.repeat(64),
  };
  await expect(preflightProposal(token, { ...body, outcomeEvidence })).rejects.toMatchObject({
    code: 'invalid_trial',
  });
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
  const { token, grant: g } = await grant();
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

async function rehearsalRides() {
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
}

it('compares only shared recordings through the common equal time calculation without sensors', async () => {
  await rehearsalRides();
  const shared = await fuelingForToken((await grant()).token, { raceId });
  expect(shared.sessions[0].timeSource).toBe('recording');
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

it('keeps linked times for the demo owner while withholding private analysis and denying agent reads', async () => {
  await rehearsalRides();
  const { token } = await grant();
  const own = () => readSnapshot((tx) => readFueling(tx, { raceId }, null));
  const before = await own();
  expect(before.performance).toBeDefined();
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  try {
    const demo = await own();
    expect(demo.sessions[0].durationSeconds).toBeGreaterThan(0);
    expect(demo.sessions[0].timeSource).toBe('recording');
    expect(demo.sessions[0].reported).toEqual(before.sessions[0].reported);
    expect(demo.sessions.find((s) => s.id === logId)?.timeSource).toBe('completion');
    expect(demo.sessions.every((s) => !s.conditions)).toBe(true);
    expect(demo.performance).toBeUndefined();
    await expect(fuelingForToken(token, { raceId })).rejects.toMatchObject({ status: 401 });
  } finally {
    vi.unstubAllEnvs();
  }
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

async function linkRace(activityId: string, provider: 'manual' | 'igpsport', sampleId?: string) {
  const sql = connection();
  const link = {
    id: randomUUID(),
    eventId: past,
    activityId,
    revision: 1,
    date,
    title: 'Private race',
    activityRevision: provider === 'manual' ? 2 : 1,
    provider,
    ...(sampleId && { sampleId }),
    route: null,
    recording: 'Recorded',
  };
  await sql`insert into training.records(kind,id,revision,data) values('raceLink',${link.id},1,${sql.json(link)})`;
  return link.id;
}

async function watch(id: string, elapsedSeconds: number, revision = 1) {
  const sql = connection();
  const activity = activitySchema.parse({
    id,
    revision,
    provider: 'igpsport',
    externalId: 'private-source-' + id,
    title: 'Private watch',
    sport: 'running',
    localDate: date,
    dateSource: 'provider',
    startedAt: date + 'T23:30:00Z',
    durationSeconds: 1200,
    elapsedSeconds,
    distanceMeters: 5000,
    elevationMeters: 100,
    averageHeartRateBpm: 142,
  });
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${id},${revision},${sql.json(activity)})
    on conflict(kind,id) do update set data=excluded.data, revision=excluded.revision`;
  return activity;
}

async function withoutFinish() {
  const review = (await loadWorkspace()).raceReviews[0]!;
  await owner({
    action: 'raceReview.update',
    id: review.id,
    expectedRevision: review.revision,
    values: { finishedAt: null, officialSeconds: 5900 },
  });
  return review.id;
}

it('bounds a linked recording before projecting race intake, even without a shared recording or finish clock', async () => {
  const id = randomUUID(),
    reviewId = await withoutFinish();
  await watch(id, 6000);
  const linkId = await linkRace(id, 'igpsport');
  const selected = [randomUUID(), randomUUID()];
  for (const other of selected) await watch(other, 1200);
  const limited = selected.map((id) => ({ id, sensors: [] }));
  for (const recordings of ['all', limited] as const) {
    {
      const { token } = await grant({ recordings, pastRaces: { ...races, to: date } });
      const page = await fuelingForToken(token, { raceId });
      expect(page.sessions.map((s) => s.id)).toEqual([logId]);
      expect(page.excluded).toBe(0);
      expect(await fuelingForToken(token, { raceId: past })).toMatchObject({
        sessions: [],
        focusId: null,
      });
      await expect(fuelingForToken(token, { raceId, focusId: reviewId })).rejects.toMatchObject({
        code: 'forbidden',
      });
    }
    const { token } = await pairAgent({ recordings, pastRaces: races });
    const page = await fuelingForToken(token, { raceId: past });
    expect(page.sessions[0]).toMatchObject({
      durationSeconds: 5900,
      timeSource: 'official',
      reported: { fluid: { total: 750, perHour: (750 * 3600) / 5900 } },
      feedback: { stomach: 'mild' },
    });
    for (const hidden of [id, linkId, 'Private watch', 'averageHeartRateBpm'])
      expect(JSON.stringify(page)).not.toContain(hidden);
  }
});

it('revalidates the recording window at review and apply when a private finish moves overnight', async () => {
  const id = randomUUID();
  await withoutFinish();
  await watch(id, 1200);
  await linkRace(id, 'igpsport');
  const { token } = await grant({ pastRaces: { ...races, to: date } });
  const body = await proposal(token);
  const pending = await submitProposal(token, body);
  const ref = { id: pending.id, digest: pending.digest };
  const first = await reviewProposal(ref);
  expect(first.fueling?.sessions).toHaveLength(2);
  expect(JSON.stringify(first.fueling)).not.toContain(id);
  await watch(id, 6000, 2);
  expect((await fuelingForToken(token, { raceId })).sessions.map((s) => s.id)).toEqual([logId]);
  expect(await reviewProposal(ref)).toMatchObject({ applicability: 'conflict' });
  await expect(
    applyProposal({
      ...ref,
      confirmedFueling: true,
      reviewedContextDigest: first.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow();
  expect((await loadWorkspace()).workouts).toHaveLength(1);
});

it('bounds a saved watch snapshot and the first and last track timestamps without sharing their details', async () => {
  const sql = connection();
  const reviewId = await withoutFinish(),
    activityId = randomUUID();
  const saved = await watch(activityId, 6000);
  await owner({
    action: 'raceReview.update',
    id: reviewId,
    expectedRevision: 2,
    values: { activity: reviewActivity(saved) },
  });
  await sql`update activity_records.records set deleted=true where id=${activityId}`;
  const { token } = await pairAgent({ pastRaces: { ...races, to: date } });
  const review = () => fuelingForToken(token, { raceId: past });
  expect((await review()).sessions).toEqual([]);
  const id = randomUUID(),
    sampleId = randomUUID();
  await watch(id, 1200);
  await linkRace(id, 'igpsport', sampleId);
  // The new explicit link supersedes the old snapshot.
  expect((await review()).sessions[0]).toMatchObject({
    durationSeconds: 5900,
    timeSource: 'official',
  });
  const recording = new RecordingBuilder();
  for (const ms of [Date.parse(date + 'T23:59:59Z'), Date.parse(addDays(date, 1) + 'T00:00:00Z')])
    recording.add(ms, 0, null, null, null, null, null, null);
  await transaction((tx) => bindRecording(tx, sampleId, recording.finish('fit'), null));
  expect((await review()).sessions).toEqual([]);
  const fullDates = await pairAgent({ pastRaces: races });
  const page = await fuelingForToken(fullDates.token, { raceId: past });
  expect(page.sessions).toHaveLength(1);
  for (const hidden of [activityId, id, sampleId, 'T23:59', 'T00:00'])
    expect(JSON.stringify(page)).not.toContain(hidden);
});

it('includes official duration with race intake only for a selected past race', async () => {
  await withoutFinish();
  const denied = await grant();
  await expect(fuelingForToken(denied.token, { raceId: past })).rejects.toMatchObject({
    code: 'forbidden',
  });
  const shared = await pairAgent({ pastRaces: races });
  const page = await fuelingForToken(shared.token, { raceId: past });
  expect(page.sessions[0]).toMatchObject({ durationSeconds: 5900, timeSource: 'official' });
});

it('respects both aliases of an overnight manual race, the saved time source and the shared window', async () => {
  await linkRace(workoutId, 'manual');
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
  for (const partial of [await grant(), await grant({ pastRaces: { ...races, to: date } })]) {
    const page = await fuelingForToken(partial.token, { raceId });
    expect(page.sessions).toHaveLength(1);
    expect(page.sessions[0].conditions).toBeUndefined();
    expect(page.sessions[0].reported?.fluid.perHour).toBe(450);
  }
  const page = await fuelingForToken((await grant({ pastRaces: races })).token, { raceId });
  expect(page.sessions).toHaveLength(2);
  expect(page.included).toBe(1);
  for (const row of page.sessions) {
    expect(row).toMatchObject({
      durationSeconds: 6000,
      timeSource: row.source === 'review' ? 'review clocks' : 'completion',
    });
    expect(row.conditions?.startedAt).toContain('T23:30');
    expect(row.conditions?.observations[0]?.values.temperature?.value).toBe(26);
  }
  expect(JSON.stringify(page)).not.toMatch(/T01:10|clockSource|Private race/);
});

it('uses a manual link to count one effort without granting access to the linked recording', async () => {
  const linkId = await linkRace(workoutId, 'manual');
  const shared = await grant({ pastRaces: races });
  const trainingOnly = await fuelingForToken(shared.token, { raceId });
  expect(trainingOnly.sessions.find((s) => s.source === 'rehearsal')).toMatchObject({
    durationSeconds: 6000,
    timeSource: 'completion',
  });
  for (const focusId of trainingOnly.sessions.map((s) => s.id)) {
    const comparison = await fuelingForToken(shared.token, { raceId, focusId });
    expect(comparison).toMatchObject({ included: 1, excluded: 1 });
    expect(comparison.sessions.find((s) => s.id !== focusId)?.excluded).toBe(
      'Same effort already counted',
    );
    expect(comparison.sessions.find((s) => s.source === 'review')).toMatchObject({
      durationSeconds: 6000,
      timeSource: 'review clocks',
    });
    expect(comparison.observation).toContain('Too few');
    expect(JSON.stringify(comparison)).not.toContain(linkId);
  }
  const raceOnly = await pairAgent({ pastRaces: races, workoutDates: { from: today, to: today } });
  await expect(fuelingForToken(raceOnly.token, { raceId: past })).rejects.toMatchObject({
    status: 403,
  });
});
