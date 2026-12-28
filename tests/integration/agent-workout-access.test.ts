import { approveConnection } from '../support/legacy-connection';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  accessForToken,
  changeWorkoutDates,
  startConnection,
} from '../../plugins/agent-bridge/connections';
import { readHistory } from '../../plugins/agent-bridge/history';
import { scopedGrantRead } from '../../plugins/agent-bridge/race-access';
import { renewConnection } from '../../plugins/agent-bridge/renewal';
import {
  applyProposal,
  contextForToken,
  preflightProposal,
  proposalDetails,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import {
  assertWorkoutEvidence,
  requireWorkoutHistory,
  workoutEvidenceTargets,
  type WorkoutEvidence,
} from '../../plugins/agent-bridge/workout-evidence';
import { readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import {
  claimedWorkoutActivities,
  reviewGarminMatches,
  workoutMatchTargets,
} from '../../plugins/training/public/server';
import { addDays, todayInTimeZone } from '../../plugins/training/public/shared';
import { mutate } from '../../plugins/training/service';
import { workoutAccessFixture } from '../fixtures/workout-access';
import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';

const timezone = 'Asia/Kolkata';
const today = todayInTimeZone(timezone);
const race = randomUUID();
const {
  steady,
  recovery,
  easy,
  river,
  town,
  canal,
  incoming,
  window,
  correction,
  commands,
  workoutMatches,
  workoutChoices,
  request,
  choose,
} = workoutAccessFixture(today);
const key = () => ({ idempotencyKey: randomUUID() });
const open = { from: null, to: null };
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
afterAll(closeDatabase);
beforeEach(async () => {
  const sql = connection();
  await sql`truncate agent_bridge.connections, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,garmin.coverage,host.request_budgets`;
  await sql`delete from host.settings where key='maintenance'`;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: { displayName: 'Runner', timezone },
      },
      {
        action: 'event.create',
        values: { id: race, kind: 'race', title: 'Autumn 10K', date: addDays(today, 40) },
      },
    ],
  });
  for (const w of [steady, recovery, easy])
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},${w.revision},${sql.json(w as never)})`;
  for (const a of [river, town, canal])
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},${a.revision},${sql.json(a)})`;
});
afterEach(() => vi.useRealTimers());

async function connect({ corrections = true, links = true, dated = true } = {}) {
  const { id, token, code } = await startConnection({ label: 'Weekly review' });
  const result = await approveConnection({
    id,
    code,
    label: 'Weekly review',
    version: 2,
    expiresInHours: 720,
    planning: {
      from: dated ? today : window.from,
      to: null,
      raceIds: [race],
      ...(dated && { workoutDates: open }),
      ...(dated && corrections && { allowWorkoutSportCorrections: true }),
      ...(dated && links && { allowWorkoutActivityLinks: true }),
      includeNotes: false,
    },
    history: {
      from: null,
      to: today,
      weekStartsOn: 1,
      categories: ['training', 'activities'],
      includeNotes: false,
    },
  });
  return { token, id: result.grant!.id };
}

async function renew({ id, token }: Awaited<ReturnType<typeof connect>>) {
  const before = await accessForToken(token);
  const { grants } = await readSnapshot((tx) => readAgentWorkspaceLists(tx));
  const offer = grants.find((g) => g.id === id)!.renewal!;
  await renewConnection({ id, review: offer.review });
  const after = await accessForToken(token);
  expect(after.grant).toEqual({ ...before.grant, expiresAt: offer.expiresAt });
  return after.grant;
}

async function read(token: string, dates = window) {
  const page = await contextForToken(token, dates);
  const [row] =
    await connection()`select snapshot from agent_bridge.planning_reads where digest=${page.contextDigest}`;
  return { ...page, snapshot: row!.snapshot as WorkoutEvidence };
}
type Page = Awaited<ReturnType<typeof read>>;
const edits = (page: Pick<Page, 'contextDigest'>) => ({
  ...key(),
  summary: 'Correct the run and shorten recovery',
  commands,
  contextDigest: page.contextDigest,
});
const matches = (page: Pick<Page, 'contextDigest'>) => ({
  ...key(),
  summary: 'Match the easy run',
  commands: [],
  workoutMatches: [request(easy)],
  contextDigest: page.contextDigest,
});
const combined = (token: string, saved: Page, current: Page, selected = workoutChoices) =>
  scopedGrantRead(token, (tx, access) =>
    assertWorkoutEvidence(tx, access, saved.snapshot, current.snapshot, [
      ...workoutEvidenceTargets(commands, saved.snapshot),
      ...selected,
    ]),
  );

