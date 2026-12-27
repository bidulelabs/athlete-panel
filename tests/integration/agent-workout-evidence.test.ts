import { randomUUID } from 'node:crypto';
import { libraryFileSchema } from '@athlete-panel/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { changeWorkoutDates } from '../../plugins/agent-bridge/connections';
import { readHistory } from '../../plugins/agent-bridge/history';
import { scopedGrantRead } from '../../plugins/agent-bridge/race-access';
import {
  applyProposal,
  contextForToken,
  createGrant,
  libraryForToken,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import {
  assertWorkoutEvidence,
  requireWorkoutHistory,
} from '../../plugins/agent-bridge/workout-evidence';
import { libraryUpload } from '../../plugins/training/file-library';
import { reviewGarminMatches } from '../../plugins/training/garmin-matches';
import {
  addDays,
  todayInTimeZone,
  recordedSportConflict,
} from '../../plugins/training/public/shared';
import { garminMatchFixture, running } from '../fixtures/garmin-matches';
import { isolatedDatabaseUrl } from '../support/test-database';
import { seedProviders } from '../support/providers';

const { state, easy, steady, river, park, linked, jog, target } = garminMatchFixture();
const today = [todayInTimeZone('UTC'), '2026-10-12'].sort()[1]!;
const week = { from: '2026-10-05', to: '2026-10-11' };
const open = { from: null, to: null };
const choice = { ...target(steady), activityId: river.id, activityRevision: river.revision };
const connect = (activities = true, dated = true) =>
  createGrant({
    version: 2,
    label: 'Weekly review',
    planning: {
      from: dated ? today : week.from,
      to: null,
      ...(dated && { workoutDates: open }),
      ...(dated && activities && { allowWorkoutActivityLinks: true }),
      includeNotes: true,
      includeFollowUp: true,
      allowWorkoutLogs: true,
    },
    history: {
      from: null,
      to: today,
      weekStartsOn: 1,
      categories: activities ? ['training', 'activities'] : ['training'],
    },
  });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
afterAll(closeDatabase);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(today + 'T12:00:00Z'));
  const sql = connection();
  await sql`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,training.files,training.file_history,training.workout_files,activity_records.records,garmin.coverage`;
  await sql`delete from host.settings where key='maintenance'`;
  for (const w of state.workouts)
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},${w.revision},${sql.json(w as never)})`;
  for (const a of state.activities) {
    const data = {
      ...a,
      garminRouteAvailable: true,
      provenance: { source: 'activity', sourceAccountId: 'private-account' },
    };
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},${a.revision},${sql.json(data)})`;
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function read(token: string, window = week) {
  const page = await contextForToken(token, window);
  const [row] =
    await connection()`select snapshot from agent_bridge.planning_reads where digest=${page.contextDigest}`;
  return { ...page, snapshot: row!.snapshot as Parameters<typeof assertWorkoutEvidence>[2] };
}
type Page = Awaited<ReturnType<typeof read>>;
const check = (
  token: string,
  original: Page,
  live: Page,
  targets: Parameters<typeof assertWorkoutEvidence>[4] = [choice],
) =>
  scopedGrantRead(token, (tx, access) =>
    assertWorkoutEvidence(tx, access, original.snapshot, live.snapshot, targets),
  );
const refresh = (id: string, day: string) =>
  connection()`update activity_records.records set revision=revision+1,
    data=data||jsonb_build_object('revision',revision+1,'localDate',${day}::text) where id=${id}`;

it('keeps health accounts separate in weekly totals without disclosing provider IDs', async () => {
  const sql = connection();
  const day = addDays(today, -8);
  for (const [sourceAccountId, value, localDate] of [
    ['private-one', 7000, day],
    ['private-two', 9000, day],
    ['private-two', 8000, today],
  ] as const) {
    const data = {
      id: randomUUID(),
      revision: 1,
      provider: 'garmin',
      externalId: sourceAccountId + localDate,
      localDate,
      measuredAt: null,
      metric: 'steps',
      value,
      provenance: { sourceAccountId, source: 'daily' },
    };
    await sql`insert into activity_records.records(kind,id,revision,data) values('health',${data.id},1,${sql.json(data)})`;
  }
  const { token } = await createGrant({
    version: 2,
    label: 'Weekly totals',
    planning: { from: today, to: null, workoutDates: open },
    history: { from: null, to: today, weekStartsOn: 1, categories: ['training', 'health'] },
  });
  const page = await contextForToken(token, { from: day, to: today });
  expect(page.context.health).toMatchObject([{ value: 8000 }]);
  expect(page.context.healthWeeks[0]?.metrics.steps).toMatchObject({ days: 0, average: null });
  const records = await readHistory(token, 'records', { category: 'health' });
  const sources = records.records?.map((row) => row.category === 'health' && row.data.source);
  expect(new Set(sources).size).toBe(2);
  expect(JSON.stringify([page, records])).not.toContain('private-');
});

