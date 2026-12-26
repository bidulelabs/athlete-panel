import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import {
  emptyRaceReviewFields,
  raceReviewSchema,
  workoutSchema,
  type ConditionTarget,
  type ConditionValues,
} from '@athlete-panel/contracts';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import { insertClimb } from '../support/activity-comparisons';
import { climbQuery } from '../fixtures/activity-comparisons';
import {
  conditionsForToken,
  activityComparisonForToken,
  activityOptionsForToken,
} from '../../plugins/agent-bridge/public/server';
import {
  applyProposal,
  createGrant,
  preflightProposal,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { ownerConditions, saveConditions } from '../../plugins/activity-records/effort-conditions';
import { bindRecording } from '../../plugins/activity-records/public/server';
import { RecordingBuilder } from '../../plugins/race-analysis/recording-data';
import { undoChange } from '../../plugins/training/service';

const owner = { actor: 'owner' } as const;
const date = '2025-03-10',
  to = '2025-03-12',
  start = date + 'T23:30:00.000Z',
  instant = '2025-03-11T00:30:00.000Z';
const race = { kind: 'race', id: randomUUID() } as const;
const workout = { kind: 'workout', id: randomUUID() } as const;
const second = { kind: 'race', id: randomUUID() } as const;
const linkId = randomUUID();
const values = (fromSeconds = 3600, value = 0): ConditionValues => ({
  temperature: { unit: 'C', value },
  coverage: { kind: 'point', fromSeconds },
});

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  const sql = connection();
  await sql`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves,activity_records.race_recordings,activity_records.recording_data`;
  for (const event of [race, second]) {
    const review = raceReviewSchema.parse({
      ...emptyRaceReviewFields,
      id: randomUUID(),
      revision: 1,
      raceDate: date,
      eventId: event.id,
      planned: null,
      timezone: 'UTC',
      outcome: 'finished',
      startedAt: event === race ? '23:30' : '22:00',
      finishedAt: { dayOffset: 1, time: '01:00' },
      officialSeconds: 5000,
      limiters: ['heat'],
    });
    await sql`insert into training.records(kind,id,revision,data) values ('event',${event.id},1,${sql.json({ id: event.id, title: 'Private race', kind: 'race', revision: 1, date })}),('raceReview',${review.id},1,${sql.json(review)})`;
  }
  const w = workoutSchema.parse({
    id: workout.id,
    revision: 1,
    title: 'Manual run',
    order: 1,
    sport: 'running',
    schedule: { kind: 'independent', date },
    completion: {
      source: 'manual',
      activityId: null,
      status: 'completed',
      performedDate: date,
      durationSeconds: 6000,
    },
  });
  await sql`insert into training.records(kind,id,revision,data) values ('workout',${w.id},1,${sql.json(w)})`;
});

async function link(
  eventId: string,
  activityId: string | null,
  provider = 'manual',
  sampleId?: string,
) {
  const sql = connection();
  const row = {
    id: linkId,
    eventId,
    activityId,
    revision: 1,
    date,
    title: 'Private race',
    activityRevision: activityId ? 1 : null,
    provider: activityId ? provider : null,
    route: null,
    recording: activityId ? 'Recorded' : null,
    ...(sampleId && { sampleId }),
  };
  await sql`insert into training.records(kind,id,revision,data) values ('raceLink',${linkId},1,${sql.json(row)}) on conflict(kind,id) do update set data=excluded.data, revision=training.records.revision+1`;
}

async function grant(results: boolean, raceId: string | null = race.id, end = to, raceEnd = end) {
  const { token } = await createGrant({
    version: 2,
    label: 'Overnight review',
    planning: null,
    history: {
      from: date,
      to: end,
      weekStartsOn: 1,
      categories: ['training', 'activities'],
      includeFollowUp: true,
      conditions: { read: true, propose: true },
      activityComparisons: { recordings: 'all', sensors: [] },
      ...(raceId && {
        raceHistory: {
          read: true,
          from: date,
          to: raceEnd,
          raceIds: [raceId],
          raceAnalysis: { read: true, intervals: true },
          raceFeedback: { read: true },
          ...(results && { raceResults: { read: true } }),
        },
      }),
    },
  });
  return token;
}

async function save(target: ConditionTarget, input = values(), source = 'report') {
  const { contextDigest } = await ownerConditions(target, owner);
  return saveConditions(
    { target, source, values: input, contextDigest, idempotencyKey: randomUUID() },
    owner,
  );
}

