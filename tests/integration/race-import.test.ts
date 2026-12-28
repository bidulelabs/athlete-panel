import { savedRole } from '../fixtures/agent-roles';
import { todayInTimeZone } from '../../plugins/training/dates';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import { activitySchema, type RaceImportRow, type ImportChoice } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { seedProviders } from '../support/providers';
import { syntheticGpx } from '../fixtures/race-analysis';
import { loadWorkspace } from '../../instance/services';
import { RateLimitError } from '../../packages/host/src/errors';
import { failure as httpFailure } from '../../packages/host/src/http';
import { migrate } from '../../packages/host/src/migrations';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { mutate, undoChange } from '../../plugins/training/service';
import {
  createGrant,
  raceProposalsForToken,
  raceHistoryForToken,
  raceMatchesForToken,
  submitProposal,
  proposalDetails,
  applyProposal,
  revokeGrant,
  rejectProposal,
} from '../../plugins/agent-bridge/service';
import {
  checkImportForToken,
  submitImport,
  inspectImport,
  previewImport,
  applyImport,
  importStatusForToken,
} from '../../plugins/agent-bridge/race-import';
import { POST } from '../../apps/web/app/api/agent/[operation]/route';

const provider = vi.hoisted(() =>
  vi.fn<typeof import('../../plugins/garmin/public/server').downloadGarminRaceFile>(),
);
vi.mock('../../plugins/garmin/public/server', async (original) => ({
  ...(await original<typeof import('../../plugins/garmin/public/server')>()),
  garminRaceAccess: () => ({ revision: 'fixture', status: () => 'ready' }),
  downloadGarminRaceFile: provider,
}));
const key = () => ({ idempotencyKey: randomUUID() });
const period = { from: '2024-01-01', to: '2024-12-31' };
const date = (i: number) => '2024-06-' + String(i).padStart(2, '0');
const approved = (ref: string, extra: Partial<ImportChoice> = {}): ImportChoice => ({
  ref,
  confirmIdentity: true,
  confirmFacts: true,
  includeTrack: false,
  keepFields: [],
  replaceFields: [],
  ...extra,
});
const result: RaceImportRow['result'] = {
  source: 'owner',
  values: { outcome: 'finished', officialSeconds: 3995, overallRank: 5, overallFieldSize: 200 },
};
const connect = (
  routes = true,
  status = true,
  results = true,
  ids: 'all' | string[] = 'all',
  published = true,
) =>
  createGrant({
    version: 2,
    label: 'Synthetic season review',
    ...(status && { raceProposalStatus: true }),
    history: {
      ...period,
      weekStartsOn: 1,
      includeNotes: false,
      categories: ['activities'],
      raceMatching: { raceIds: ids, propose: true, importRoutes: routes },
      raceHistory: {
        ...period,
        read: true,
        raceIds: ids,
        ...(ids === 'all' && { managePastRaces: period }),
        ...(results && {
          raceResults: {
            read: true,
            structured: true,
            propose: true,
            ...(published && { published: true }),
          },
        }),
      },
    },
    planning: null,
  });