// Exercise the shared guards with Training's server-derived final sport. The
// agent supplies only the workout request, never a link or the final choice.
const compare = (token: string, page: Page) =>
  scopedGrantRead(
    token,
    async (tx, access) => {
      const { history } = await requireWorkoutHistory(tx, access, 'garmin');
      await assertWorkoutEvidence(tx, access, page.snapshot, page.snapshot, [
        ...workoutEvidenceTargets(commands, page.snapshot),
        ...workoutChoices,
      ]);
      return reviewGarminMatches(
        {
          ...page.context,
          ...page.snapshot.workoutWindow!,
          today: history.to,
          occupiedActivityIds: await claimedWorkoutActivities(
            tx,
            page.context.activities.map((a) => a.id),
          ),
        },
        workoutMatchTargets(page.context, workoutMatches, [correction]),
        workoutChoices,
      );
    },
    (tx, access) => requireWorkoutHistory(tx, access, 'garmin'),
  );

it('keeps the original manual result and the selected Garmin run distinct across local midnight and renewal', async () => {
  const grant = await connect();
  const { token, id } = grant;
  await transaction((tx) => recordsRepository.saveMany('activity', [incoming], tx));
  await changeWorkoutDates({ id, previous: open, dates: window });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(today + 'T18:29:59Z'));
  const earlier = await read(token);
  expect(earlier.scope.raceIds).toEqual([race]);
  expect(earlier.context.activities.map((a) => a.id)).not.toContain(incoming.id);
  const history = await readHistory(token, 'discover');
  expect(history.query.to).toBe(today);
  vi.setSystemTime(new Date(today + 'T18:30:00Z'));
  const page = await read(token);
  expect(page.context.activities.map((a) => a.id)).toContain(incoming.id);
  expect((await readHistory(token, 'discover')).query.to).toBe(incoming.localDate);
  await expect(
    readHistory(token, 'discover', { reviewToken: history.reviewToken }),
  ).rejects.toMatchObject({ code: 'history_changed' });

  await combined(token, earlier, page);
  const candidates = await compare(token, page);
  expect(candidates.stale).toBe(false);
  expect(candidates.rows).toMatchObject([
    {
      manual: { durationSeconds: 2400 },
      planned: { durationSeconds: 3600, sportSubgroup: 'trail_running' },
      candidates: [{ durationSeconds: 2520 }, { durationSeconds: 2460 }],
      selected: { id: river.id },
      finalSport: correction.values,
    },
  ]);
  const { id: proposalId, digest } = await submitProposal(token, edits(page));
  const ref = { id: proposalId, digest };
  const details = await proposalDetails({ id: proposalId });
  const review = await reviewProposal(ref);
  expect(review.applicability).toBe('ready');
  expect(details.changes.find((c) => c.id === recovery.id)).toMatchObject({
    before: { durationSeconds: 2700 },
    after: { durationSeconds: 1800 },
  });
  expect(JSON.stringify({ page, candidates, details, review })).not.toMatch(
    /Shortened for a meeting|Stayed on the flat|synthetic-run-/,
  );
  const renewed = await renew(grant);
  expect(renewed).toMatchObject({
    planning: {
      workoutDates: window,
      raceIds: [race],
      allowWorkoutSportCorrections: true,
      allowWorkoutActivityLinks: true,
      includeNotes: false,
    },
  });
  await combined(token, page, await read(token));
  expect((await reviewProposal(ref)).expiresAt).toEqual(review.expiresAt);
  await expect(
    contextForToken(token, { ...window, to: addDays(window.to, 1) }),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  await connection()`update host.proposals set created_at=now()-interval '7 days 1 minute' where id=${proposalId}`;
  expect((await reviewProposal(ref)).applicability).toBe('expired');
  await expect(
    applyProposal({ ...ref, ...key(), reviewedContextDigest: review.currentContextDigest }),
  ).rejects.toMatchObject({ code: 'proposal_expired' });
});

