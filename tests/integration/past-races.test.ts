import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, it, expect } from 'vitest';
import { type PastRaceDraft, activitySchema, profileSchema } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import {
  createGrant,
  raceProposalsForToken,
  pastRacesForToken,
  raceHistoryForToken,
  submitProposal,
  rejectProposal,
  preflightProposal,
  proposalDetails,
  reviewProposal,
  applyProposal,
  revokeGrant,
} from '../../plugins/agent-bridge/service';
import {
  inspectPastRaces,
  savePastRace,
  sourceActivity,
} from '../../plugins/race-analysis/past-races';
import { raceImportIdentities } from '../../plugins/training/public/server';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { mutate, undoChange } from '../../plugins/training/service';
import { syntheticDay } from '../fixtures/historical';
import { POST } from '../../apps/web/app/api/agent/[operation]/route';

const key = () => ({ idempotencyKey: randomUUID() });
const period = { from: '2024-01-01', to: '2024-12-31' };
const date = '2024-07-14';
const draft = (fields: Partial<PastRaceDraft> = {}): PastRaceDraft => ({
  draftRef: randomUUID(),
  title: 'Trail Étoile',
  date,
  raceType: 'trail',
  ...fields,
});
const owner = async (...rows: PastRaceDraft[]) =>
  readSnapshot((tx) => inspectPastRaces(tx, { rows }));
const grant = (create = true, recordings = true, ids: 'all' | string[] = 'all', results = false) =>
  createGrant({
    version: 2,
    label: 'Synthetic past race import',
    ...(create && { raceProposalStatus: true }),
    history: {
      ...period,
      weekStartsOn: 1,
      includeNotes: false,
      categories: recordings ? ['activities'] : [],
      raceHistory: {
        ...period,
        raceIds: ids,
        ...(results && { raceResults: { read: true } }),
        read: true,
        ...(create && { managePastRaces: { from: '2024-05-01', to: period.to } }),
      },
    },
    planning: { from: new Date().toISOString().slice(0, 10), to: null, includeNotes: false },
  });
function api(token: string, rows: PastRaceDraft[]) {
  return request(token, 'past-races', { rows });
}
async function request(token: string, operation: string, body: unknown) {
  return POST(
    new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ operation }) },
  );
}
async function ownerDraft(values: PastRaceDraft) {
  const {
    rows: [row],
  } = await owner(values);
  return { ...key(), values, contextDigest: row!.contextDigest! };
}
async function agentDraft(token: string, values: PastRaceDraft) {
  const response = await api(token, [values]);
  expect(response.status).toEqual(200);
  const {
    rows: [row],
  } = await response.json();
  return {
    ...key(),
    contextDigest: row.contextDigest ?? 'x'.repeat(64),
    summary: 'Add only the missing race.',
    commands: [{ action: 'pastRace.create', values }],
  };
}
const event = (title: string, day = date) =>
  mutate({
    ...key(),
    commands: [
      {
        action: 'event.create',
        values: { id: randomUUID(), title, date: day, kind: 'race', raceType: 'trail' },
      },
    ],
  });