function api(token: string, operation: string, body: unknown) {
  return POST(
    new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ operation }) },
  );
}
async function recording(day: string, gps = true) {
  const a = activitySchema.parse({
    id: randomUUID(),
    revision: 1,
    provider: 'garmin',
    externalId: 'private-source-' + randomUUID(),
    title: 'Private watch name',
    sport: 'running',
    startedAt: day + 'T07:00:00Z',
    localDate: day,
    dateSource: 'provider',
    durationSeconds: 4000,
    distanceMeters: 12000,
    elevationMeters: null,
    averageHeartRateBpm: null,
    garminRouteAvailable: gps,
  });
  await transaction((tx) => recordsRepository.save('activity', a, tx));
  return a.id;
}
async function existing(day: string, plan = true) {
  const raceId = randomUUID();
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.create',
        values: { id: raceId, date: day, title: 'River ' + day, kind: 'race' },
      },
    ],
  });
  if (plan)
    await mutate({
      ...key(),
      commands: [
        {
          action: 'racePlan.create',
          values: { eventId: raceId, courseId: null, startTime: '07:00' },
        },
      ],
    });
  return raceId;
}
async function link(
  i: number,
  options: { plan?: boolean; gps?: boolean; download?: boolean } = {},
): Promise<RaceImportRow> {
  const day = date(i);
  return {
    ref: randomUUID(),
    raceId: await existing(day, options.plan),
    evidence: 'Confirmed date and start',
    link: {
      activityId: await recording(day, options.gps),
      route: options.download ? 'provider' : 'none',
    },
  };
}
async function draft(i: number): Promise<RaceImportRow> {
  const day = date(i),
    ref = randomUUID(),
    activityId = await recording(day);
  return {
    ref,
    create: { date: day, title: 'Hill trail ' + i, raceType: 'trail', activityId, draftRef: ref },
    evidence: 'Verified bib',
    link: { activityId, route: 'none' },
    result,
  };
}
async function submit(token: string, rows: RaceImportRow[], options = {}) {
  const check = await checkImportForToken(token, { rows });
  const request = {
    rows,
    summary: 'Review these races',
    contextDigest: check.contextDigest,
    ...key(),
    ...options,
  };
  const { id, digest } = await submitImport(token, request);
  const target = { id, digest };
  return { target, check, request };
}
async function selection(target: { id: string; digest: string }, selected: ImportChoice[]) {
  const inspected = await inspectImport(target);
  const input = { ...target, selected, contextDigest: inspected.contextDigest };
  const preview = await previewImport(input);
  return { preview, apply: { ...input, version: preview.version, ...key() } };
}
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
afterAll(closeDatabase);
beforeEach(async () => {
  provider.mockReset().mockResolvedValue({
    name: 'original.gpx',
    bytes: Buffer.from(syntheticGpx({ km: 12, count: 125 })),
  });
  await connection()`truncate activity_records.recording_data,activity_records.race_recordings,race_analysis.reference_efforts,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
});

it('links six recordings and freezes two first reviews from their intended recordings in one approval', async () => {
  const { token } = await connect();
  const rows: RaceImportRow[] = [];
  for (let i = 1; i <= 6; i++) rows.push({ ...(await link(i)), ...(i < 3 && { result }) });
  const { target, check, request } = await submit(token, rows);
  expect(check.counts).toEqual({ selected: 6, links: 6, results: 2, creations: 0, downloads: 0 });
  expect((await api(token, 'race-import', request)).status).toBe(200);
  expect((await raceProposalsForToken(token, { raceId: rows[0]!.raceId })).items).toMatchObject([
    { proposalId: target.id, evidence: 'current' },
  ]);
  await expect(applyProposal({ ...target, ...key() })).rejects.toMatchObject({
    code: 'selection_required',
  });
  const selected = rows.map((r) => approved(r.ref));
  await expect(
    selection(target, [approved(rows[0]!.ref, { confirmFacts: false })]),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  const { preview, apply } = await selection(target, selected);
  expect(preview.rows[0]?.watchSeconds).toBe(4000);
  await expect(applyImport({ ...apply, selected: selected.slice(0, 1) })).rejects.toMatchObject({
    code: 'stale_context',
  });
  const saved = await applyImport(apply);
  expect(await applyImport(apply)).toEqual(saved);
  const state = await loadWorkspace();
  expect(state.raceLinks).toHaveLength(6);
  expect(state.raceReviews).toHaveLength(2);
  for (const review of state.raceReviews) {
    expect(review.activity?.id).toBe(
      rows.find((r) => r.raceId === review.eventId)!.link!.activityId,
    );
    expect(review.officialSeconds).toBe(3995);
    expect(review.planned).toBeTruthy();
  }
  expect((await api(token, 'race-import-status', { proposalId: target.id })).status).toBe(200);
  expect((await proposalDetails({ id: target.id })).raceImport?.counts.selected).toBe(6);
  await undoChange({ id: saved.id, ...key() });
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  expect((await importStatusForToken(token, { proposalId: target.id })).status).toBe('undone');
  expect(provider).not.toHaveBeenCalled();
});

it('resolves a stable reference once and protects the recording and later edits on undo', async () => {
  const { token } = await connect();
  const created = await draft(1);
  const skipped = await draft(3);
  const uncertain = await link(6, { plan: false });
  const { target, request, check } = await submit(token, [created, skipped, uncertain]);
  expect(check.counts.selected).toBe(0);
  expect(check.rows[2]?.group).toBe('attention');
  expect(await submitImport(token, request)).toMatchObject(target);
  const { apply, preview } = await selection(target, [approved(created.ref)]);
  expect(preview.counts).toEqual({ selected: 1, links: 1, results: 1, creations: 1, downloads: 0 });
  const saved = await applyImport(apply);
  const state = await loadWorkspace();
  const race = state.events.find((e) => e.pastRace?.draftRef === created.ref)!;
  expect(state.events).toHaveLength(2);
  expect(state.raceLinks).toMatchObject([
    { eventId: race.id, activityId: created.link!.activityId },
  ]);
  expect(state.raceReviews).toMatchObject([
    { eventId: race.id, activity: { id: created.link!.activityId } },
  ]);
  const receipt = await importStatusForToken(token, { proposalId: target.id });
  expect(receipt.rows[0]).toMatchObject({ decision: 'applied', raceId: race.id, ref: created.ref });
  expect(receipt.rows[1]?.raceId).toBeUndefined();
  expect(receipt.rows[2]?.decision).toBe('unresolved');
  const lookup = (where: Record<string, string>) =>
    raceProposalsForToken(token, { proposalId: target.id, ...where });
  expect((await lookup({ raceId: race.id })).items[0]?.targets).toEqual(
    ['pastRace', 'raceLink', 'raceResult'].map((kind) => ({
      kind,
      raceId: race.id,
      draftRef: created.ref,
    })),
  );
  expect((await lookup({ draftRef: skipped.ref })).items).toHaveLength(0);
  expect((await lookup({ raceId: uncertain.raceId! })).items).toHaveLength(0);
  await undoChange({ id: saved.id, ...key() });
  expect((await lookup({ draftRef: created.ref })).items[0]?.targets).toEqual(
    ['pastRace', 'raceLink', 'raceResult'].map((kind) => ({ kind, draftRef: created.ref })),
  );
  expect((await lookup({ draftRef: skipped.ref })).items).toHaveLength(0);
  expect((await loadWorkspace()).events).toHaveLength(1);
  expect(await connection()`select id from activity_records.records`).toHaveLength(3);
  const second = await submit(token, [skipped]);
  const applied = await applyImport(
    (await selection(second.target, [approved(skipped.ref)])).apply,
  );
  const event = (await loadWorkspace()).events.find((e) => e.pastRace)!;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: event.id,
        expectedRevision: event.revision,
        values: { title: 'Owner correction' },
      },
    ],
  });
  await expect(undoChange({ id: applied.id, ...key() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
});
it('can reimport the same draft after undo without reclaiming tombstones or changing match evidence', async () => {
  const { token } = await connect();
  const row = await draft(1);
  const previous = new Set<string>();
  for (const attempt of [1, 2]) {
    const { target, request, check } = await submit(token, [row]);
    expect(await submitImport(token, request)).toMatchObject(target);
    expect((await inspectImport(target)).refreshed).toBe(false);
    expect((await checkImportForToken(token, { rows: [row] })).contextDigest).toBe(
      check.contextDigest,
    );
    const status = await importStatusForToken(token, { proposalId: target.id });
    expect(status.recovery).toContain('Ask the owner to review');
    const { apply, preview } = await selection(target, [approved(row.ref)]);
    expect(preview.refreshed).toBe(false);
    const saved = await applyImport(apply);
    expect(await applyImport(apply)).toEqual(saved);
    const state = await loadWorkspace();
    for (const records of [state.events, state.raceLinks, state.raceReviews]) {
      expect(records).toHaveLength(1);
      expect(previous.has(records[0]!.id)).toBe(false);
      previous.add(records[0]!.id);
    }
    const race = state.events[0]!;
    expect(race.pastRace?.draftRef).toBe(row.ref);
    expect(state.raceLinks[0]?.eventId).toBe(race.id);
    expect(state.raceReviews[0]?.eventId).toBe(race.id);
    if (attempt === 1) await undoChange({ id: saved.id, ...key() });
  }
});

it('rechecks the same clipped history at race route dispatch', async () => {
  const today = todayInTimeZone();
  const { token } = await createGrant({
    label: 'Selected race history',
    version: 2,
    history: {
      from: null,
      to: today,
      weekStartsOn: 1,
      categories: ['activities', 'training'],
      raceMatching: { raceIds: 'all', propose: true, importRoutes: true },
      raceHistory: { ...period, read: true, raceIds: 'all' },
    },
    planning: {
      from: today,
      to: null,
      workoutDates: { from: date(1), to: date(10) },
    },
  });
  const row = await link(1, { download: true });
  const { target } = await submit(token, [row]);
  const { apply } = await selection(target, [approved(row.ref, { includeTrack: true })]);
  expect((await applyImport(apply)).receipt.counts.links).toBe(1);
  expect(provider).toHaveBeenCalledTimes(1);
});

it('reimports the same GPS request after undo, retaining both immutable assets and reusing cached bytes', async () => {
  const { token } = await connect();
  const row = await link(1, { download: true });
  const retained = new Set<string>();
  for (const attempt of [1, 2]) {
    const { target, request } = await submit(token, [row]);
    expect(await submitImport(token, request)).toMatchObject(target);
    const { apply, preview } = await selection(target, [approved(row.ref, { includeTrack: true })]);
    expect(preview.refreshed).toBe(false);
    expect(preview.counts.downloads).toBe(attempt === 1 ? 1 : 0);
    const saved = await applyImport(apply);
    expect(await applyImport(apply)).toEqual(saved);
    expect(provider).toHaveBeenCalledTimes(1);
    const assets = await connection()`select id from race_analysis.assets`;
    const records =
      await connection()`select recording_id as id from activity_records.race_recordings`;
    expect(assets).toHaveLength(attempt);
    expect(records).toHaveLength(attempt);
    for (const { id } of assets) retained.add(id);
    expect(new Set(records.map((r) => r.id))).toEqual(retained);
    if (attempt === 1) await undoChange({ id: saved.id, ...key() });
  }
});
it('projects only shared discrepancies and freezes the warnings for each selected correction or clearing', async () => {
  const { token } = await connect();
  const raceId = await existing(date(1));
  const row: RaceImportRow = {
    ref: randomUUID(),
    raceId,
    evidence: 'Source totals',
    result: {
      source: 'owner',
      values: {
        outcome: 'finished',
        officialSeconds: 3600,
        starters: 100,
        finishers: 90,
        dnfs: 20,
      },
    },
  };
  const mismatch = ['Finishers plus DNFs differ from starters. Verify the reported populations.'];
  const first = await submit(token, [row]);
  expect(first.check.rows[0]?.discrepancies).toEqual(mismatch);
  const review = await selection(first.target, [approved(row.ref)]);
  expect(review.preview.rows[0]?.current?.discrepancies).toEqual([]);
  expect(review.preview.rows[0]?.discrepancies).toEqual(mismatch);
  expect((await applyImport(review.apply)).receipt.rows[0]?.discrepancies).toEqual(mismatch);
  const narrow = await connect(true, true, true, 'all', false);
  const input = { ...row, result: { source: 'owner' as const, values: { overallRank: 5 } } };
  const withheld = await checkImportForToken(narrow.token, { rows: [input] });
  expect(withheld.rows[0]?.discrepancies).toBeUndefined();
  expect(withheld.rows[0]?.current?.discrepancies).toBeUndefined();
  expect(JSON.stringify(withheld)).not.toContain('Finishers');
  await expect(checkImportForToken(narrow.token, { rows: [row] })).rejects.toMatchObject({
    code: 'forbidden',
  });
  const correction = (dnfs: number | null) => ({
    ...input,
    result: { ...input.result, values: { overallRank: 5, dnfs } },
  });
  const clear = await submit(token, [correction(null)]);
  const replace = [approved(row.ref, { replaceFields: ['dnfs'] })];
  const cleared = await selection(clear.target, replace);
  expect(cleared.preview.rows[0]?.discrepancies).toEqual([
    'Incomplete totals. Missing counts remain unknown.',
  ]);
  const fixed = await submit(token, [correction(10)], { replaces: [clear.target.id] });
  expect(fixed.check.rows[0]?.discrepancies).toEqual([]);
  const kept = await selection(fixed.target, [approved(row.ref, { keepFields: ['dnfs'] })]);
  expect(kept.preview.rows[0]?.discrepancies).toEqual(mismatch);
  const corrected = await selection(fixed.target, replace);
  expect(corrected.preview.rows[0]?.current?.discrepancies).toEqual(mismatch);
  expect(corrected.preview.rows[0]?.discrepancies).toEqual([]);
  expect((await applyImport(corrected.apply)).receipt.rows[0]?.discrepancies).toEqual([]);
});

it('binds two whole matching windows, including untouched members, for a 21-row approval', async () => {
  const { token } = await connect();
  const rows: RaceImportRow[] = [];
  for (let i = 1; i <= 21; i++) rows.push(await link(i));
  const { target, check } = await submit(token, rows);
  expect(check.windows).toMatchObject([
    { batch: 1, size: 20 },
    { batch: 2, size: 1 },
  ]);
  const choices = rows.map((r) => approved(r.ref));
  const { apply } = await selection(target, choices);
  await existing('2024-06-22');
  await expect(applyImport(apply)).rejects.toMatchObject({ code: 'stale_context' });
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  const refreshed = await selection(target, choices);
  expect(refreshed.preview.refreshed).toBe(true);
  expect((await applyImport(refreshed.apply)).receipt.counts.links).toBe(21);
  const query = { proposalId: target.id };
  const first = await importStatusForToken(token, query);
  expect(first.rows).toHaveLength(10);
  const second = await importStatusForToken(token, { ...query, page: first.nextPage });
  expect(second.rows).toHaveLength(10);
  const last = await importStatusForToken(token, { ...query, page: second.nextPage });
  expect(last.rows).toHaveLength(1);
  expect(last.nextPage).toBeNull();
});

it('preflights, revises and rejects without downloading and prevents duplicate drafts with new references', async () => {
  const { token } = await connect();
  const row = await link(1, { download: true });
  const { target, request } = await submit(token, [row]);
  const renamed = { ...row, ref: randomUUID(), evidence: 'Same evidence, different words' };
  await expect(submit(token, [renamed], { replaces: [target.id] })).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  await expect(submitImport(token, { ...request, ...key() })).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  const revision = await submit(token, [{ ...row, result }], { replaces: [target.id] });
  await selection(revision.target, [approved(row.ref, { includeTrack: true })]);
  await rejectProposal({ id: revision.target.id });
  await rejectProposal({ id: target.id });
  await expect(submit(token, [row])).rejects.toMatchObject({ code: 'race_proposal_rejected' });
  await submit(token, [row], { retryRejected: target.id });
  expect(provider).not.toHaveBeenCalled();
});
it('rolls back a failed file, names the affected race, retries a link-only subset and replays without another download', async () => {
  const { token } = await connect();
  const a = await link(1, { download: true }),
    b = await link(2, { download: true }),
    c = await link(3);
  const { target } = await submit(token, [a, b, c]);
  const choices = [a, b].map((r) => approved(r.ref, { includeTrack: true }));
  const { apply } = await selection(target, choices);
  expect(provider).not.toHaveBeenCalled();
  const file = { name: 'track.gpx', bytes: Buffer.from(syntheticGpx({ km: 12, count: 125 })) };
  provider.mockResolvedValueOnce(file).mockRejectedValueOnce(new RateLimitError(90));
  const limited = await applyImport(apply).catch(httpFailure);
  expect(limited).toBeInstanceOf(Response);
  const response = limited as Response;
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('90');
  expect(await response.json()).toMatchObject({
    error: {
      code: 'rate_limited',
      message: expect.stringContaining('River ' + date(2) + ' (' + date(2) + ')'),
      details: { retryAfterSeconds: 90 },
    },
  });
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(0);
  provider.mockResolvedValueOnce(file).mockRejectedValueOnce(new Error('synthetic failure'));
  const failure = await applyImport(apply).catch((e: Error) => e);
  expect(failure).toMatchObject({ code: 'no_route' });
  expect((failure as Error).message).toContain('River ' + date(2) + ' (' + date(2) + ')');
  expect((failure as Error).message).not.toContain('River ' + date(1));
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(0);
  const refreshed = await selection(target, [choices[0]!, approved(b.ref)]);
  expect(refreshed.preview.counts.downloads).toBe(1);
  const success = await applyImport(refreshed.apply);
  expect(success.receipt.rows[2]?.decision).toBe('skipped');
  expect(await applyImport(refreshed.apply)).toEqual(success);
  expect(provider).toHaveBeenCalledTimes(5);
  await undoChange({ id: success.id, ...key() });
  expect(await connection()`select activity_id from activity_records.routes`).toHaveLength(1);
});
it('denies access before projecting facts, blocks grant revocation and validates full input size', async () => {
  const a = await link(2, { download: true });
  const b = await link(3);
  const { token } = await connect(false, false, false, [a.raceId!]);
  for (const rows of [[a], [b], [{ ...a, link: undefined, result }], [await draft(4)]])
    expect((await api(token, 'race-import-check', { rows })).status).toBe(403);
  const { target } = await submit(token, [{ ...a, link: { ...a.link!, route: 'none' } }]);
  expect((await api(token, 'race-import-status', { proposalId: target.id })).status).toBe(403);
  expect(
    (
      await api(token, 'race-import-check', {
        rows: Array.from({ length: 61 }, () => ({ ...a, ref: randomUUID(), raceId: randomUUID() })),
      })
    ).status,
  ).toBe(400);
  const grant = await connect();
  const { target: another } = await submit(grant.token, [b]);
  const selected = await selection(another, [approved(b.ref)]);
  await revokeGrant({ id: grant.grant.id });
  await expect(applyImport(selected.apply)).rejects.toMatchObject({ code: 'invalid_grant' });
  expect((await api(grant.token, 'race-import-status', { proposalId: another.id })).status).toBe(
    401,
  );
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  expect(provider).not.toHaveBeenCalled();
});

it('integrated synthetic season · missing start, existing link, unavailable GPS, published conflict, duplicate and outside edit', async () => {
  const { token } = await connect();
  const absent = await draft(4);
  const linked = await link(8);
  const unavailable = await link(12, { gps: false, download: true });
  const binding = await link(16);
  const { target: prior } = await submit(token, [{ ...linked, result }]);
  await applyImport((await selection(prior, [approved(linked.ref)])).apply);
  const source = {
    eventName: 'River ' + date(8),
    date: date(8),
    runnerRef: '118',
    kind: 'organizer' as const,
    url: 'https://timing.example.test/river/118',
    provider: 'River timing',
    variant: '12 km',
  };
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: linked.raceId,
        expectedRevision: 1,
        values: { resultDesignation: source },
      },
    ],
  });
  const corrected: RaceImportRow = {
    ...linked,
    result: {
      source: { ...source, checkedOn: date(8) },
      values: { officialSeconds: 3990, overallRank: 7, genderRank: 4 },
    },
  };
  const missing: { [key: string]: string } = {};
  const rows = [absent, corrected, unavailable, { ...binding, result }];
  const { target, request, check } = await submit(token, rows);
  expect(check.rows[1]?.conflicts).toEqual(
    expect.arrayContaining(['officialSeconds', 'overallRank']),
  );
  expect(check.rows[2]?.track).toBe('unavailable');
  expect(check.rows[1]?.operations).toEqual(['result']);
  expect((await inspectImport(target)).refreshed).toBe(false);
  await expect(selection(target, [approved(corrected.ref)])).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  await expect(submitImport(token, { ...request, ...key() })).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  await expect(
    selection(target, [
      approved(corrected.ref, {
        keepFields: ['overallRank', 'officialSeconds'],
        replaceFields: ['officialSeconds'],
      }),
    ]),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  const choices = [
    approved(absent.ref),
    approved(corrected.ref, { keepFields: ['overallRank'], replaceFields: ['officialSeconds'] }),
    approved(unavailable.ref),
    approved(binding.ref),
  ];
  const first = await selection(target, choices);
  expect(first.preview.counts).toEqual({
    selected: 4,
    creations: 1,
    links: 3,
    downloads: 0,
    results: 3,
  });
  expect(first.preview.rows[1]?.resultValues).toEqual({ officialSeconds: 3990, genderRank: 4 });
  const activityId = binding.link!.activityId;
  await connection()`update activity_records.records set revision=revision+1,data=data||'{"revision":2,"durationSeconds":4010}'::jsonb where id=${activityId}`;
  await expect(applyImport(first.apply)).rejects.toMatchObject({ code: 'stale_context' });
  expect((await loadWorkspace()).raceLinks).toHaveLength(1);
  const next = await selection(target, choices);
  expect(next.preview.refreshed).toBe(true);
  expect(next.preview.rows[3]?.watchSeconds).toBe(4010);
  const saved = await applyImport(next.apply);
  expect(saved.receipt.counts.results).toBe(3);
  const state = await loadWorkspace();
  expect(state.raceLinks).toHaveLength(4);
  expect(state.raceReviews.find((r) => r.eventId === linked.raceId)).toMatchObject({
    officialSeconds: 3990,
    overallRank: 5,
    genderRank: 4,
  });
  expect(state.raceReviews.find((r) => r.eventId === binding.raceId)?.activity).toMatchObject({
    id: activityId,
    durationSeconds: 4010,
  });
  const report = await importStatusForToken(token, { proposalId: target.id });
  expect(report.rows).toHaveLength(4);
  const raceId = report.rows.find((row) => row.ref === absent.ref)!.raceId!;
  missing[absent.ref] = raceId;
  expect((await raceHistoryForToken(token, { raceIds: [raceId] })).rows[0]).toMatchObject({
    activityId: absent.link!.activityId,
    result: { officialSeconds: 3995 },
  });
  const repeated = await checkImportForToken(token, { rows: [absent] });
  expect(repeated.rows[0]?.identity).toBe('blocked');
  expect(provider).not.toHaveBeenCalled();
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: missing[absent.ref],
        expectedRevision: 1,
        values: { date: '2023-12-01' },
      },
    ],
  });
  await expect(importStatusForToken(token, { proposalId: target.id })).rejects.toMatchObject({
    status: 404,
  });
  expect((await raceProposalsForToken(token, { proposalId: target.id })).items).toEqual([]);
});

it('rejects oversized download selections and avoids provider calls on stale external review', async () => {
  const { token } = await connect();
  const rows: RaceImportRow[] = [];
  for (let i = 1; i <= 21; i++) rows.push(await link(i, { download: true }));
  expect((await api(token, 'race-import-check', { rows })).status).toBe(400);
  const single = { ...rows[0]!, result };
  const other = rows[1]!;
  const { target } = await submit(token, [single, other]);
  const selectionA = await selection(target, [
    approved(single.ref, { includeTrack: true }),
    approved(other.ref),
  ]);
  const eventId = single.raceId!;
  const pending = await submit(
    token,
    [
      {
        ...single,
        link: undefined,
        result: { source: 'owner', values: { outcome: 'didNotFinish' } },
      },
    ],
    { replaces: [target.id] },
  );
  await rejectProposal({ id: pending.target.id });
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: eventId,
        expectedRevision: 1,
        values: { title: 'Owner corrected title' },
      },
    ],
  });
  await expect(applyImport(selectionA.apply)).rejects.toMatchObject({ code: 'stale_context' });
  expect(provider).not.toHaveBeenCalled();
});

it('separates scoped parent targets from the per-row receipt and prevents a standalone equivalent on another grant', async () => {
  const { token } = await connect();
  const other = await connect();
  const row = await link(5);
  const before = await raceHistoryForToken(other.token, { raceIds: [row.raceId!] });
  const { target } = await submit(token, [{ ...row, link: undefined, result }]);
  const classic = {
    commands: [{ action: 'raceResult.patch', raceId: row.raceId, ...result }],
    summary: 'Confirm result',
    contextDigest: before.rows[0]!.result!.contextDigest,
    ...key(),
  };
  await expect(submitProposal(other.token, classic)).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  expect((await raceMatchesForToken(token)).decisions).toEqual([]);
  await rejectProposal({ id: target.id });
  const classicId = (await submitProposal(other.token, classic)).id;
  await expect(
    submit(token, [{ ...row, result }], { retryRejected: target.id }),
  ).rejects.toMatchObject({ code: 'race_proposal_pending' });
  await rejectProposal({ id: classicId });
});

it('prevents write or download after an owner-visible version stamp or scope changes', async () => {
  const { token } = await connect();
  const row = await link(6, { download: true });
  const { target } = await submit(token, [row]);
  const approval = await selection(target, [approved(row.ref, { includeTrack: true })]);
  await connection()`update host.proposals set context=jsonb_set(context,'{projection,counts,creations}','99'::jsonb) where id=${target.id}`;
  await expect(applyImport(approval.apply)).rejects.toMatchObject({ code: 'digest_mismatch' });
  expect(provider).not.toHaveBeenCalled();
  expect((await loadWorkspace()).raceLinks).toHaveLength(0);
});

it('requires a new race review after an equivalent role is approved again', async () => {
  const { token, grant } = await connect();
  const role = savedRole('Full coaching', '2024-12-31');
  const sql = connection();
  await sql`update host.grants set scope=${sql.json(role)} where id=${grant.id}`;
  const row = await link(1);
  const { target } = await submit(token, [row]);
  expect((await importStatusForToken(token, { proposalId: target.id })).recovery).toContain(
    'Ask the owner to review',
  );
  await sql`update host.grants set scope=${sql.json({ ...role, decisionId: randomUUID() })} where id=${grant.id}`;
  expect((await importStatusForToken(token, { proposalId: target.id })).recovery).toContain(
    'Evidence changed',
  );
  expect((await raceProposalsForToken(token, { raceId: row.raceId })).items).toMatchObject([
    { proposalId: target.id, evidence: 'stale' },
  ]);
  await expect(inspectImport(target)).rejects.toMatchObject({ code: 'invalid_grant' });
  const next = await submit(token, [row], { replaces: [target.id] });
  expect(next.target.id).not.toEqual(target.id);
  expect(provider).not.toHaveBeenCalled();
});