it('passes only the shared workout and recordings to correction and candidate checks', async () => {
  const { token } = await connect();
  const page = await read(token);
  const shared = page.context.workouts.find((w) => w.id === steady.id)!;
  expect(shared.completion).toMatchObject({ status: 'partial', reason: '', notes: '', rpe: null });
  expect(shared.completion).not.toHaveProperty('feedback');
  expect(recordedSportConflict(shared, running)).toBeNull();
  const comparison = reviewGarminMatches(
    {
      ...page.context,
      ...week,
      today,
      occupiedActivityIds: new Set<string>(),
    },
    [{ ...target(steady), finalSport: running }],
    [],
  );
  expect(comparison.rows[0]?.candidates.map((c) => c.durationSeconds)).toEqual([2520, 2460]);
  for (const privateText of [
    'Shortened for a meeting',
    'river path',
    'private-account',
    'synthetic-run-',
    'garminRouteAvailable',
  ])
    expect(JSON.stringify(page)).not.toContain(privateText);
  const history = await readHistory(token, 'records', { ...week, category: 'activities' });
  expect(JSON.stringify(history)).not.toMatch(/private-account|synthetic-run-/);
  expect(history.records?.find((r) => r.id === river.id)?.data).toMatchObject({
    externalId: river.id,
  });
  await check(token, page, page, [target(easy), choice, target(linked)]);
  await expect(
    check(token, page, page, [{ ...choice, activityRevision: 1 }]),
  ).rejects.toMatchObject({ code: 'stale_context' });
  await expect(
    check(token, page, page, [{ ...choice, activityId: park.id }]),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  await refresh(river.id, river.localDate);
  const updated = await read(token);
  await expect(check(token, page, updated)).rejects.toMatchObject({ code: 'stale_context' });
  await check(token, page, updated, [target(linked)]);
});

it('keeps scheduled, performed and linked recording days inside the same evidence window', async () => {
  const { token } = await connect();
  await connection()`update training.records set data=jsonb_set(data,'{schedule,date}','"2026-10-06"') where id=${steady.id}`;
  const day = river.localDate;
  for (const date of ['2026-10-06', day]) {
    const read = await contextForToken(token, { from: date, to: date });
    expect(read.context.workouts).toHaveLength(0);
  }
  const original = await read(token);
  await check(token, original, original);
  await refresh(park.id, '2026-10-04');
  const current = await read(token);
  expect(current.context.workouts.map((w) => w.id)).not.toContain(linked.id);
  expect(JSON.stringify(current)).not.toContain(park.id);
  const history = await readHistory(token, 'records', {
    ...week,
    category: 'workouts',
    recordId: linked.id,
  });
  expect(history.records?.[0]?.data).toMatchObject({ performedDate: park.localDate });
  expect(history.records?.[0]?.data).not.toHaveProperty('actualDurationSeconds');
  expect(JSON.stringify(history)).not.toContain(park.id);
  await expect(check(token, original, current, [target(linked)])).rejects.toMatchObject({
    status: 403,
  });
});

it('rejects opt-outs, unavailable Garmin and unmarked access without rejecting manual evidence', async () => {
  const { token } = await connect(false);
  const page = await read(token);
  expect(page.context.activities).toEqual([]);
  expect(page.context.workouts.map((w) => w.id)).not.toContain(linked.id);
  await check(token, page, page, [target(steady)]);
  await expect(check(token, page, page)).rejects.toMatchObject({ status: 403 });
  const full = await connect();
  const shared = await read(full.token);
  const old = await connect(true, false);
  await expect(check(old.token, shared, shared)).rejects.toMatchObject({ status: 403 });
  try {
    await connection()`update host.plugin_activation set enabled=false where id='garmin'`;
    await expect(check(full.token, shared, shared)).rejects.toMatchObject({ status: 403 });
    await check(full.token, shared, shared, [target(steady)]);
  } finally {
    await connection()`update host.plugin_activation set enabled=true where id='garmin'`;
  }
});

it('does not disclose a hidden linked workout through either file listing', async () => {
  const file = libraryFileSchema.parse(
    await libraryUpload.handle(
      {
        name: 'run.gif',
        bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      },
      { idempotencyKey: randomUUID() },
      { actor: 'owner' },
    ),
  );
  for (const w of [easy, linked])
    await connection()`insert into training.workout_files(workout_id,file_id,usage) values(${w.id},${file.id},'preparation')`;
  const { token } = await createGrant({
    version: 2,
    label: 'Files',
    planning: {
      from: today,
      to: null,
      workoutDates: open,
      workoutFiles: { shared: [], library: true, manage: true },
    },
    history: { from: null, to: today, weekStartsOn: 1, categories: ['training'] },
  });
  const page = await libraryForToken(token, { includeLinks: true });
  expect(page.links?.map((l) => l.workoutId)).toEqual([easy.id]);
  expect(JSON.stringify(await contextForToken(token, week))).not.toContain(linked.id);
});

it('blocks demo access and rechecks provider availability before returning candidates', async () => {
  const { token } = await connect();
  await expect(
    scopedGrantRead(token, async (tx, access) => {
      vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
      return requireWorkoutHistory(tx, access, 'garmin');
    }),
  ).rejects.toMatchObject({ status: 403 });
  vi.unstubAllEnvs();
  try {
    await expect(
      scopedGrantRead(
        token,
        async (tx, access) => {
          await requireWorkoutHistory(tx, access, 'garmin');
          await connection()`update host.plugin_activation set enabled=false where id='garmin'`;
          return river.id;
        },
        (tx, access) => requireWorkoutHistory(tx, access, 'garmin'),
      ),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    await connection()`update host.plugin_activation set enabled=true where id='garmin'`;
  }
});

it.each(['revoked', 'expired'])(
  'stops a candidate read when access is %s before delivery',
  async (reason) => {
    const { token, grant } = await connect();
    await expect(
      scopedGrantRead(token, async (tx, access) => {
        await requireWorkoutHistory(tx, access, 'garmin');
        if (reason === 'revoked')
          await connection()`update host.grants set revoked=true where id=${grant.id}`;
        else await connection()`update host.grants set expires_at=now() where id=${grant.id}`;
        return river.id;
      }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  },
);

it('requires a new read of a recording on the next local day without requiring a new connection', async () => {
  const day = addDays(today, 1);
  const window = { from: day, to: day };
  const { token } = await connect();
  const sql = connection();
  await sql`update training.records set data=jsonb_set(data,'{schedule,date}',to_jsonb(${day}::text)) where id=${jog.id}`;
  await refresh(river.id, day);
  const next = [{ ...target(jog), activityId: river.id, activityRevision: river.revision + 1 }];
  const earlier = await read(token, window);
  expect(earlier.context.workouts).toMatchObject([{ id: jog.id }]);
  expect(earlier.context.activities).toEqual([]);
  await expect(check(token, earlier, earlier, next)).rejects.toMatchObject({ status: 403 });
  vi.setSystemTime(new Date(day + 'T00:00:00Z'));
  const fresh = await read(token, window);
  expect(fresh.context.activities).toMatchObject([{ id: river.id }]);
  await expect(check(token, earlier, fresh, next)).rejects.toMatchObject({ status: 403 });
  await check(token, fresh, fresh, next);
});

it('rechecks the effective scope outside the read snapshot at narrowing and local midnight', async () => {
  const { token, grant } = await connect();
  const page = await read(token);
  await expect(
    scopedGrantRead(token, async () => {
      await changeWorkoutDates({ id: grant.id, previous: open, dates: week });
      return page;
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
  await expect(check(token, page, await read(token))).rejects.toMatchObject({
    code: 'stale_context',
  });
  const rolling = await connect();
  await expect(
    scopedGrantRead(rolling.token, async () => {
      vi.setSystemTime(new Date(addDays(today, 1) + 'T00:00:00Z'));
      return page;
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
});

it('invalidates an in-progress history review even if only the future limit changed', async () => {
  const { token, grant } = await connect();
  const from = week.from;
  const previous = { from, to: addDays(today, 30) };
  await changeWorkoutDates({ id: grant.id, previous: open, dates: previous });
  const start = await readHistory(token, 'discover');
  await changeWorkoutDates({ id: grant.id, previous, dates: { from, to: today } });
  await expect(
    readHistory(token, 'discover', { reviewToken: start.reviewToken }),
  ).rejects.toMatchObject({ code: 'history_changed' });
});

it('blocks a stale linked source at submission, review and Apply even after acknowledging context drift', async () => {
  const { token } = await connect();
  const page = await read(token);
  const draft = () =>
    submitProposal(token, {
      summary: 'Check Saturday logs',
      idempotencyKey: randomUUID(),
      contextDigest: page.contextDigest,
      commands: [
        {
          action: 'workout.update',
          id: jog.id,
          expectedRevision: jog.revision,
          values: { title: 'Gentle jog' },
        },
        {
          action: 'workout.complete',
          id: linked.id,
          expectedRevision: linked.revision,
          values: { status: 'completed', performedDate: park.localDate, rpe: 3 },
        },
      ],
    });
  const { id, digest } = await draft();
  expect(await reviewProposal({ id, digest })).toMatchObject({ applicability: 'ready' });
  await refresh(park.id, park.localDate);
  await expect(draft()).rejects.toMatchObject({ code: 'stale_context' });
  const review = await reviewProposal({ id, digest });
  expect(review).toMatchObject({
    applicability: 'conflict',
    conflicts: [{ code: 'stale_context' }],
  });
  await expect(
    applyProposal({
      id,
      digest,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await read(token)).context.workouts.find((w) => w.id === jog.id)).toMatchObject({
    revision: jog.revision,
    title: jog.title,
  });
});