it('applies one mixed review under the same race-limited connection after midnight and renewal', async () => {
  const grant = await connect();
  const { token } = grant;
  await changeWorkoutDates({ id: grant.id, previous: open, dates: window });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(today + 'T18:29:59Z'));
  expect((await read(token)).context.activities.map((a) => a.id)).not.toContain(incoming.id);
  vi.setSystemTime(new Date(today + 'T18:30:00Z'));
  await transaction((tx) => recordsRepository.saveMany('activity', [incoming], tx));
  await renew(grant);
  const page = await read(token);
  expect(page.scope.raceIds).toEqual([race]);
  expect(page.context.activities.map((a) => a.id)).toContain(incoming.id);
  const { id, digest } = await submitProposal(token, { ...edits(page), workoutMatches });
  const selected = { id, digest, workoutChoices };
  const review = await reviewProposal(selected);
  expect(review.conflicts).toEqual([]);
  expect(review.workoutMatches?.ready).toBe(true);
  expect(JSON.stringify(review)).not.toMatch(/Shortened for a meeting|Stayed on the flat/);
  const approval = {
    ...selected,
    ...key(),
    reviewedContextDigest: review.currentContextDigest,
    workoutReviewProof: review.workoutMatches!.proof,
  };
  const saved = await applyProposal(approval);
  expect((await applyProposal(approval)).id).toBe(saved.id);
  expect(saved.reviewActions).toHaveLength(3);
  const receipt = await proposalDetails({ id });
  expect(receipt.changes).toHaveLength(2);
  expect(JSON.stringify(receipt)).not.toMatch(/Shortened for a meeting|Stayed on the flat/);
  const current = async () => {
    const { workouts } = (await read(token)).context;
    return {
      run: workouts.find((w) => w.id === steady.id),
      recovery: workouts.find((w) => w.id === recovery.id),
    };
  };
  expect(await current()).toMatchObject({
    run: { sportSubgroup: null, completion: { durationSeconds: 2520, activityId: river.id } },
    recovery: { durationSeconds: 1800 },
  });
  await undoChange({ id: saved.id, ...key() });
  expect(await current()).toMatchObject({
    run: {
      sportSubgroup: 'trail_running',
      completion: { durationSeconds: 2400, activityId: null },
    },
    recovery: { durationSeconds: 2700 },
  });
});

it.each([
  { corrections: true, links: false, dated: true },
  { corrections: false, links: true, dated: true },
  { corrections: false, links: false, dated: false },
])('preserves independent rights after renewal with %o', async (rights) => {
  const grant = await connect(rights);
  const { token } = grant;
  const renewed = await renew(grant);
  const page = await contextForToken(token, rights.dated ? window : undefined);
  const checkEdits = preflightProposal(token, edits(page));
  if (rights.corrections) await expect(checkEdits).resolves.toBeDefined();
  else await expect(checkEdits).rejects.toMatchObject({ code: 'forbidden' });
  const checkLinks = preflightProposal(token, matches(page));
  if (rights.links)
    await expect(checkLinks).resolves.toMatchObject({
      workoutMatches: { rows: [{ workoutId: easy.id }] },
    });
  else await expect(checkLinks).rejects.toMatchObject({ code: 'forbidden' });
  if (rights.dated) {
    const current = await read(token);
    await expect(combined(token, current, current)).rejects.toMatchObject({ code: 'forbidden' });
  } else {
    expect(renewed).not.toHaveProperty('planning.workoutDates');
    await expect(contextForToken(token, window)).rejects.toMatchObject({ code: 'invalid_window' });
  }
});