async function draft(token: string, target: ConditionTarget, input = values(3600, 12)) {
  return {
    summary: 'Correct reported temperature',
    contextDigest: (await conditionsForToken(token, target)).contextDigest,
    idempotencyKey: randomUUID(),
    commands: [{ action: 'conditions.report', target, values: input }],
  };
}

function privateClock(payload: unknown) {
  expect(JSON.stringify(payload)).not.toMatch(
    /T23:30|T00:30|T01:00|clockSource|Private race|officialSeconds/,
  );
}

it.each([true, false])(
  'protects stored manual race clocks across both aliases and proposal adapters (legacy %s)',
  async (legacy) => {
    await link(race.id, workout.id);
    await save(race);
    await save(workout, values(3600, 28), 'grid');
    const sql = connection();
    if (legacy)
      await sql`update activity_records.records set data=data-'clockSource' where kind='condition'`;
    const limited = await grant(false),
      authorized = await grant(true);
    for (const target of [workout, race]) {
      const page = await conditionsForToken(limited, target);
      privateClock(page);
      expect(page.startedAt).toBeNull();
      expect(page.heat?.[0]?.limited).toBe(true);
      expect(page.observations).toHaveLength(2);
      for (const row of page.observations)
        expect(row).toMatchObject({ startedAt: null, observedAt: null });
      const full = await conditionsForToken(authorized, target);
      expect(full.startedAt).toBe(start);
      expect(full.observations[0]?.observedAt).toBe(legacy ? null : instant);
      expect((await ownerConditions(target, owner)).observations[0]).toMatchObject({
        startedAt: start,
        observedAt: instant,
      });
      privateClock(await preflightProposal(limited, await draft(limited, target)));
    }
    const pending = await submitProposal(limited, await draft(limited, workout));
    privateClock(pending);
    const { id, digest } = pending;
    const review = await reviewProposal({ id, digest });
    privateClock(review.conditions);
    const applied = await applyProposal({
      id,
      digest,
      confirmedConditions: true,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    });
    privateClock(await conditionsForToken(limited, race));
    expect(
      (await ownerConditions(workout, owner)).observations.find((r) => r.source === 'report'),
    ).toMatchObject({ observedAt: instant, values: { temperature: { value: 12 } } });
    await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
    expect(
      (await ownerConditions(race, owner)).observations.find((r) => r.source === 'report'),
    ).toMatchObject({ observedAt: instant, values: { temperature: { value: 0 } } });
  },
);

it('does not reauthorize a previous clock after unlinking or granting results for a different race', async () => {
  await link(race.id, workout.id);
  await save(workout);
  const mixed = await grant(true, second.id);
  await expect(conditionsForToken(mixed, workout)).rejects.toMatchObject({ status: 403 });
  await link(race.id, null);
  const training = await grant(false, null);
  for (const token of [mixed, training]) {
    const page = await conditionsForToken(token, workout);
    privateClock(page);
    expect(page.observations[0]).toMatchObject({ stale: true, startedAt: null, observedAt: null });
    privateClock(await preflightProposal(token, await draft(token, workout)));
  }
  await link(second.id, workout.id);
  for (const target of [second, workout]) {
    const page = await conditionsForToken(mixed, target);
    expect(page.startedAt).toBe(date + 'T22:00:00.000Z');
    expect(page.observations[0]).toMatchObject({ stale: true, startedAt: null, observedAt: null });
    privateClock(page);
    privateClock(await preflightProposal(mixed, await draft(mixed, target)));
    expect((await ownerConditions(target, owner)).observations[0]?.observedAt).toBe(instant);
  }
});