async function run(day = date, index = 21) {
  const a = activitySchema.parse({
    ...syntheticDay(day, index).activities[0],
    id: randomUUID(),
    externalId: randomUUID(),
    title: 'Private synthetic run ' + index,
  });
  await transaction((tx) => recordsRepository.save('activity', a, tx));
  return a;
}
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate race_analysis.reference_efforts,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
});
it('previews list dispositions, saves two events without altering source activities, then safely undoes one', async () => {
  const a = await run();
  await event('Existing', '2024-05-01');
  await event('Valley 10', '2024-05-02');
  await event('Valley 25', '2024-05-02');
  const missing = draft({ activityId: a.id, distanceMeters: 5000, ascentMeters: 0 });
  const manual = draft({
    title: 'No activity',
    date: '2024-09-11',
    sourceUrl: 'https://example.test/results',
    editionId: 'A-42',
  });
  const list = [
    draft({ title: 'Existing', date: '2024-05-01' }),
    missing,
    manual,
    draft({ date: '2024-05-02' }),
    draft({ multiStageTotal: true }),
  ];
  const result = await owner(...list);
  expect(result.rows.map((r) => r.disposition)).toEqual([
    'existing',
    'new',
    'new',
    'ambiguous',
    'blocked',
  ]);
  expect(result.rows[1]?.recordings).toHaveLength(1);
  expect(result.rows[2]?.recordings).toEqual([]);
  const before = await loadWorkspace();
  const input = { ...key(), values: missing, contextDigest: result.rows[1]!.contextDigest };
  const saved = await savePastRace(input);
  expect(await savePastRace(input)).toEqual(saved);
  await savePastRace({ ...key(), values: manual, contextDigest: result.rows[2]!.contextDigest });
  const after = await loadWorkspace();
  expect(after.events).toHaveLength(5);
  expect({ ...after, events: [] }).toEqual({ ...before, events: [] });
  expect(after.events.find((e) => e.id === saved.raceId)).toMatchObject({
    date,
    title: missing.title,
    pastRace: { activityId: a.id, ascentMeters: 0 },
  });
  expect((await owner(...list)).rows.filter((r) => r.disposition === 'existing')).toHaveLength(3);
  expect(
    (await owner({ ...manual, title: 'Renamed', draftRef: randomUUID(), editionId: 'a42' })).rows[0]
      ?.disposition,
  ).toBe('existing');
  expect(
    (await owner({ ...manual, editionId: 'A-43', date: '2024-09-12', draftRef: randomUUID() }))
      .rows[0]?.disposition,
  ).toBe('new');
  await undoChange({ ...key(), id: saved.changeId });
  expect((await loadWorkspace()).activities).toEqual(before.activities);
  expect((await loadWorkspace()).events).toHaveLength(4);
});
it('serializes competing writes and distinguishes same-day variants after renewed confirmation', async () => {
  const values = draft({ distanceMeters: 10000 });
  const data = await ownerDraft(values);
  const attempts = await Promise.allSettled([
    savePastRace(data),
    savePastRace({ ...data, ...key() }),
  ]);
  expect(attempts.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
  await expect(event('TRAIL ETOILE')).rejects.toMatchObject({ code: 'duplicate_race' });
  const alternate = draft({ distanceMeters: 21000 });
  const next = await ownerDraft(alternate);
  await expect(savePastRace(next)).rejects.toMatchObject({ code: 'uncertain_race' });
  await savePastRace({ ...next, confirmedDistinct: true });
  expect((await loadWorkspace()).events).toHaveLength(2);
  expect((await owner(draft({ distanceMeters: 21000 }))).rows[0]?.disposition).toBe('existing');
});
it('lets the owner distinguish an otherwise identical race with a missing course variant', async () => {
  await event('Trail Etoile');
  const short = draft({ variant: 'Junior', distanceMeters: 5000 });
  const row = await ownerDraft(short);
  await expect(savePastRace(row)).rejects.toMatchObject({ code: 'uncertain_race' });
  await savePastRace({ ...row, confirmedDistinct: true });
  expect((await loadWorkspace()).events).toHaveLength(2);
  expect((await owner({ ...short, draftRef: randomUUID() })).rows[0]?.disposition).toBe('existing');
});
it('checks history, creation, activities, clipped dates, ID-only grants, read-only and revoked access', async () => {
  const a = await run();
  const earlier = draft({ date: '2024-02-01' }),
    future = draft({ date: '2099-12-31' }),
    values = draft({ activityId: a.id });
  const read = await grant(false, false);
  const scoped = await pastRacesForToken(read.token, { rows: [values, draft()] });
  expect(scoped.windows).toMatchObject({
    activities: null,
    results: null,
    create: null,
    races: period,
  });
  expect(scoped.rows[0]).toMatchObject({ disposition: 'blocked', recordings: null });
  expect(JSON.stringify(scoped)).not.toContain(a.id);
  expect(JSON.stringify(scoped)).not.toContain(a.title);
  await expect(
    submitProposal(read.token, await agentDraft(read.token, draft())),
  ).rejects.toMatchObject({ code: 'forbidden' });
  const allowed = await grant();
  const facts = await pastRacesForToken(allowed.token, { rows: [earlier, future, values] });
  expect(facts.windows.create?.from).toEqual('2024-05-01');
  expect(facts.rows[2]?.recordings?.[0]?.id).toBe(a.id);
  for (const d of [earlier, future])
    await expect(
      submitProposal(allowed.token, await agentDraft(allowed.token, d)),
    ).rejects.toMatchObject({ code: 'forbidden' });
  const selected = await event('Visible', '2024-07-15');
  const limited = await grant(false, true, [selected.changes[0]!.id]);
  const probes = [draft(), draft({ title: 'Visible', date: '2024-07-15' })];
  const preview = async () => (await api(limited.token, probes)).json();
  const baseline = await preview();
  const hidden = await event('Hidden original');
  await event('Unshared same day', '2024-07-15');
  const privateRow = await preview();
  expect(privateRow).toEqual(baseline);
  expect(privateRow.rows[1]).toMatchObject({
    disposition: 'existing',
    existing: [{ title: 'Visible' }],
  });
  expect(privateRow.rows[0]?.disposition).toBe('blocked');
  expect(JSON.stringify(privateRow)).not.toContain(hidden.changes[0]!.id);
  expect(JSON.stringify(privateRow)).not.toContain('Hidden original');
  await revokeGrant({ id: allowed.grant.id });
  expect((await api(allowed.token, [draft()])).status).toBe(401);
});
it('keeps unsourced editions distinct in a list and after saving while deduplicating the same provider', async () => {
  const rows = [
    draft({ editionId: '2024' }),
    draft({ editionId: '2024', title: 'Another race', date: '2024-07-15', raceType: 'road' }),
    draft({ editionId: '2024', date: '2024-07-16', sourceUrl: 'https://a.test/results' }),
    draft({ editionId: '2024', date: '2024-07-17', sourceUrl: 'https://b.test/results' }),
    draft({ editionId: '2024', date: '2024-07-18', sourceUrl: 'https://A.test/edition' }),
  ];
  const checked = await owner(...rows);
  expect(checked.rows.map((r) => r.disposition)).toEqual(['new', 'new', 'new', 'new', 'blocked']);
  for (const [i, values] of rows.slice(0, 4).entries())
    await savePastRace({ ...key(), values, contextDigest: checked.rows[i]!.contextDigest });
  const result = await owner({ ...rows[4]!, draftRef: randomUUID() });
  expect(result.rows[0]?.disposition).toBe('existing');
  expect(result.rows[0]?.existing[0]?.date).toBe('2024-07-16');
  expect((await loadWorkspace()).events).toHaveLength(4);
});
it('excludes withheld edition fields from matching decisions and reasons before classification', async () => {
  const existing = await event('Trail Étoile');
  const id = existing.changes[0]!.id;
  const limited = await grant();
  const full = await grant(true, true, 'all', true);
  const values = draft({ distanceMeters: 10000, variant: 'Loop' });
  const preview = async (token: string) => (await api(token, [values])).json();
  const baseline = await preview(limited.token);
  expect(baseline.rows[0].disposition).toBe('ambiguous');
  for (const [revision, variant, distanceMeters] of [
    [1, 'Loop', 10000],
    [2, 'Ridge', 24000],
  ] as const) {
    await mutate({
      ...key(),
      commands: [
        {
          action: 'event.update',
          id,
          expectedRevision: revision,
          values: { raceEdition: { series: 'Series', variant, distanceMeters } },
        },
      ],
    });
    expect(await preview(limited.token)).toEqual(baseline);
    expect((await preview(full.token)).rows[0].disposition).toBe(
      revision === 1 ? 'existing' : 'ambiguous',
    );
    await expect(
      submitProposal(limited.token, await agentDraft(limited.token, values)),
    ).rejects.toMatchObject({ code: 'uncertain_race' });
  }
});
it('keeps hidden source evidence out of preview, preflight, submission and agent status, while blocking owner Apply', async () => {
  const previous = draft({
    title: 'Not disclosed',
    date: '2023-02-25',
    sourceUrl: 'https://example.test/results',
    editionId: 'TR-7',
  });
  const { token } = await grant();
  const values = draft({ sourceUrl: 'https://example.test/results/season-24', editionId: 'tr 7' });
  const preview = async () => (await api(token, [values])).json();
  const original = await preview();
  expect(original.rows[0]).toMatchObject({
    disposition: 'new',
    existing: [],
    contextDigest: expect.any(String),
  });
  const input = await agentDraft(token, values);
  const previewGuard = async () => (await preflightProposal(token, input)).status;
  expect(await previewGuard()).toBe('checked');
  const { id, digest } = await submitProposal(token, input);
  const status = async () => (await request(token, 'race-proposals', { proposalId: id })).json();
  const blocked = async () => {
    const conflicts = [];
    for (const operation of ['propose-check', 'propose']) {
      const response = await request(token, operation, { ...input, ...key() });
      expect(response.status).toBe(409);
      const error = await response.json();
      expect(error).toMatchObject({ error: { code: 'race_proposal_pending' } });
      conflicts.push(error);
    }
    return conflicts;
  };
  const before = await status();
  expect(before).toMatchObject({
    items: [{ proposalId: id, status: 'pending', evidence: 'current' }],
  });
  const alreadyPending = await blocked();
  const { currentContextDigest } = await reviewProposal({ id, digest });
  const saved = await savePastRace(await ownerDraft(previous));
  expect(await preview()).toEqual(original);
  expect(await status()).toEqual(before);
  expect(await blocked()).toEqual(alreadyPending);
  expect(await submitProposal(token, input)).toMatchObject({ id, digest });
  expect((await raceProposalsForToken(token, { status: 'pending' })).items).toHaveLength(1);
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toMatchObject([{ code: 'uncertain_race' }]);
  await expect(
    applyProposal({
      id,
      digest,
      ...key(),
      confirmedPastRace: true,
      reviewedContextDigest: currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'uncertain_race' });
  await rejectProposal({ id });
  await expect(submitProposal(token, { ...input, ...key() })).rejects.toMatchObject({
    code: 'race_proposal_rejected',
  });
  expect(await submitProposal(token, { ...input, ...key(), retryRejected: id })).toMatchObject({
    status: 'pending',
  });
  // A normal date/title edit moves this race into scope. Private source identity
  // is still withheld even for a connection that can now see the race itself.
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: saved.raceId,
        expectedRevision: 1,
        values: { date: '2024-05-30', title: 'Visible now' },
      },
    ],
  });
  expect(await preview()).toEqual(original);
  const exposed = draft({
    date: '2024-05-30',
    title: 'Visible now',
    sourceUrl: values.sourceUrl,
    editionId: values.editionId,
  });
  const row = await api(token, [exposed]);
  expect((await row.json()).rows[0].existing).toEqual([
    expect.objectContaining({
      id: saved.raceId,
      reason: 'Same date, name and type with no conflicting variant',
    }),
  ]);
  expect((await loadWorkspace()).events).toHaveLength(1);
});
it('refuses expired access between exact review and apply', async () => {
  const access = await grant();
  const { id, digest } = await submitProposal(
    access.token,
    await agentDraft(access.token, draft()),
  );
  const { currentContextDigest } = await reviewProposal({ id, digest });
  await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${access.grant.id}`;
  await expect(
    applyProposal({
      id,
      digest,
      ...key(),
      confirmedPastRace: true,
      reviewedContextDigest: currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
  expect((await loadWorkspace()).events).toHaveLength(0);
});
it('preflights, rejects, creates, replays and undoes an event outside the planning window with explicit owner confirmation', async () => {
  const { token } = await grant();
  const values = draft({
    editionId: 'Only visible to owner',
    sourceUrl: 'https://example.test/entries',
  });
  const input = await agentDraft(token, values);
  expect(await preflightProposal(token, input)).toMatchObject({
    status: 'checked',
    pastRace: { before: null, after: { date } },
  });
  await expect(
    preflightProposal(token, { ...input, commands: [...input.commands, ...input.commands] }),
  ).rejects.toMatchObject({ code: 'mixed_past_races' });
  const skipped = await submitProposal(token, input);
  const check = async () =>
    (await raceProposalsForToken(token, { draftRef: values.draftRef, proposalId: skipped.id }))
      .items[0];
  expect((await check())?.targets).toEqual([{ kind: 'pastRace', draftRef: values.draftRef }]);
  const other = await agentDraft(token, { ...values, draftRef: randomUUID() });
  await expect(preflightProposal(token, other)).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  await expect(
    preflightProposal(token, { ...other, replaces: [skipped.id] }),
  ).rejects.toMatchObject({ code: 'race_proposal_pending' });
  await rejectProposal({ id: skipped.id });
  expect((await loadWorkspace()).events).toHaveLength(0);
  expect(await check()).toMatchObject({ status: 'rejected', nextStep: 'askOwner' });
  await expect(submitProposal(token, other)).rejects.toMatchObject({
    code: 'race_proposal_rejected',
  });
  const updated = { ...input, ...key(), retryRejected: skipped.id };
  const proposal = await submitProposal(token, updated);
  expect(await submitProposal(token, updated)).toEqual(proposal);
  expect(proposal).toMatchObject({
    status: 'pending',
    ownerPath: '/agent?proposal=' + proposal.id,
    draftRef: values.draftRef,
  });
  expect((await proposalDetails({ id: proposal.id })).changes).toHaveLength(1);
  const { id, digest } = proposal;
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  const request = { id, digest, ...key(), reviewedContextDigest: review.currentContextDigest };
  await expect(applyProposal(request)).rejects.toMatchObject({ code: 'confirmation_required' });
  const apply = { ...request, confirmedPastRace: true };
  const receipt = await applyProposal(apply);
  expect(await applyProposal(apply)).toEqual(receipt);
  const page = await raceHistoryForToken(token, {});
  expect(page.rows).toHaveLength(1);
  expect(page.rows[0]).toMatchObject({
    id: receipt.changes[0]?.id,
    date,
    status: 'unknown',
    hasActivity: false,
    hasRoute: false,
  });
  expect(JSON.stringify(page)).not.toContain('Only visible to owner');
  expect((await pastRacesForToken(token, { rows: [values] })).rows[0]?.existing[0]?.id).toBe(
    page.rows[0]!.id,
  );
  const current = async () =>
    (await raceProposalsForToken(token, { draftRef: values.draftRef, proposalId: proposal.id }))
      .items[0];
  expect((await current())?.targets).toEqual([
    { kind: 'pastRace', draftRef: values.draftRef, raceId: page.rows[0]!.id },
  ]);
  await undoChange({ ...key(), id: receipt.id });
  expect((await current())?.targets).toEqual([{ kind: 'pastRace', draftRef: values.draftRef }]);
  expect((await loadWorkspace()).events).toHaveLength(0);
});
it('rechecks altered evidence, concurrent owner creation and revocation before apply', async () => {
  const a = await run();
  const access = await grant();
  const values = draft({ activityId: a.id });
  const proposal = await submitProposal(access.token, await agentDraft(access.token, values));
  const { id, digest } = proposal;
  const review = await reviewProposal({ id, digest });
  const apply = {
    id,
    digest,
    ...key(),
    confirmedPastRace: true,
    reviewedContextDigest: review.currentContextDigest,
  };
  await transaction((tx) =>
    recordsRepository.save('activity', { ...a, revision: 2, durationSeconds: 3600 }, tx),
  );
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'stale_context' });
  await event('Trail Etoile');
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'duplicate_race' });
  await revokeGrant({ id: access.grant.id });
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'invalid_grant' });
  expect((await loadWorkspace()).events).toHaveLength(1);
});
it('protects later reviews, course records and independent edits during undo', async () => {
  const { raceId, changeId } = await savePastRace(await ownerDraft(draft()));
  const undo = () => undoChange({ ...key(), id: changeId });
  const later = await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.create',
        values: { eventId: raceId, raceDate: date, planned: null, outcome: 'finished' },
      },
    ],
  });
  await expect(undo()).rejects.toMatchObject({
    code: 'undo_conflict',
    message: expect.stringMatching(/review/),
  });
  await undoChange({ ...key(), id: later.id });
  await connection()`insert into race_analysis.courses(race_id,revision) values(${raceId},1)`;
  await expect(undo()).rejects.toMatchObject({
    code: 'undo_conflict',
    message: expect.stringMatching(/course/),
  });
  await connection()`delete from race_analysis.courses where race_id=${raceId}`;
  await mutate({
    ...key(),
    commands: [
      { action: 'event.update', id: raceId, expectedRevision: 1, values: { title: 'A new name' } },
    ],
  });
  await expect(undo()).rejects.toMatchObject({ code: 'undo_conflict' });
  expect((await loadWorkspace()).events[0]?.pastRace).toBeDefined();
  expect((await owner(draft())).rows[0]?.disposition).toBe('existing');
});
it('uses the owner timezone at midnight and withholds runs outside either activity date', async () => {
  const sql = connection();
  await sql`insert into athlete.records(kind,id,revision,data) values('profile','owner',1,${sql.json(profileSchema.parse({ id: 'owner', revision: 1, timezone: 'Europe/Paris' }))})`;
  const a = await run('2024-12-31');
  await transaction((tx) =>
    recordsRepository.save(
      'activity',
      { ...a, revision: 2, startedAt: '2024-12-31T23:10:00.000Z' },
      tx,
    ),
  );
  expect(await readSnapshot((tx) => sourceActivity(tx, a.id))).toMatchObject({
    localDate: '2025-01-01',
    start: '00:10',
  });
  const values = draft({ activityId: a.id, date: '2024-12-31' });
  expect((await owner(values)).rows[0]?.disposition).toBe('ambiguous');
  const { token } = await grant();
  const row = (await pastRacesForToken(token, { rows: [values] })).rows[0];
  expect(row).toMatchObject({ disposition: 'blocked', recordings: null });
  expect(JSON.stringify(row)).not.toContain(a.id);
});
it('shows no historical import window when the grant covers today only', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const { token } = await createGrant({
    version: 2,
    label: 'Today',
    history: {
      from: today,
      to: today,
      weekStartsOn: 1,
      includeNotes: false,
      categories: ['activities'],
      raceHistory: { from: today, to: today, raceIds: 'all', read: true },
    },
    planning: null,
  });
  const result = await pastRacesForToken(token, { rows: [draft({ date: today })] });
  expect(result.windows).toMatchObject({
    create: null,
    races: null,
    activities: null,
    results: null,
  });
  expect(result.rows[0]?.disposition).toBe('blocked');
});
it('allows only eligible imported runs or hikes as source evidence', async () => {
  const a = await run();
  expect(await readSnapshot((tx) => sourceActivity(tx, a.id))).toMatchObject({
    localDate: date,
    start: '08:00',
  });
  const ride = syntheticDay(date, 33).activities[1]!;
  await transaction((tx) => recordsRepository.save('activity', ride, tx));
  await expect(readSnapshot((tx) => sourceActivity(tx, ride.id))).rejects.toMatchObject({
    code: 'activity_unavailable',
  });
});

it('carries an imported edition into an exact result without sharing the runner in import previews', async () => {
  const values = draft({
    editionId: 'tr 7',
    variant: 'North #7: 20 km / loop',
    sourceUrl: 'https://timing.example.test/north',
  });
  const first = (await owner(values)).rows[0]!;
  const { raceId } = await savePastRace({ ...key(), values, contextDigest: first.contextDigest });
  const selected = {
    kind: 'organizer',
    provider: 'North Timing',
    url: values.sourceUrl!,
    date: values.date,
    eventName: values.title,
    variant: values.variant!,
    editionRef: values.editionId!,
    runnerRef: 'PRIVATE-RUNNER-7',
  };
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: raceId,
        expectedRevision: 1,
        values: { resultDesignation: selected },
      },
    ],
  });
  const scoped = { ...period, raceIds: [raceId], editions: true };
  for (const scope of ['owner', scoped] as const) {
    const rows = await readSnapshot((tx) => raceImportIdentities(tx, [date], [], scope));
    expect(rows[0]?.event.id).toBe(raceId);
    expect(rows[0]?.event).not.toHaveProperty('resultDesignation');
  }
  const { token } = await grant(false, false, [raceId], true);
  const preview = await pastRacesForToken(token, { rows: [values] });
  expect(preview.rows[0]?.existing[0]?.id).toBe(raceId);
  expect(JSON.stringify(preview)).not.toContain(selected.runnerRef);
  const access = await createGrant({
    version: 2,
    label: 'Imported results',
    planning: null,
    history: {
      ...period,
      weekStartsOn: 1,
      includeNotes: false,
      categories: [],
      raceHistory: {
        ...period,
        raceIds: [raceId],
        read: true,
        raceResults: { read: true, structured: true, published: true, propose: true },
      },
    },
  });
  const result = (await raceHistoryForToken(access.token, {})).rows[0]!.result!;
  expect(result.designation).toEqual(selected);
  const source = { ...selected, checkedOn: date };
  const proposal = await submitProposal(access.token, {
    ...key(),
    summary: 'Review north finish',
    contextDigest: result.contextDigest,
    commands: [
      {
        action: 'raceResult.patch',
        raceId,
        source,
        values: { outcome: 'finished', genderRank: 21 },
      },
    ],
  });
  const ref = { id: proposal.id, digest: proposal.digest };
  const reviewed = await reviewProposal(ref);
  expect(reviewed.applicability).toBe('ready');
  await applyProposal({
    ...key(),
    ...ref,
    reviewedContextDigest: reviewed.currentContextDigest,
    confirmedRaceResult: true,
  });
  expect((await raceHistoryForToken(access.token, {})).rows[0]!.result).toMatchObject({
    genderRank: 21,
    evidence: [{ source }],
  });
});