it('checks the original recording independently and rejects duplicate choices on a shared revision', async () => {
  const { token } = await connect();
  const page = await read(token);
  const wrong = { ...correction, expectedActivityRevision: river.revision };
  await expect(
    preflightProposal(token, { ...edits(page), commands: [wrong, commands[1]] }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  for (const duplicate of [choose(steady, town), choose(easy, river)])
    await expect(combined(token, page, page, [...workoutChoices, duplicate])).rejects.toMatchObject(
      { code: 'stale_match' },
    );
  await combined(token, page, page);
});

it('blocks a newly occupied selection without returning the workout outside the read', async () => {
  const { token } = await connect();
  const dates = { ...window, from: river.localDate };
  const page = await read(token, dates);
  expect((await compare(token, page)).stale).toBe(false);
  await mutate({
    ...key(),
    commands: [
      {
        action: 'workout.link',
        id: easy.id,
        expectedRevision: easy.revision,
        activityId: river.id,
      },
    ],
  });
  const fresh = await read(token, dates);
  const preview = await compare(token, fresh);
  expect(preview).toMatchObject({ stale: true, decisions: null });
  expect(preview.rows[0]?.candidates[0]).toMatchObject({ id: river.id, exclusion: 'linked' });
  expect(JSON.stringify({ fresh, preview })).not.toContain(easy.id);
});

it.each(['scheduled', 'performed', 'recording'] as const)(
  'withholds the combined target when only the %s day is outside the approved dates',
  async (kind) => {
    const { token, id } = await connect();
    const sql = connection();
    const outside = addDays(window.from, -1);
    if (kind === 'scheduled')
      await sql`update training.records set data=jsonb_set(data,'{schedule,date}',to_jsonb(${outside}::text)) where id=${steady.id}`;
    else if (kind === 'performed')
      await sql`update training.records set data=jsonb_set(data,'{completion,performedDate}',to_jsonb(${outside}::text)) where id=${steady.id}`;
    else
      await sql`update activity_records.records set data=jsonb_set(data,'{localDate}',to_jsonb(${outside}::text)) where id=${river.id}`;
    await changeWorkoutDates({ id, previous: open, dates: window });
    const page = await read(token);
    expect(page.context.workouts.some((w) => w.id === steady.id)).toBe(kind === 'recording');
    expect(page.context.activities.some((a) => a.id === river.id)).toBe(kind !== 'recording');
    await expect(combined(token, page, page)).rejects.toMatchObject({ code: 'out_of_scope' });
    if (kind !== 'recording')
      await expect(submitProposal(token, edits(page))).rejects.toMatchObject({ status: 403 });
  },
);

it.each(['workout', 'recording', 'day'] as const)(
  'rejects changed %s evidence even after another read',
  async (kind) => {
    const { token } = await connect();
    const original = await read(token);
    const sql = connection();
    if (kind === 'workout')
      await mutate({
        ...key(),
        commands: [
          {
            action: 'workout.update',
            id: steady.id,
            expectedRevision: steady.revision,
            values: { title: 'Owner revision' },
          },
        ],
      });
    else if (kind === 'recording')
      await sql`update activity_records.records set revision=revision+1, data=data||jsonb_build_object('revision',revision+1) where id=${river.id}`;
    else
      await sql`update activity_records.records set data=jsonb_set(data,'{localDate}',to_jsonb(${today}::text)) where id=${river.id}`;
    const latest = await read(token);
    await expect(combined(token, original, latest)).rejects.toMatchObject({
      code: kind === 'day' ? 'out_of_scope' : 'stale_context',
    });
  },
);

it.each(['revoked', 'expired', 'narrowed', 'provider disabled'] as const)(
  'rechecks both pending reviews after access is %s',
  async (reason) => {
    const grant = await connect();
    const { id, token } = grant;
    const page = await read(token);
    const edit = await submitProposal(token, edits(page));
    const editRef = { id: edit.id, digest: edit.digest };
    const editReview = await reviewProposal(editRef);
    expect(editReview.applicability).toBe('ready');
    const match = await submitProposal(token, matches(page));
    const matchRef = { id: match.id, digest: match.digest, workoutChoices: [choose(easy, canal)] };
    const matchReview = await reviewProposal(matchRef);
    expect(matchReview.workoutMatches?.ready).toBe(true);
    const sql = connection();
    const saved = () => sql`select data from training.records where kind='workout' order by id`;
    const before = await saved();
    try {
      if (reason === 'revoked') await revokeGrant({ id });
      if (reason === 'expired') await sql`update host.grants set expires_at=now() where id=${id}`;
      if (reason === 'narrowed') {
        await changeWorkoutDates({ id, previous: open, dates: { from: window.from, to: today } });
        await renew(grant);
      }
      if (reason === 'provider disabled')
        await sql`update host.plugin_activation set enabled=false where id='garmin'`;
      expect((await reviewProposal(matchRef)).workoutMatches).toBeUndefined();
      await expect(
        applyProposal({
          ...matchRef,
          ...key(),
          reviewedContextDigest: matchReview.currentContextDigest,
          workoutReviewProof: matchReview.workoutMatches!.proof,
        }),
      ).rejects.toMatchObject({ status: 403 });
      const review = await reviewProposal(editRef);
      if (reason === 'provider disabled') {
        expect(review.applicability).toBe('ready');
        await expect(combined(token, page, page)).rejects.toMatchObject({ code: 'forbidden' });
      } else {
        expect(review.applicability).toBe(reason === 'narrowed' ? 'conflict' : reason);
        await expect(
          applyProposal({
            ...editRef,
            ...key(),
            reviewedContextDigest: editReview.currentContextDigest,
          }),
        ).rejects.toMatchObject({ status: 403 });
      }
      expect(await saved()).toEqual(before);
    } finally {
      if (reason === 'provider disabled')
        await sql`update host.plugin_activation set enabled=true where id='garmin'`;
    }
  },
);