it('enforces the complete overnight window independently of disclosure and validates the finish on both write paths', async () => {
  const full = await grant(true),
    limited = await grant(false);
  for (const results of [true, false]) {
    for (const token of [
      await grant(results, race.id, date),
      await grant(results, race.id, to, date),
    ]) {
      await expect(conditionsForToken(token, race)).rejects.toMatchObject({ status: 403 });
    }
  }
  expect(await ownerConditions(race, owner)).toMatchObject({
    startedAt: start,
    elapsedSeconds: 5400,
  });
  await save(race);
  expect(await conditionsForToken(full, race)).toMatchObject({
    startedAt: start,
    elapsedSeconds: 5400,
    observations: [{ observedAt: instant }],
  });
  const view = await conditionsForToken(limited, race);
  expect(view).toMatchObject({
    startedAt: null,
    elapsedSeconds: null,
    observations: [{ observedAt: null, startedAt: null }],
  });
  privateClock(view);
  for (const bad of [
    values(5401),
    { ...values(), coverage: { kind: 'interval' as const, fromSeconds: 0, toSeconds: 5401 } },
  ]) {
    await expect(save(race, bad)).rejects.toMatchObject({ code: 'invalid_coverage' });
    for (const token of [full, limited])
      await expect(preflightProposal(token, await draft(token, race, bad))).rejects.toMatchObject({
        code: 'invalid_coverage',
      });
  }
  await save(race, values(5400));
  expect((await ownerConditions(race, owner)).observations[0]?.observedAt).toBe(
    '2025-03-11T01:00:00.000Z',
  );
});

it('checks a known finish day even with no start and never substitutes an official time for elapsed time', async () => {
  const sql = connection();
  await sql`update training.records set data=data||'{"startedAt":null}'::jsonb where kind='raceReview'`;
  await expect(conditionsForToken(await grant(false, race.id, date), race)).rejects.toMatchObject({
    status: 403,
  });
  expect(await conditionsForToken(await grant(true), race)).toMatchObject({
    startedAt: null,
    elapsedSeconds: null,
  });
  await sql`update training.records set data=data||'{"startedAt":"23:30","finishedAt":null}'::jsonb where kind='raceReview'`;
  expect(await ownerConditions(race, owner)).toMatchObject({
    startedAt: start,
    elapsedSeconds: null,
  });
});

it('keeps stale race clocks out of citations and uses one temperature stream, including when a race recording has a gap', async () => {
  const sql = connection();
  const id = randomUUID(),
    other = randomUUID(),
    sampleId = randomUUID();
  const target = { kind: 'activity' as const, id };
  await transaction(async (tx) => {
    await insertClimb(tx, 0, date, id);
    await insertClimb(tx, 1, '2025-03-11', other);
  });
  await sql`update activity_records.routes set gpx=replace(gpx,'</trkpt>','<extensions><TrackPointExtension><atemp>33</atemp></TrackPointExtension></extensions></trkpt>') where activity_id=${id}`;
  await link(race.id, id, 'igpsport');
  const token = await grant(false);
  expect((await conditionsForToken(token, target)).device).toMatchObject({
    origin: 'route',
    format: 'gpx',
    min: 33,
    max: 33,
  });
  const recording = new RecordingBuilder();
  for (const [second, temperature] of [
    [0, 0],
    [1, null],
    [2, 1],
  ] as const)
    recording.add(
      Date.parse(date + 'T09:00:00Z') + second * 1000,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      temperature,
    );
  await transaction((tx) => bindRecording(tx, sampleId, recording.finish('fit'), null));
  await link(race.id, id, 'igpsport', sampleId);
  await save(target, values(0));
  // A retargeted entry can still reference the old race clock. It must not be cited.
  await sql`update activity_records.records set data=data || ${sql.json({ clockSource: race, startedAt: start })}::jsonb where kind='condition'`;
  for (const parent of [target, race]) {
    const page = await conditionsForToken(token, parent);
    privateClock(page);
    expect(page.device).toMatchObject({
      origin: 'recording',
      format: 'fit',
      min: 0,
      max: 1,
      samples: 2,
      gapCount: 2,
    });
    expect(page.observations[0]).toMatchObject({ startedAt: null, observedAt: null, stale: true });
  }
  const rows = (await activityOptionsForToken(token, { sport: 'cycling' })).options.reverse();
  expect(rows).toHaveLength(2);
  const query = climbQuery(rows);
  const result = await activityComparisonForToken(token, {
    ...query,
    conditions: { source: 'report', coverage: 'start', threshold: { unit: 'C', value: 20 } },
  });
  privateClock(result);
  expect(result.evidence.conditions?.efforts.find((row) => row.id === id)).toMatchObject({
    observedAt: null,
    exclusion: 'Stale observation',
    band: null,
  });
  const device = await activityComparisonForToken(token, {
    ...query,
    conditions: { source: 'device', coverage: 'start', threshold: { unit: 'C', value: 0 } },
  });
  privateClock(device);
  expect(device.evidence.conditions?.efforts.find((row) => row.id === id)?.coverage).toContain(
    'Race recording · FIT',
  );
});
