import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activitySchema,
  downloadSummary,
  garminRetrieval,
  recordingTracesSchema,
  type IntervalEvidence,
  type MatchRow,
  type RaceLinkCommand,
  type RaceReview,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { RateLimitError } from '../../packages/host/src/errors';
import { migrate } from '../../packages/host/src/migrations';
import { setPluginActivation } from '../../packages/host/src/plugins';
import { advanceActivation } from '../../packages/host/src/plugin-manager';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  saveActivityRoute,
  readActivityRoute,
  recordedMeasurements,
} from '../../plugins/activity-records/public/server';
import { mutate, undoChange } from '../../plugins/training/service';
import { loadWorkspace } from '../../instance/services';
import * as services from '../../instance/services';
import {
  applyProposal,
  createGrant,
  raceProposalsForToken,
  contextForToken,
  preflightProposal,
  reviewProposal,
  submitProposal,
  raceMatchesForToken,
  raceRecordingForToken,
  raceIntervalsForToken,
  raceSplitsForToken,
  comparisonOptionsForToken,
  raceComparisonForToken,
  proposalDetails,
  raceHistoryForToken,
  revokeGrant,
  rejectProposal,
} from '../../plugins/agent-bridge/service';
import { pendingRaces } from '../../plugins/agent-bridge/workspace-lists';
import { freezePlan, reviewActivity } from '../../plugins/race-analysis/race-review';
import { analysis, upload } from '../../plugins/race-analysis/service';
import { ownerMatches, saveMatches } from '../../plugins/race-analysis/race-links';
import { calculateSplits } from '../../plugins/race-analysis/recorded-splits';
import { readOwnerTraces } from '../../plugins/race-analysis/recording-coverage';
import { recordedFit } from '../fixtures/race-recording';
import { recordingGpx } from '../../plugins/race-analysis/parse';
import { syntheticGpx } from '../fixtures/race-analysis';

const access = vi.hoisted(() =>
  vi.fn(() => ({ revision: 'fixture', status: (): 'ready' | 'paused' | 'rateLimited' => 'ready' })),
);
const provider = vi.hoisted(() =>
  vi.fn<typeof import('../../plugins/garmin/public/server').downloadGarminRaceFile>(),
);
vi.mock('../../plugins/garmin/public/server', async (original) => ({
  ...(await original<typeof import('../../plugins/garmin/public/server')>()),
  garminRaceAccess: access,
  downloadGarminRaceFile: provider,
}));
const date = '2024-06-02';
const races = [randomUUID(), randomUUID()],
  first = races[0]!,
  second = races[1]!;
const key = () => ({ idempotencyKey: randomUUID() });
const track = syntheticGpx({ km: 12, count: 125 });
const originalFile = { name: 'original.gpx', bytes: Buffer.from(track) };
const cacheRows = () => connection()`select activity_id,gpx from activity_records.routes`;
async function recording(
  time: string,
  provider: 'apple-health' | 'garmin' | 'igpsport' = 'garmin',
  distance = 12000,
) {
  const id = randomUUID(),
    a = activitySchema.parse({
      id,
      revision: 1,
      provider,
      externalId: 'private-source-' + id,
      title: 'Private watch name',
      sport: 'running',
      startedAt: date + 'T' + time + ':00Z',
      localDate: date,
      dateSource: 'provider',
      durationSeconds: 4000,
      distanceMeters: distance,
      elevationMeters: null,
      averageHeartRateBpm: null,
      ...(provider === 'garmin' ? { garminRouteAvailable: true } : {}),
      ...(provider === 'apple-health'
        ? {
            appleHealth: {
              recordingSource: 'Watch',
              workoutType: 'running',
              routeAvailable: true,
              estimatedElevationMeters: null,
            },
          }
        : {}),
      ...(provider === 'igpsport'
        ? {
            igpsport: {
              deviceName: 'iGPSPORT iGS630',
              fitSport: 'running',
              fitSubSport: 'generic',
              routeAvailable: true,
            },
          }
        : {}),
    });
  await transaction(async (tx) => {
    await recordsRepository.save('activity', a, tx);
    // Only the locally saved GPX makes a track reusable, for iGPSPORT as for Garmin.
    if (provider !== 'garmin') await saveActivityRoute(tx, id, track);
  });
  return id;
}
const authorize = (propose = true, importRoutes = true, raceIds = races, track = false) =>
  createGrant({
    version: 2,
    label: 'Match synthetic races',
    ...(track && { raceProposalStatus: true }),
    history: {
      from: date,
      to: date,
      includeNotes: false,
      weekStartsOn: 1,
      categories: ['activities'],
      raceMatching: { raceIds, propose, importRoutes },
    },
    planning: null,
  });
function choice(row: MatchRow, route: RaceLinkCommand['route'] = 'none'): RaceLinkCommand {
  const candidate = row.candidates[0]!;
  return {
    action: 'raceLink.set',
    operation: row.recording ? 'relink' : 'link',
    raceId: row.raceId,
    matchDigest: row.matchDigest,
    expectedRaceRevision: row.expectedRaceRevision,
    expectedLinkRevision: row.expectedLinkRevision,
    activityId: candidate.id,
    expectedActivityRevision: candidate.revision,
    route,
  };
}
const draft = async (token: string, rows: MatchRow[]) => ({
  ...key(),
  commands: rows.map((r) => choice(r, 'provider')),
  summary: 'Match historical races',
  contextDigest: (await raceMatchesForToken(token)).contextDigest,
});
async function checked(
  token: string,
  rows: MatchRow[],
  metadata: { retryRejected?: string; replaces?: string[] } = {},
) {
  const input = { ...(await draft(token, rows)), ...metadata };
  await preflightProposal(token, input);
  const { id, digest } = await submitProposal(token, input);
  expect((await submitProposal(token, input)).id).toBe(id);
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  return { id, digest, ...key(), reviewedContextDigest: review.currentContextDigest };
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
  access.mockReset();
  provider.mockReset().mockResolvedValue(originalFile);
  await connection()`truncate activity_records.recording_data,activity_records.race_recordings,race_analysis.reference_efforts,race_analysis.pacing,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
  for (const [i, id] of races.entries()) {
    await mutate({
      ...key(),
      commands: [
        {
          action: 'event.create',
          values: { id, date, title: 'Synthetic race ' + i, kind: 'race' },
        },
      ],
    });
    await mutate({
      ...key(),
      commands: [
        {
          action: 'racePlan.create',
          values: { eventId: id, courseId: null, startTime: i ? '20:00' : '07:00' },
        },
      ],
    });
  }
  await recording('06:20', 'garmin', 1500);
  await recording('07:00');
  await recording('20:00', 'apple-health');
});
async function addReview(eventId: string, activity: RaceReview['activity']) {
  const id = randomUUID();
  const plan = (await loadWorkspace()).racePlans.find((p) => p.eventId === eventId)!;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.create',
        values: {
          id,
          eventId,
          raceDate: date,
          planned: freezePlan(plan, null, [], [], new Date(), null),
          activity,
        },
      },
    ],
  });
  return id;
}
const editReview = (id: string, activity: RaceReview['activity']) =>
  mutate({
    ...key(),
    commands: [{ action: 'raceReview.update', id, expectedRevision: 1, values: { activity } }],
  });
async function unknownGps() {
  const [row] = await ownerMatches({ raceIds: [first] });
  const id = row!.candidates[0]!.id;
  await connection()`update activity_records.records set data = data - 'garminRouteAvailable' where id=${id}`;
  return id;
}
function api(token: string, operation: string, body?: unknown) {
  const method = body ? 'POST' : 'GET';
  const request = new Request('http://localhost/api/agent/' + operation, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (body ? POST : GET)(request, { params: Promise.resolve({ operation }) });
}
describe('race recording links', () => {
  it('accepts a newly reviewed link without another download during a Garmin cooldown', async () => {
    const current = async () => (await ownerMatches({ raceIds: [first] }))[0]!;
    const ready = await current();
    const priorCache = await cacheRows();
    provider.mockImplementationOnce(async () => {
      access.mockReturnValue({ revision: 'fixture', status: () => 'rateLimited' });
      throw new RateLimitError(90, 'Garmin is limiting downloads.');
    });
    await expect(
      saveMatches({ ...key(), commands: [choice(ready, 'provider')] }),
    ).rejects.toMatchObject({
      status: 429,
    });
    await expect(saveMatches({ ...key(), commands: [choice(ready)] })).rejects.toMatchObject({
      code: 'stale_context',
    });
    const refreshed = await current();
    expect(refreshed.activityId).toBeNull();
    expect(refreshed.matchDigest).not.toBe(ready.matchDigest);
    expect(refreshed.candidates[0]!.garminGps).toMatchObject({
      availability: 'rateLimited',
      action: null,
    });
    await saveMatches({ ...key(), commands: [choice(refreshed)] });
    expect(await current()).toMatchObject({ activityId: ready.candidates[0]!.id, route: null });
    expect(provider).toHaveBeenCalledOnce();
    expect(await cacheRows()).toEqual(priorCache);
  });

  it('requires explicit consent and import permission to try a legacy run through the agent API', async () => {
    const activityId = await unknownGps();
    const [row] = await ownerMatches({ raceIds: [first] });
    await saveMatches({ ...key(), commands: [choice(row!)] });
    expect(provider).not.toHaveBeenCalled();
    for (const allow of [false, true]) {
      const { token, grant } = await authorize(true, allow, [first]);
      const response = await api(token, 'race-matches');
      expect(response.status).toBe(200);
      const matches = await response.json();
      expect(JSON.stringify(matches)).not.toMatch(
        /private-source|Private watch|\.gpx|latitude|longitude|externalId|fixture/,
      );
      const current = matches.races[0];
      expect(current.activityId).toBe(activityId);
      expect(current.candidates[0]).toMatchObject({
        routeAvailable: false,
        garminGps: {
          evidence: 'unknown',
          availability: allow ? 'ready' : 'withheld',
          action: allow ? 'tryGarmin' : null,
        },
      });
      const input = {
        ...key(),
        commands: [choice(current, 'tryGarmin')],
        summary: 'Check unknown GPS on the confirmed run',
        contextDigest: matches.contextDigest,
      };
      const check = await api(token, 'propose-check', input);
      expect(check.status).toBe(allow ? 200 : 403);
      const submit = await api(token, 'propose', input);
      if (!allow) {
        expect(submit.status).toBe(403);
        continue;
      }
      expect(submit.status).toBe(200);
      const { id, digest } = await submit.json();
      expect((await (await api(token, 'propose', input)).json()).id).toBe(id);
      const review = await reviewProposal({ id, digest });
      expect(review.garminRetrievals).toEqual([{ raceId: first, action: 'attempt' }]);
      expect(provider).not.toHaveBeenCalled();
      await applyProposal({
        ...key(),
        id,
        digest,
        reviewedContextDigest: review.currentContextDigest,
      });
      expect(provider).toHaveBeenCalledOnce();
      const saved = await raceMatchesForToken(token);
      expect(saved.races[0]?.candidates[0]?.garminGps).toMatchObject({
        evidence: 'cached',
        action: 'provider',
      });
      expect(saved.decisions[0]).toMatchObject({
        id,
        status: 'applied',
        ownerPath: '/agent?proposal=' + id,
      });
      await revokeGrant({ id: grant.id });
      expect((await api(token, 'race-matches')).ok).toBe(false);
    }
  });

  it('keeps an existing link if a deliberate attempt finds a coordinate-free FIT', async () => {
    const id = await unknownGps();
    const read = async () => (await ownerMatches({ raceIds: [first] }))[0]!;
    const row = await read();
    await expect(
      saveMatches({ ...key(), commands: [choice(row, 'provider')] }),
    ).rejects.toMatchObject({ code: 'no_route' });
    expect(provider).not.toHaveBeenCalled();
    await saveMatches({ ...key(), commands: [choice(row)] });
    provider.mockResolvedValueOnce(recordedFit(false));
    await expect(
      saveMatches({ ...key(), commands: [choice(await read(), 'tryGarmin')] }),
    ).rejects.toMatchObject({ code: 'no_gps' });
    expect(await read()).toMatchObject({ activityId: id, route: null, expectedLinkRevision: 1 });
    expect(await cacheRows()).toHaveLength(1);
  });

  it('coalesces overlapping confirmations but validates each transaction and idempotency key', async () => {
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    const input = { ...key(), commands: [choice(row, 'provider')] };
    let resume!: () => void;
    const released = new Promise<void>((resolve) => {
      resume = resolve;
    });
    provider.mockImplementation(async () => {
      await released;
      return originalFile;
    });
    access.mockClear();
    const firstSave = saveMatches(input);
    await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
    const retry = saveMatches(input);
    try {
      // Both unlocked readers have completed their own authorization pass.
      await vi.waitFor(() => expect(access.mock.calls.length).toBeGreaterThanOrEqual(4));
    } finally {
      resume();
    }
    const [one, two] = await Promise.all([firstSave, retry]);
    expect(one).toEqual(two);
    expect(provider).toHaveBeenCalledOnce();
    expect((await loadWorkspace()).raceLinks).toHaveLength(1);
  });

  it('rejects a replaced Garmin connection after an unlocked request and before saving', async () => {
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    provider.mockImplementationOnce(async () => {
      access.mockReturnValue({ revision: 'replacement', status: () => 'ready' });
      return originalFile;
    });
    await expect(
      saveMatches({ ...key(), commands: [choice(row, 'provider')] }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await cacheRows()).toHaveLength(1);
    expect((await loadWorkspace()).raceLinks).toEqual([]);
  });

  it('accepts only positive decimal batch numbers on the agent endpoint', async () => {
    const { token } = await authorize();
    const read = (query: string) =>
      GET(
        new Request('http://localhost/api/agent/race-matches' + query, {
          headers: { authorization: 'Bearer ' + token },
        }),
        { params: Promise.resolve({ operation: 'race-matches' }) },
      );
    for (const value of ['', '0', '01', '-1', '1e1', '1.0', ' 1 ', 'abc', '9007199254740992']) {
      const response = await read('?batch=' + encodeURIComponent(value));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid_batch' } });
    }
    expect(await (await read('')).json()).toMatchObject({
      races: [{ raceId: first }, { raceId: second }],
    });
    expect(await (await read('?batch=2')).json()).toMatchObject({ races: [], nextBatch: null });
  });

  it('covers all in-period races in batches and applies only a reviewed batch', async () => {
    const { token } = await createGrant({
      version: 2,
      label: 'Full coaching matching',
      history: {
        from: date,
        to: '2024-07-20',
        includeNotes: true,
        weekStartsOn: 1,
        categories: ['activities', 'training'],
        raceMatching: { raceIds: 'all', propose: true, importRoutes: true },
      },
      planning: { from: date, to: null, includeNotes: true },
    });
    const days = Array.from({ length: 20 }, (_, i) => '2024-07-' + String(i + 1).padStart(2, '0'));
    for (const day of [...days, '2024-06-01', '2024-07-21']) {
      await mutate({
        ...key(),
        commands: [
          {
            action: 'event.create',
            values: { id: randomUUID(), date: day, title: 'Other race ' + day, kind: 'race' },
          },
        ],
      });
    }
    const page1 = await raceMatchesForToken(token);
    expect(page1.capabilities).toMatchObject({ read: true, propose: true, importRoutes: true });
    expect(page1.races.map((r) => r.date)).toEqual([...days].reverse());
    expect(page1.nextBatch).toBe(2);
    const page2 = await raceMatchesForToken(token, page1.nextBatch!);
    expect(page2.nextBatch).toBeNull();
    expect(page2.races.map((r) => r.raceId)).toEqual([...races].sort());
    expect((await raceMatchesForToken(token, 3)).races).toEqual([]);
    await expect(raceMatchesForToken(token, 0)).rejects.toMatchObject({ code: 'invalid_batch' });
    const row = page2.races.find((r) => r.raceId === first)!;
    const proposal = {
      ...key(),
      commands: [choice(row, 'provider')],
      summary: 'Import the confirmed run',
      contextDigest: page2.contextDigest,
    };
    await expect(
      preflightProposal(token, { ...proposal, contextDigest: page1.contextDigest }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await expect(
      preflightProposal(token, {
        ...proposal,
        commands: [choice(row), ...page1.races.map(({ raceId }) => ({ ...choice(row), raceId }))],
      }),
    ).rejects.toMatchObject({ code: 'invalid_link' });
    const outside = (await loadWorkspace()).events.find((e) => e.date === '2024-07-21')!;
    const outOfScope = { ...choice(row), raceId: outside.id };
    await expect(
      preflightProposal(token, { ...proposal, commands: [outOfScope] }),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(
      preflightProposal(token, { ...proposal, commands: [choice(row), outOfScope] }),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(
      preflightProposal(token, {
        ...proposal,
        commands: [choice(row), { ...choice(row), raceId: page1.races[0]!.raceId }],
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await preflightProposal(token, proposal);
    const { id, digest } = await submitProposal(token, proposal);
    const review = await reviewProposal({ id, digest });
    expect(review.unmatchedRaces).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    await applyProposal({
      id,
      digest,
      ...key(),
      reviewedContextDigest: review.currentContextDigest,
    });
    expect(provider).toHaveBeenCalledOnce();
    expect((await loadWorkspace()).raceLinks.map((l) => l.eventId)).toEqual([first]);
  });

  it('blocks review and application when a new race displaces a skipped race in the batch', async () => {
    const { token } = await createGrant({
      version: 2,
      label: 'Match all shared races',
      history: {
        from: '2024-05-01',
        to: '2024-06-30',
        includeNotes: false,
        weekStartsOn: 1,
        categories: ['activities'],
        raceMatching: { raceIds: 'all', propose: true, importRoutes: true },
      },
      planning: null,
    });
    const race = (day: string) => ({
      action: 'event.create',
      values: { id: randomUUID(), date: day, title: 'Race ' + day, kind: 'race' },
    });
    await mutate({
      ...key(),
      commands: Array.from({ length: 18 }, (_, i) => race('2024-05-' + (i + 10))),
    });
    const batch = await raceMatchesForToken(token);
    expect(batch.races).toHaveLength(20);
    const selected = batch.races.find((row) => row.raceId === first)!;
    const proposal = await checked(token, [selected]);

    await mutate({ ...key(), commands: [race('2024-06-15')] });
    const current = await raceMatchesForToken(token);
    expect(current.nextBatch).toBe(2);
    expect(current.races).toContainEqual(selected);
    const review = await reviewProposal({ id: proposal.id, digest: proposal.digest });
    expect(review.applicability).toBe('conflict');
    expect(review.conflicts).toMatchObject([{ code: 'stale_context' }]);
    expect(review.currentContextDigest).toBeNull();
    expect(review.unmatchedRaces).toBeUndefined();
    await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'stale_context' });
    expect(provider).not.toHaveBeenCalled();
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  });

  it('limits all-race access to activity history and the approved proposal rights', async () => {
    const grant = (categories: string[], propose = false, importRoutes = false) =>
      createGrant({
        version: 2,
        label: 'Partial access',
        history: {
          from: date,
          to: date,
          includeNotes: false,
          weekStartsOn: 1,
          categories,
          raceMatching: { raceIds: 'all', propose, importRoutes },
        },
        planning: null,
      });
    await expect(grant(['training'])).rejects.toMatchObject({ code: 'invalid_scope' });
    await expect(grant(['activities'], false, true)).rejects.toThrow();
    for (const propose of [false, true]) {
      const { token } = await grant(['activities'], propose);
      const read = await raceMatchesForToken(token);
      expect(read.capabilities).toMatchObject({ read: true, propose, importRoutes: false });
      await expect(
        preflightProposal(token, await draft(token, [read.races[0]!])),
      ).rejects.toThrow();
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it('rejects duplicate watch claims on review creation, edit and undo', async () => {
    const watch = reviewActivity((await loadWorkspace()).activities[0]!);
    const id = await addReview(first, watch);
    await expect(addReview(second, watch)).rejects.toMatchObject({ code: 'ALREADY_LINKED' });
    const other = await addReview(second, null);
    await expect(editReview(other, watch)).rejects.toMatchObject({ code: 'ALREADY_LINKED' });
    const released = await editReview(id, null);
    await editReview(other, watch);
    await expect(undoChange({ ...key(), id: released.id })).rejects.toMatchObject({
      code: 'ALREADY_LINKED',
    });
    expect((await loadWorkspace()).raceReviews.filter((r) => r.activity)).toMatchObject([
      { id: other },
    ]);
  });

  it('keeps unchanged historical duplicates readable and allows repair', async () => {
    const watch = reviewActivity((await loadWorkspace()).activities[0]!);
    await addReview(first, watch);
    const other = await addReview(second, null);
    await connection()`update training.records set data = jsonb_set(data,'{activity}',${connection().json(watch)}) where id=${other}`;
    await mutate({
      ...key(),
      commands: [
        {
          action: 'event.update',
          id: first,
          expectedRevision: 1,
          values: { title: 'Updated race' },
        },
      ],
    });
    expect((await loadWorkspace()).raceReviews.filter((r) => r.activity)).toHaveLength(2);
    await editReview(other, null);
    expect((await loadWorkspace()).raceReviews.filter((r) => r.activity)).toHaveLength(1);
  });

  it('ranks without provider requests, applies an acknowledged batch exactly once and restores both links', async () => {
    const { token } = await authorize();
    const rows = (await raceMatchesForToken(token)).races;
    expect(rows.map((r) => r.candidates[0]!.startedAt?.slice(11, 16))).toEqual(['07:00', '20:00']);
    expect(JSON.stringify(rows)).not.toMatch(
      /private-source|Private watch|\.gpx|latitude|longitude/,
    );
    const proposal = await checked(token, rows);
    expect(provider).not.toHaveBeenCalled();
    await expect(
      applyProposal({ ...proposal, reviewedContextDigest: undefined }),
    ).rejects.toMatchObject({ code: 'confirmation_required' });
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
    expect(await cacheRows()).toHaveLength(1); // only the pre-existing Apple Health route
    const applied = await applyProposal(proposal);
    expect((await cacheRows()).map((r) => r.activity_id).sort()).toEqual(
      rows.map((r) => r.candidates[0]!.id).sort(),
    );
    expect((await applyProposal(proposal)).id).toBe(applied.id);
    expect(provider).toHaveBeenCalledTimes(1);
    const state = await loadWorkspace();
    expect(state.raceLinks).toHaveLength(2);
    expect(state.raceReviews).toHaveLength(0);
    expect(state.activities).toHaveLength(3);
    expect((await raceMatchesForToken(token)).decisions[0]?.status).toBe('applied');
    await undoChange({ id: applied.id, ...key() });
    expect((await raceMatchesForToken(token)).decisions[0]?.status).toBe('undone');
    expect((await loadWorkspace()).raceLinks).toEqual([]);
    expect((await loadWorkspace()).activities).toHaveLength(3);
  });
  it('limits manual sessions to shared training history and allows match-only access without planning', async () => {
    const id = randomUUID();
    await mutate({
      ...key(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Private manual run',
            sport: 'running',
            schedule: { kind: 'independent', date },
          },
        },
        {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: {
            performedDate: date,
            status: 'completed',
            durationSeconds: 3710,
            distanceMeters: 11900,
          },
        },
      ],
    });
    const { token } = await authorize(false, false);
    await expect(contextForToken(token)).rejects.toMatchObject({ code: 'forbidden' });
    const read = await raceMatchesForToken(token);
    expect(read.capabilities).toMatchObject({ read: true, propose: false, importRoutes: false });
    expect(JSON.stringify(read.races)).not.toContain(id);
    const shared = await createGrant({
      version: 2,
      label: 'Include manual runs',
      planning: null,
      history: {
        from: date,
        to: date,
        includeNotes: false,
        weekStartsOn: 1,
        categories: ['activities', 'training'],
        raceMatching: { raceIds: [first], propose: false, importRoutes: false },
      },
    });
    const visible = (await raceMatchesForToken(shared.token)).races[0]!;
    expect(visible.candidates.find((c) => c.id === id)).toMatchObject({
      provider: 'manual',
      startedAt: null,
      routeAvailable: false,
      distanceMeters: 11900,
    });
    expect(JSON.stringify(visible)).not.toContain('Private manual run');
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    const manual = row.candidates.find((c) => c.id === id)!;
    await saveMatches({
      ...key(),
      commands: [{ ...choice(row), activityId: id, expectedActivityRevision: manual.revision }],
    });
    expect((await loadWorkspace()).raceLinks[0]).toMatchObject({
      provider: 'manual',
      activityId: id,
    });
    expect((await raceMatchesForToken(token)).races[0]).toMatchObject({
      activityId: null,
      recording: 'Recording unavailable',
    });
    expect(provider).not.toHaveBeenCalled();
  });
  it('offers an iGPSPORT recording with its own saved track as a provider route', async () => {
    const id = await recording('07:02', 'igpsport');
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    const candidate = row.candidates.find((c) => c.id === id)!;
    expect(candidate.routeAvailable).toBe(true);
    await saveMatches({
      ...key(),
      commands: [
        {
          ...choice(row, 'provider'),
          activityId: id,
          expectedActivityRevision: candidate.revision,
        },
      ],
    });
    expect((await loadWorkspace()).raceLinks[0]).toMatchObject({
      provider: 'igpsport',
      activityId: id,
      route: { source: 'igpsport' },
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it('keeps old grants unchanged and distinguishes grant expiry from a pending proposal deadline', async () => {
    const old = await createGrant({
      version: 2,
      label: 'Existing coaching access',
      history: {
        from: date,
        to: date,
        weekStartsOn: 1,
        includeNotes: true,
        categories: ['activities', 'training', 'health', 'context'],
      },
      planning: { from: date, to: null, includeNotes: true, allowEventCreation: true },
    });
    expect((await contextForToken(old.token)).capabilities.raceMatching).toMatchObject({
      read: false,
      propose: false,
      importRoutes: false,
    });
    await expect(raceMatchesForToken(old.token)).rejects.toMatchObject({ code: 'forbidden' });
    const { token, grant } = await authorize();
    const [row] = (await raceMatchesForToken(token)).races;
    const proposal = await checked(token, [row!]);
    expect(
      (await reviewProposal({ id: proposal.id, digest: proposal.digest })).unmatchedRaces,
    ).toEqual([{ title: 'Synthetic race 1', date, reason: 'Skipped' }]);
    await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${grant.id}`;
    await expect(raceMatchesForToken(token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(provider).not.toHaveBeenCalled();
    await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(provider).not.toHaveBeenCalled();
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
  });
  it('preserves the independent owner decision period for a link-only proposal', async () => {
    const { token, grant } = await authorize(true, false);
    const matches = await raceMatchesForToken(token);
    const { id, digest } = await submitProposal(token, {
      ...key(),
      commands: [choice(matches.races[0]!)],
      contextDigest: matches.contextDigest,
      summary: 'Link only',
    });
    const review = await reviewProposal({ id, digest });
    await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${grant.id}`;
    await applyProposal({
      ...key(),
      id,
      digest,
      reviewedContextDigest: review.currentContextDigest,
    });
    expect((await loadWorkspace()).raceLinks.map((l) => l.eventId)).toEqual([first]);
    expect(provider).not.toHaveBeenCalled();
  });
  it('stops before the next Garmin request if access expires during an unlocked download', async () => {
    await connection()`delete from activity_records.records where data->>'provider'='apple-health'`;
    await recording('20:00');
    const { token, grant } = await authorize();
    const proposal = await checked(token, (await raceMatchesForToken(token)).races);
    provider.mockImplementationOnce(async () => {
      await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${grant.id}`;
      return originalFile;
    });
    await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(provider).toHaveBeenCalledOnce();
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    expect(await connection()`select id from race_analysis.assets`).toHaveLength(0);
  });
  it('holds a managed provider lease and stops after an owner disables Garmin during the first download', async () => {
    await connection()`delete from activity_records.records where data->>'provider'='apple-health'`;
    await recording('20:00');
    const { token } = await authorize();
    const proposal = await checked(token, (await raceMatchesForToken(token)).races);
    const drain = () => advanceActivation('athlete_panel_app', process.cwd(), 'garmin');
    const priorCache = await cacheRows();
    let disabledWhileDownloading: boolean | undefined;
    provider.mockImplementationOnce(async () => {
      await setPluginActivation({ id: 'garmin', enabled: false });
      disabledWhileDownloading = await drain();
      return originalFile;
    });
    try {
      await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'stale_context' });
      expect(disabledWhileDownloading).toBe(false);
      expect(provider).toHaveBeenCalledOnce();
      expect(await drain()).toBe(true);
      expect(await cacheRows()).toEqual(priorCache);
      expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    } finally {
      await seedProviders('garmin');
    }
  });
  it('refuses to mix a race recording proposal with workout file cleanup', async () => {
    const { token } = await authorize();
    const [row] = (await raceMatchesForToken(token)).races;
    const input = { ...(await draft(token, [row!])), deleteUnusedFileIds: [randomUUID()] };
    await expect(preflightProposal(token, input)).rejects.toMatchObject({
      code: 'mixed_race_links',
    });
    await expect(submitProposal(token, input)).rejects.toMatchObject({ code: 'mixed_race_links' });
  });
  it('blocks stale submissions and preserves a saved course when explicitly used as a recording', async () => {
    await upload(
      { name: 'old-watch.gpx', bytes: Buffer.from(track) },
      { raceId: first, expectedRevision: 0, purpose: 'course', ...key() },
    );
    const course = await analysis({ raceId: first });
    const { token } = await authorize();
    const matches = await raceMatchesForToken(token);
    const input = await draft(token, matches.races);
    await expect(
      preflightProposal(token, { ...input, contextDigest: '0'.repeat(64) }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    await saveMatches({ ...key(), commands: [{ ...choice(row), route: 'course' }] });
    expect((await loadWorkspace()).raceLinks[0]?.route).toMatchObject({
      assetId: course.course!.id,
      source: 'course',
    });
    expect(await analysis({ raceId: first })).toEqual(course);
    expect(provider).not.toHaveBeenCalled();
  });
  it('rejects uncertain matches, read-only grants, hidden races and undelegated route imports', async () => {
    const rows = await ownerMatches({ raceIds: races });
    for (const grant of [
      await authorize(false, false),
      await authorize(true, false),
      await authorize(true, true, [first]),
    ]) {
      await expect(
        preflightProposal(grant.token, await draft(grant.token, rows)),
      ).rejects.toMatchObject({ code: 'forbidden' });
    }
    await recording('07:00');
    const { token } = await authorize();
    const tied = (await raceMatchesForToken(token)).races;
    expect(tied[0]?.ambiguous).toBe(true);
    await expect(preflightProposal(token, await draft(token, tied))).rejects.toMatchObject({
      code: 'ambiguous_match',
    });
    expect(provider).not.toHaveBeenCalled();
  });
  it('rejects a stale owner or agent selection, revocation and rejected batches without touching providers', async () => {
    const { token, grant } = await authorize();
    const rows = (await raceMatchesForToken(token)).races;
    const rejected = await checked(token, rows);
    await rejectProposal({ id: rejected.id });
    await expect(applyProposal(rejected)).rejects.toThrow();
    const stale = await checked(token, rows, { retryRejected: rejected.id });
    const input = { ...key(), commands: [choice(rows[0]!)] };
    const applied = await saveMatches(input);
    expect(await saveMatches(input)).toEqual(applied);
    await expect(saveMatches({ ...input, ...key() })).rejects.toMatchObject({
      code: 'stale_context',
    });
    await expect(applyProposal(stale)).rejects.toMatchObject({ code: 'stale_context' });
    const next = await checked(token, (await raceMatchesForToken(token)).races, {
      replaces: [stale.id],
    });
    await revokeGrant({ id: grant.id });
    await expect(applyProposal(next)).rejects.toThrow();
    await expect(raceMatchesForToken(token)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    expect((await loadWorkspace()).raceLinks).toHaveLength(1);
  });
  it('rechecks revocation after a Garmin download without holding the write lock', async () => {
    const { token, grant } = await authorize();
    const proposal = await checked(token, (await raceMatchesForToken(token)).races);
    provider.mockImplementationOnce(async () => {
      await revokeGrant({ id: grant.id });
      return originalFile;
    });
    await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await cacheRows()).toHaveLength(1);
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    expect(await connection()`select id from race_analysis.assets`).toHaveLength(0);
  });
  it('rolls back both rows if the second route fails and permits a fresh link-only selection', async () => {
    const { token } = await authorize();
    const rows = (await raceMatchesForToken(token)).races.reverse();
    const proposal = await checked(token, rows);
    provider.mockResolvedValue(null);
    await expect(applyProposal(proposal)).rejects.toMatchObject({ code: 'no_route' });
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    expect(await connection()`select id from race_analysis.assets`).toHaveLength(0);
    provider.mockClear();
    await saveMatches({ ...key(), commands: rows.map((r) => choice(r)) });
    expect(provider).not.toHaveBeenCalled();
    expect(await cacheRows()).toHaveLength(1);
    expect((await loadWorkspace()).raceLinks).toHaveLength(2);
  });
  it('downloads only the two confirmed Garmin runs in sequence and rolls back both caches when validation fails', async () => {
    for (let i = 0; i < 9; i++) await recording('14:0' + i);
    const evening = await recording('19:59');
    const [morning, night] = await ownerMatches({ raceIds: races });
    const secondRun = night!.candidates.find((c) => c.id === evening)!;
    const commands = [
      choice(morning!, 'provider'),
      {
        ...choice(night!, 'provider'),
        activityId: evening,
        expectedActivityRevision: secondRun.revision,
      },
    ];
    const short = Buffer.from(
      '<gpx><trk><trkseg><trkpt lat="45" lon="6"/><trkpt lat="45.00001" lon="6"/></trkseg></trk></gpx>',
    );
    let firstFinished = false;
    provider
      .mockImplementationOnce(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        firstFinished = true;
        return originalFile;
      })
      .mockImplementationOnce(async () => {
        expect(firstFinished).toBe(true);
        return { name: 'short.gpx', bytes: short };
      });
    await expect(saveMatches({ ...key(), commands })).rejects.toMatchObject({
      code: 'short_track',
    });
    expect(provider.mock.calls.map(([id]) => id)).toEqual(
      commands.map((c) => 'private-source-' + c.activityId),
    );
    expect(await cacheRows()).toHaveLength(1);
    expect((await loadWorkspace()).raceLinks).toHaveLength(0);
    expect(await connection()`select id from race_analysis.assets`).toHaveLength(0);
    await saveMatches({ ...key(), commands });
    expect(await cacheRows()).toHaveLength(3);
    expect((await loadWorkspace()).raceLinks).toHaveLength(2);
  });
  it('keeps the existing course and legacy review facts on GPX upload, unlink, failure and undo', async () => {
    await upload(
      { name: 'official.gpx', bytes: Buffer.from(track) },
      { raceId: first, expectedRevision: 0, purpose: 'course', ...key() },
    );
    const course = await analysis({ raceId: first });
    const prior = (await ownerMatches({ raceIds: [first] }))[0]!.candidates[1]!;
    await mutate({
      ...key(),
      commands: [
        {
          action: 'raceReview.create',
          values: {
            eventId: first,
            raceDate: date,
            planned: freezePlan(
              (await loadWorkspace()).racePlans.find((p) => p.eventId === first)!,
              null,
              [],
              [],
              new Date(),
              null,
            ),
            activity: {
              id: prior.id,
              startedAt: prior.startedAt,
              durationSeconds: prior.durationSeconds,
              distanceMeters: prior.distanceMeters,
              elevationGainMeters: null,
              averageHeartRate: null,
            },
          },
        },
      ],
    });
    const before = await loadWorkspace();
    const row = (await ownerMatches({ raceIds: [first] }))[0]!;
    expect(row.activityId).toBe(prior.id);
    const command = { ...choice(row), route: 'manual' };
    await expect(
      saveMatches(
        { ...key(), commands: [command] },
        { name: 'bad.gpx', bytes: Buffer.from('bad') },
      ),
    ).rejects.toThrow();
    expect((await loadWorkspace()).raceLinks).toEqual([]);
    await saveMatches(
      { ...key(), commands: [command] },
      { name: 'recorded.gpx', bytes: Buffer.from(track) },
    );
    expect(provider).not.toHaveBeenCalled();
    expect(await cacheRows()).toHaveLength(1);
    const updated = (await ownerMatches({ raceIds: [first] }))[0]!;
    const result = await saveMatches({
      ...key(),
      commands: [
        {
          ...choice(updated),
          operation: 'unlink',
          activityId: null,
          expectedActivityRevision: null,
        },
      ],
    });
    expect((await ownerMatches({ raceIds: [first] }))[0]!.activityId).toBeNull();
    await undoChange({ ...key(), id: result.id });
    const after = await loadWorkspace();
    expect(after.raceLinks[0]!.route?.source).toBe('manual');
    expect(after.raceReviews).toEqual(before.raceReviews);
    expect(await analysis({ raceId: first })).toEqual(course);
    expect(after.racePlans).toEqual(before.racePlans);
    expect(after.raceLinks[0]!.eventId).not.toBe(second);
  });
});

describe('race recording measurements', () => {
  const read = (
    sensors = false,
    analysis = true,
    intervals = false,
    lessons = false,
    splits = false,
    planning: { from: string; to: string; includeNotes: boolean; raceIds: string[] } | null = null,
    selection = [first],
  ) =>
    createGrant({
      version: 2,
      label: 'Recording availability',
      ...(planning && { raceProposalStatus: true }),
      planning,
      history: {
        from: date,
        to: date,
        weekStartsOn: 1,
        includeNotes: false,
        categories: ['activities'],
        raceHistory: {
          from: date,
          to: date,
          read: true,
          raceIds: selection,
          ...(analysis && {
            raceAnalysis: {
              read: true,
              ...(splits && { splits: true as const }),
              ...(intervals && { intervals: true as const }),
            },
          }),
          ...(sensors && {
            raceSensors: {
              read: true,
              ...(splits && { splits: true as const }),
              ...(intervals && { intervals: true as const }),
            },
          }),
          ...(lessons && {
            raceResults: { read: true as const, structured: true as const, propose: true as const },
            raceLessons: { propose: true as const },
          }),
        },
      },
    });
  const match = async () => (await ownerMatches({ raceIds: [first] }))[0]!;
  const request = { raceId: first };
  const compareQuery = {
    raceIds: races,
    baselineId: first,
    metric: 'official',
    includeSensors: true,
  };
  it('scopes comparison discovery, rejects a hidden source and omits unapproved sensors before calculation', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const denied = await read(true, true, true, true, true);
    const response = await api(denied.token, 'race-comparison', compareQuery);
    expect(response.status).toBe(403);
    expect(await response.text()).not.toMatch(
      new RegExp(second + '|Synthetic race|recordingRevision'),
    );
    expect((await comparisonOptionsForToken(denied.token, request)).options).toEqual([]);
    const limited = await read(false, true, false, false, true, null, races);
    const full = await read(true, true, false, true, true, null, races);
    const output = await raceComparisonForToken(limited.token, compareQuery);
    expect(JSON.stringify(output)).not.toMatch(
      /sensors|heartRate|cadence|latitude|longitude|sample|assetId|T07:|private-source/i,
    );
    const shared = await raceComparisonForToken(full.token, compareQuery);
    expect(shared.races[0]?.effort?.totals.sensors?.heartRateBpm.mean).toBeGreaterThan(0);
    expect(shared.races[0]?.effort?.sections[0]?.ownerPath).toContain('tab=analysis');
    await expect(
      raceComparisonForToken(limited.token, { ...compareQuery, detail: 'intervals' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const old = await read(false, false, false, false, false, null, races);
    const legacy = await raceComparisonForToken(old.token, compareQuery);
    expect(legacy.races[0]?.effort).toBeUndefined();
    expect(legacy.races[0]?.available).toEqual([]);
    await revokeGrant({ id: full.grant.id });
    await expect(raceComparisonForToken(full.token, compareQuery)).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    expect(provider).toHaveBeenCalledOnce();
  });
  it('keeps entered clocks in result scope and excludes them from coverage-only suggestions', async () => {
    for (const [i, id] of races.entries()) {
      const review = await addReview(id, null);
      await mutate({
        ...key(),
        commands: [
          {
            action: 'raceReview.update',
            id: review,
            expectedRevision: 1,
            values: {
              outcome: 'finished',
              officialSeconds: i ? 2850 : 3000,
              limiters: ['legs', 'heat'],
              limiterNote: 'Private detail',
              startedAt: '08:00',
              finishedAt: { time: i ? '08:48' : '08:51', dayOffset: 0 },
            },
          },
        ],
      });
    }
    const limited = await read(false, true, false, false, true, null, races);
    const granted = await read(false, true, false, true, true, null, races);
    const choices = await comparisonOptionsForToken(granted.token, request);
    const hidden = await comparisonOptionsForToken(limited.token, request);
    for (const row of [choices.selected, ...choices.options])
      expect(row.available).toEqual(['Official time', 'Owner time']);
    for (const row of [hidden.selected, ...hidden.options]) expect(row.available).toEqual([]);
    const query = { ...compareQuery, metric: 'owner' };
    const full = await raceComparisonForToken(granted.token, query);
    expect(JSON.stringify(full)).not.toMatch(/limiters|limitations|feedback|Private detail/);
    expect(full.result.pairs[0]?.rows.find((r) => r.metric === 'owner')).toMatchObject({
      baseline: 3060,
      value: 2880,
    });
    const restricted = await raceComparisonForToken(limited.token, query);
    expect(restricted.result.pairs[0]?.rows.map((r) => r.metric)).not.toContain('owner');
    expect(restricted.races.every((r) => !r.available.length)).toBe(true);
  });

  it('binds comparison lessons to both reviews, acknowledgement and scoped undo', async () => {
    const full = await read(false, true, false, true, true, null, races);
    const limited = await read(false, true, false, false, true, null, races);
    const { token } = full;
    const source = await raceComparisonForToken(token, compareQuery);
    const proposal = {
      ...key(),
      contextDigest: (await raceHistoryForToken(token, { raceIds: [first] })).rows[0]!.result!
        .contextDigest,
      summary: 'Repeat the measured start',
      commands: [
        {
          action: 'raceResult.patch',
          raceId: first,
          source: 'owner',
          values: {},
          suggestedLessons: [{ kind: 'repeat', text: 'Keep the opening kilometre controlled.' }],
        },
      ],
      comparisonEvidence: { ...source.evidence, targetRaceId: first },
    };
    await expect(submitProposal(limited.token, proposal)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      submitProposal(token, {
        ...proposal,
        ...key(),
        comparisonEvidence: { ...proposal.comparisonEvidence, targetRaceId: second },
      }),
    ).rejects.toMatchObject({ code: 'invalid_comparison_target' });
    const query = source.evidence.query;
    expect(query).toMatchObject({ detail: 'splits', hideManual: true });
    expect(query.includeSensors).toBeUndefined();
    for (const edited of [
      { ...query, includeSensors: true },
      { ...query, detail: undefined },
      { ...query, hideManual: undefined },
      { ...query, hideManual: false },
    ]) {
      const altered = {
        ...proposal,
        ...key(),
        comparisonEvidence: { ...proposal.comparisonEvidence, query: edited },
      };
      await expect(preflightProposal(token, altered)).rejects.toMatchObject({
        code: 'stale_context',
      });
      await expect(submitProposal(token, altered)).rejects.toMatchObject({ code: 'stale_context' });
    }
    const rejected = await submitProposal(token, proposal);
    await rejectProposal({ id: rejected.id });
    expect((await loadWorkspace()).raceReviews).toHaveLength(0);
    const { id, digest } = await submitProposal(token, {
      ...proposal,
      ...key(),
      retryRejected: rejected.id,
    });
    expect((await proposalDetails({ id })).comparisonEvidence).toEqual(proposal.comparisonEvidence);
    const review = await reviewProposal({ id, digest });
    expect(review.conflicts).toEqual([]);
    const apply = {
      id,
      digest,
      confirmedRaceResult: true,
      reviewedContextDigest: review.currentContextDigest,
    };
    await expect(applyProposal({ ...apply, ...key() })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
    const saved = await applyProposal({ ...apply, ...key(), confirmedComparison: true });
    expect((await loadWorkspace()).raceReviews[0]?.lessons[0]?.text).toContain('controlled');
    await undoChange({ id: saved.id, ...key() });
    expect((await loadWorkspace()).raceReviews).toHaveLength(0);
  });
  it('rejects a stale second comparison source at review and apply', async () => {
    const { token } = await read(false, true, false, true, true, null, races);
    const { evidence } = await raceComparisonForToken(token, compareQuery);
    const { id, digest } = await submitProposal(token, {
      ...key(),
      contextDigest: (await raceHistoryForToken(token, { raceIds: [first] })).rows[0]!.result!
        .contextDigest,
      summary: 'Learn from two editions',
      commands: [
        {
          action: 'raceResult.patch',
          raceId: first,
          source: 'owner',
          values: {},
          suggestedLessons: [{ kind: 'change', text: 'Plan a short stop.' }],
        },
      ],
      comparisonEvidence: { ...evidence, targetRaceId: first },
    });
    const review = await reviewProposal({ id, digest });
    await addReview(second, null);
    expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
    await expect(
      applyProposal({
        id,
        digest,
        ...key(),
        confirmedRaceResult: true,
        confirmedComparison: true,
        reviewedContextDigest: review.currentContextDigest,
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
  });
  it('scopes interval calculations, separate sensor averages and revision links', async () => {
    provider.mockResolvedValue(recordedFit(true, date, { missingFix: 4 }));
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const old = await read(true),
      limited = await read(false, true, true),
      full = await read(true, true, true);
    const coverage = await raceRecordingForToken(full.token, request);
    const stamp = coverage.intervalAccess!.stamp;
    const input = {
      raceId: first,
      stamp,
      intervals: [
        { axis: 'seconds', from: 0, to: 210 },
        { axis: 'meters', from: 100, to: 300 },
      ],
    };
    expect((await raceRecordingForToken(old.token, request)).intervalAccess).toBeUndefined();
    await expect(raceIntervalsForToken(old.token, input)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      raceIntervalsForToken(full.token, { ...input, raceId: second }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      raceIntervalsForToken(limited.token, { ...input, includeSensors: true }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const limitedRead = await raceIntervalsForToken(limited.token, input);
    expect(JSON.stringify(limitedRead)).not.toMatch(
      /sensors|heartRate|cadence|latitude|longitude|sample|personal-watch|assetId|timers|T07:|private-source/i,
    );
    const result = await raceIntervalsForToken(full.token, { ...input, includeSensors: true });
    expect(result.sections).toHaveLength(2);
    expect(coverage.coverage?.series.position?.samples).toBe(5);
    expect(result.partialDistance).toBe(false);
    expect(result.sections[0]!.stats).toMatchObject({
      distanceMeters: 400,
      ascentMeters: 4,
      gaps: 0,
      movingSeconds: 120,
      recordedPauseSeconds: 90,
      sensors: {
        heartRateBpm: { coveredSeconds: 90 },
        cadenceCyclesPerMinute: { coveredSeconds: 120 },
      },
    });
    expect(result.sections[1]!.stats).toMatchObject({ distanceMeters: 200, elapsedSeconds: 150 });
    expect(result.sections[0]!.ownerPath).toContain('tab=analysis');
    for (const to of [10, 211])
      await expect(
        raceIntervalsForToken(full.token, {
          ...input,
          intervals: [{ axis: 'seconds', from: 0, to }],
        }),
      ).rejects.toMatchObject({ code: 'invalid_interval' });
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    await expect(raceIntervalsForToken(full.token, input)).rejects.toMatchObject({
      code: 'stale_context',
    });
    await revokeGrant({ id: full.grant.id });
    await expect(raceIntervalsForToken(full.token, input)).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    expect(provider).toHaveBeenCalledOnce();
  });

  it('keeps DNF facts and watch summary separate from measured splits, including legacy links', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const id = await addReview(first, null);
    await mutate({
      ...key(),
      commands: [
        {
          action: 'raceReview.update',
          id,
          expectedRevision: 1,
          values: { outcome: 'didNotFinish', partialDistanceMeters: 5130 },
        },
      ],
    });
    const before = await loadWorkspace();
    const { token } = await read(false, true, false, false, true);
    const stamp = (await raceRecordingForToken(token, request)).splitAccess!.stamp;
    const query = { ...request, preset: 'km', stamp };
    const result = await raceSplitsForToken(token, query);
    expect(result).toMatchObject({ measuredMeters: 400, rows: [{ partial: true }] });
    expect(JSON.stringify(result)).not.toMatch(
      /didNotFinish|partialDistanceMeters|officialSeconds|watchSeconds/,
    );
    await expect(
      raceSplitsForToken(token, { ...query, stamp: { ...stamp, version: 1 } }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    const after = await loadWorkspace();
    expect(after.raceReviews).toEqual(before.raceReviews);
    expect(after.racePlans).toEqual(before.racePlans);
    expect(after.raceLinks).toEqual(before.raceLinks);
    expect(provider).toHaveBeenCalledOnce();
  });

  it('shares only selected split aggregates and closes access on expiry or revocation', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const old = await read(true, true, true);
    const limited = await read(false, true, false, false, true);
    const full = await read(true, true, false, false, true);
    expect((await raceRecordingForToken(old.token, request)).splitAccess).toBeUndefined();
    const recording = await raceRecordingForToken(limited.token, request);
    expect(recording.intervalAccess).toBeUndefined();
    const query = { ...request, stamp: recording.splitAccess!.stamp, preset: 'km' };
    await expect(raceSplitsForToken(old.token, query)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      raceSplitsForToken(limited.token, { ...query, includeSensors: true }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      raceSplitsForToken(full.token, { ...query, raceId: second }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(raceSplitsForToken(full.token, { ...query, page: 2 })).rejects.toMatchObject({
      code: 'invalid_page',
    });
    const output = await raceSplitsForToken(limited.token, query);
    expect(JSON.stringify(output)).not.toMatch(
      /sensors|heartRate|cadence|samples|position|latitude|longitude|private-source/i,
    );
    const trace = await transaction((tx) => readOwnerTraces(tx, request));
    expect(output).toEqual(calculateSplits(trace, 'km', false));
    const withSensors = await raceSplitsForToken(full.token, { ...query, includeSensors: true });
    expect(withSensors).toEqual(calculateSplits(trace, 'km', true));
    expect(withSensors.rows[0]?.stats.sensors?.cadenceCyclesPerMinute.mean).not.toBeNull();
    await revokeGrant({ id: full.grant.id });
    await connection()`update host.grants set expires_at=now() where id=${limited.grant.id}`;
    for (const grant of [limited, full])
      await expect(raceSplitsForToken(grant.token, query)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
  });

  async function citation(token: string) {
    const stamp = (await raceRecordingForToken(token, request)).splitAccess!.stamp;
    const splits = await raceSplitsForToken(token, { ...request, stamp, preset: 'halves' });
    const row = splits.rows[1]!;
    return {
      stamp,
      interval: row.interval,
      split: { id: row.id, preset: splits.preset, version: splits.version },
    };
  }

  it('requires an exact cited split for a lesson and leaves a rejected review unchanged', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const { token } = await read(false, true, false, true, true);
    const evidence = await citation(token);
    for (const id of ['halves-1', 'halves-51', 'halves-999999', 'km-2']) {
      const wrong = { ...evidence, split: { ...evidence.split, id } };
      await expect(submitProposal(token, await draftLesson(token, wrong))).rejects.toMatchObject({
        code: 'stale_context',
      });
    }
    const narrow = await read(false, true, true, true);
    await expect(
      submitProposal(narrow.token, await draftLesson(narrow.token, evidence)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const { id, digest } = await submitProposal(token, await draftLesson(token, evidence));
    expect((await reviewProposal({ id, digest })).conflicts).toEqual([]);
    await rejectProposal({ id });
    expect((await loadWorkspace()).raceReviews).toEqual([]);
    const next = await submitProposal(token, {
      ...(await draftLesson(token, evidence)),
      retryRejected: id,
    });
    const review = await reviewProposal({ id: next.id, digest: next.digest });
    const result = await applyProposal({
      id: next.id,
      digest: next.digest,
      confirmedRaceResult: true,
      reviewedContextDigest: review.currentContextDigest,
      ...key(),
    });
    expect((await loadWorkspace()).raceReviews[0]?.lessons[0]?.evidence).toEqual(evidence);
    await undoChange({ id: result.id, ...key() });
  });
  async function pacingFixture(selection = [first]) {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const target = randomUUID(),
      other = randomUUID(),
      day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    for (const id of [target, other])
      await mutate({
        ...key(),
        commands: [
          {
            action: 'event.create',
            values: { id, date: day, title: 'Upcoming ' + id.slice(0, 5), kind: 'race' },
          },
        ],
      });
    const { token, grant } = await read(
      false,
      true,
      false,
      false,
      true,
      {
        from: day,
        to: day,
        includeNotes: false,
        raceIds: [target],
      },
      selection,
    );
    const { stamp, ...section } = await citation(token);
    const proposal = async (targetRaceId: string) => ({
      ...key(),
      contextDigest: (await contextForToken(token)).contextDigest,
      summary: 'Start more steadily.',
      splitEvidence: { stamp, sourceRaceId: first, targetRaceId, sections: [section] },
      commands: [
        {
          action: 'racePlan.create',
          values: {
            eventId: targetRaceId,
            courseId: null,
            briefing: 'Controlled opening.',
            pacing: [{ fromMeters: 0, toMeters: 500, effort: 'Steady' }],
          },
        },
      ],
    });
    return { token, proposal, target, other, grant };
  }

  it('binds a comparison to a separately selected future pacing target', async () => {
    const { token, proposal, target, other } = await pacingFixture(races);
    const { evidence } = await raceComparisonForToken(token, compareQuery);
    const draft = {
      ...(await proposal(target)),
      splitEvidence: undefined,
      comparisonEvidence: { ...evidence, targetRaceId: target },
    };
    await expect(
      preflightProposal(token, {
        ...draft,
        comparisonEvidence: { ...evidence, targetRaceId: other },
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(evidence.query).toMatchObject({ hideStructured: true, hideResults: true });
    await expect(
      submitProposal(token, {
        ...draft,
        ...key(),
        comparisonEvidence: {
          ...draft.comparisonEvidence,
          query: { ...evidence.query, hideResults: undefined, hideStructured: undefined },
        },
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await preflightProposal(token, draft);
    const { id, digest } = await submitProposal(token, draft);
    const review = await reviewProposal({ id, digest });
    expect(review.conflicts).toEqual([]);
    const apply = { id, digest, reviewedContextDigest: review.currentContextDigest };
    await expect(applyProposal({ ...apply, ...key() })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
    const saved = await applyProposal({ ...apply, ...key(), confirmedComparison: true });
    expect(
      (await loadWorkspace()).racePlans.find((r) => r.eventId === target)?.pacing,
    ).toHaveLength(1);
    await undoChange({ id: saved.id, ...key() });
    expect((await loadWorkspace()).racePlans.find((r) => r.eventId === target)).toBeUndefined();
  });

  it('blocks owner review and apply if split permission is withdrawn from a cited comparison', async () => {
    const { token, proposal, target, grant } = await pacingFixture(races);
    const { evidence } = await raceComparisonForToken(token, compareQuery);
    const { id, digest } = await submitProposal(token, {
      ...(await proposal(target)),
      splitEvidence: undefined,
      comparisonEvidence: { ...evidence, targetRaceId: target },
    });
    const review = await reviewProposal({ id, digest });
    expect(review.conflicts).toEqual([]);
    await connection()`update host.grants set scope=scope#-'{history,raceHistory,raceAnalysis,splits}' where id=${grant.id}`;
    expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('forbidden');
    await expect(
      applyProposal({
        id,
        digest,
        ...key(),
        confirmedComparison: true,
        reviewedContextDigest: review.currentContextDigest,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect((await loadWorkspace()).racePlans.some((p) => p.eventId === target)).toBe(false);
  });

  it.each(['comparison', 'split'])(
    'rechecks the %s grant at the final pacing write and rolls back an expired application',
    async (source) => {
      const { token, proposal, target, grant } = await pacingFixture(races);
      const draft = await proposal(target);
      const { id, digest } = await submitProposal(
        token,
        source === 'split'
          ? draft
          : {
              ...draft,
              splitEvidence: undefined,
              comparisonEvidence: {
                ...(await raceComparisonForToken(token, compareQuery)).evidence,
                targetRaceId: target,
              },
            },
      );
      const review = await reviewProposal({ id, digest });
      expect(review.conflicts).toEqual([]);
      const load = services.loadProfile;
      const hook = vi.spyOn(services, 'loadProfile').mockImplementationOnce(async (tx) => {
        if (!tx) throw new Error('Expected the application transaction');
        await tx`update host.grants set expires_at=clock_timestamp()-interval '1 second' where id=${grant.id}`;
        return load(tx);
      });
      try {
        await expect(
          applyProposal({
            id,
            digest,
            ...key(),
            ...(source === 'split'
              ? { confirmedSplitEvidence: true }
              : { confirmedComparison: true }),
            reviewedContextDigest: review.currentContextDigest,
          }),
        ).rejects.toMatchObject({ code: 'invalid_grant' });
      } finally {
        hook.mockRestore();
      }
      expect((await loadWorkspace()).racePlans.some((p) => p.eventId === target)).toBe(false);
      expect((await reviewProposal({ id, digest })).conflicts).toEqual([]);
    },
  );

  it('hides a pacing proposal after split access to the source race is removed', async () => {
    const { token, proposal, target, grant } = await pacingFixture();
    const stored = await submitProposal(token, await proposal(target));
    const status = async () => raceProposalsForToken(token, { proposalId: stored.id });
    expect((await status()).items[0]?.targets).toEqual([{ kind: 'racePlan', raceId: target }]);
    await connection()`update host.grants set scope=scope#-'{history,raceHistory,raceAnalysis,splits}' where id=${grant.id}`;
    expect(await status()).toEqual({ items: [], nextBefore: null });
  });

  it('restricts split confirmation to changed pacing and preserves race day preparations', async () => {
    const { token, proposal, target } = await pacingFixture();
    const draft = await proposal(target);
    const initial = draft.commands[0]!.values;
    await expect(
      preflightProposal(token, {
        ...draft,
        commands: [{ action: 'racePlan.create', values: { ...initial, stations: [] } }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_pacing_target' });
    const id = randomUUID();
    const gear = [{ id: randomUUID(), name: 'Lamp', where: 'Pack', mandatory: true, packed: true }];
    const finishCutoff = { dayOffset: 0, time: '15:00' };
    await mutate({
      ...key(),
      commands: [{ action: 'racePlan.create', values: { ...initial, id, gear, finishCutoff } }],
    });
    const plan = (await loadWorkspace()).racePlans.find((p) => p.id === id)!;
    const context = await proposal(target);
    const update = (values: object) => ({
      ...context,
      ...key(),
      commands: [
        {
          action: 'racePlan.update',
          id,
          expectedRevision: plan.revision,
          values: { courseId: null, ...values },
        },
      ],
    });
    const changed = [{ fromMeters: 0, toMeters: 500, effort: 'More controlled' }];
    for (const values of [
      { pacing: initial.pacing },
      { pacing: initial.pacing, gear: [] },
      { pacing: changed, gear: [] },
      { pacing: changed, stations: [] },
      { pacing: changed, finishCutoff: null },
      { pacing: changed, briefing: 'Replacement' },
    ]) {
      await expect(submitProposal(token, update(values))).rejects.toMatchObject({
        code: 'invalid_pacing_target',
      });
    }
    const submitted = await submitProposal(token, update({ pacing: changed }));
    const input = { id: submitted.id, digest: submitted.digest };
    const review = await reviewProposal(input);
    expect(review.conflicts).toEqual([]);
    const applied = await applyProposal({
      ...key(),
      ...input,
      confirmedSplitEvidence: true,
      reviewedContextDigest: review.currentContextDigest,
    });
    expect((await loadWorkspace()).racePlans.find((p) => p.id === id)).toMatchObject({
      pacing: changed,
      gear,
      finishCutoff,
      briefing: initial.briefing,
    });
    await undoChange({ id: applied.id, ...key() });
    expect((await loadWorkspace()).racePlans.find((p) => p.id === id)?.pacing).toEqual(
      initial.pacing,
    );
  });

  it('binds split pacing to the approved future event and rechecks the recording at apply', async () => {
    const { token, proposal, target, other } = await pacingFixture();
    await expect(submitProposal(token, await proposal(other))).rejects.toMatchObject({
      code: 'forbidden',
    });
    const draft = await proposal(target);
    await expect(
      preflightProposal(token, {
        ...draft,
        splitEvidence: { ...draft.splitEvidence, targetRaceId: other },
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await preflightProposal(token, draft);
    const { id, digest } = await submitProposal(token, draft);
    expect((await proposalDetails({ id })).splitEvidence).toEqual(draft.splitEvidence);
    const review = await reviewProposal({ id, digest });
    expect(review.conflicts).toEqual([]);
    const input = { id, digest, reviewedContextDigest: review.currentContextDigest };
    await expect(applyProposal({ ...input, ...key() })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
    const applied = await applyProposal({ ...input, confirmedSplitEvidence: true, ...key() });
    expect(
      (await loadWorkspace()).racePlans.find((p) => p.eventId === target)?.pacing[0]?.effort,
    ).toBe('Steady');
    await undoChange({ id: applied.id, ...key() });
    const stale = await submitProposal(token, await proposal(target));
    const pending = await reviewProposal({ id: stale.id, digest: stale.digest });
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    await expect(
      applyProposal({
        id: stale.id,
        digest: stale.digest,
        reviewedContextDigest: pending.currentContextDigest,
        confirmedSplitEvidence: true,
        ...key(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect((await loadWorkspace()).racePlans.some((p) => p.eventId === target)).toBe(false);
  });

  async function draftLesson(token: string, evidence: IntervalEvidence) {
    return {
      ...key(),
      contextDigest: (await raceHistoryForToken(token, { raceIds: [first] })).rows[0]!.result!
        .contextDigest,
      summary: 'Save the reviewed stop lesson.',
      commands: [
        {
          action: 'raceResult.patch',
          raceId: first,
          source: 'owner',
          values: {},
          suggestedLessons: [
            { kind: 'change', text: 'Check the watch timer at the aid station.', evidence },
          ],
        },
      ],
    };
  }

  it('checks interval access and bounds even when a lesson contains a valid recording stamp', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const { token } = await read(false, true, true, true);
    const stamp = (await raceRecordingForToken(token, request)).intervalAccess!.stamp;
    const evidence: IntervalEvidence = { stamp, interval: { axis: 'seconds', from: 0, to: 210 } };
    const limited = await read(false, true, false, true);
    await expect(
      submitProposal(limited.token, await draftLesson(limited.token, evidence)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      submitProposal(
        token,
        await draftLesson(token, { stamp, interval: { ...evidence.interval, to: 211 } }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_interval' });
    expect((await loadWorkspace()).raceReviews).toHaveLength(0);
    expect(provider).toHaveBeenCalledOnce();
  });

  it('requires review to save interval evidence, supports undo and rejects replaced recordings', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const { token } = await read(true, true, true, true);
    const stamp = (await raceRecordingForToken(token, request)).intervalAccess!.stamp;
    const evidence: IntervalEvidence = { stamp, interval: { axis: 'seconds', from: 0, to: 210 } };
    const proposal = await submitProposal(token, await draftLesson(token, evidence));
    const review = await reviewProposal({ id: proposal.id, digest: proposal.digest });
    const input = {
      id: proposal.id,
      digest: proposal.digest,
      reviewedContextDigest: review.currentContextDigest,
    };
    await expect(applyProposal({ ...input, ...key() })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
    const applied = await applyProposal({ ...input, ...key(), confirmedRaceResult: true });
    expect((await loadWorkspace()).raceReviews[0]?.lessons[0]?.evidence).toEqual(evidence);
    await undoChange({ id: applied.id, ...key() });
    expect((await loadWorkspace()).raceReviews).toHaveLength(0);
    const { id, digest } = await submitProposal(token, await draftLesson(token, evidence));
    const pending = await reviewProposal({ id, digest });
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    await expect(
      applyProposal({
        id,
        digest,
        reviewedContextDigest: pending.currentContextDigest,
        confirmedRaceResult: true,
        ...key(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await expect(submitProposal(token, await draftLesson(token, evidence))).rejects.toMatchObject({
      code: 'stale_context',
    });
    expect((await loadWorkspace()).raceReviews).toHaveLength(0);
  });

  it('preserves a later owner edit when undoing an accepted interval lesson would overwrite it', async () => {
    provider.mockResolvedValue(recordedFit());
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const reviewId = await addReview(first, null);
    const { token } = await read(false, true, true, true);
    const stamp = (await raceRecordingForToken(token, request)).intervalAccess!.stamp;
    const evidence: IntervalEvidence = { stamp, interval: { axis: 'meters', from: 100, to: 300 } };
    const { id, digest } = await submitProposal(token, await draftLesson(token, evidence));
    const review = await reviewProposal({ id, digest });
    const applied = await applyProposal({
      ...key(),
      id,
      digest,
      reviewedContextDigest: review.currentContextDigest,
      confirmedRaceResult: true,
    });
    const saved = (await loadWorkspace()).raceReviews[0]!;
    const edited = { ...saved.lessons[0]!, text: 'Owner correction' };
    await mutate({
      ...key(),
      commands: [
        {
          action: 'raceReview.update',
          id: reviewId,
          expectedRevision: saved.revision,
          values: { lessons: [edited] },
        },
      ],
    });
    await expect(undoChange({ id: applied.id, ...key() })).rejects.toMatchObject({
      code: 'undo_conflict',
    });
    expect((await loadWorkspace()).raceReviews[0]?.lessons).toEqual([{ ...edited, evidence }]);
  });
  it('caches a confirmed original, enforces both read grants and never returns raw telemetry', async () => {
    provider.mockResolvedValue(recordedFit());
    const minimal = await read(),
      full = await read(true);
    await expect(
      raceRecordingForToken((await read(false, false)).token, request),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(raceRecordingForToken(full.token, { raceId: second })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(raceRecordingForToken(full.token, { ...request, raw: true })).rejects.toThrow();
    expect((await raceRecordingForToken(minimal.token, request)).status).toBe('unlinked');
    await saveMatches({ ...key(), commands: [choice(await match())] });
    expect((await raceRecordingForToken(minimal.token, request)).status).toBe('summary-only');
    expect(provider).not.toHaveBeenCalled();
    const input = { ...key(), commands: [choice(await match(), 'provider')] };
    const original = await saveMatches(input);
    expect(await saveMatches(input)).toEqual(original);
    const limited = await raceRecordingForToken(minimal.token, request);
    expect(limited).toMatchObject({
      sensorsShared: false,
      source: 'garmin',
      status: 'recorded',
      coverage: {
        format: 'fit',
        recordedPauses: { seconds: 90, count: 1 },
        series: { position: { samples: 6 } },
      },
    });
    expect(JSON.stringify(limited)).not.toMatch(
      /heartRate|cadence|latitude|longitude|externalId|private-source|personal-watch|T07:|assetId|timers/,
    );
    const assetId = (await loadWorkspace()).raceLinks[0]!.route!.assetId;
    const stored = await transaction((tx) => recordedMeasurements(tx, assetId));
    expect(stored?.samples).toHaveLength(6);
    expect(stored?.timers).toHaveLength(4);
    expect(stored?.samples[2]?.[5]).toBeNull();
    const owner = recordingTracesSchema.parse(
      await transaction((tx) => readOwnerTraces(tx, request)),
    );
    expect(owner.pauses).toEqual([{ start: 60, end: 150 }]);
    expect(owner.points[3]).toMatchObject({
      seconds: 150,
      meters: 200,
      breakBefore: 'pause',
      pace: null,
    });
    expect(JSON.stringify(owner)).not.toMatch(
      /timers|assetId|private-source|personal-watch|T07:|samples":\[/,
    );
    const shared = await raceRecordingForToken(full.token, request);
    expect(shared).not.toHaveProperty('points');
    expect(shared.provenance).toBe('provider-original');
    expect(shared.coverage?.series).toMatchObject({
      heartRate: { unit: 'bpm', samples: 5 },
      cadence: { unit: 'cycles/min', samples: 6 },
    });
    expect(JSON.stringify(shared)).not.toMatch(
      /latitude|longitude|private-source|personal-watch|\.fit|\.gpx/,
    );
    expect((await match()).canEnrich).toBeUndefined();
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const relink = await raceRecordingForToken(full.token, request);
    expect(relink.coverage).toEqual(shared.coverage);
    expect(relink.recordingRevision).not.toBe(shared.recordingRevision);
    expect(await connection()`select digest from activity_records.recording_data`).toHaveLength(1);
    expect(provider).toHaveBeenCalledOnce();
    await revokeGrant({ id: full.grant.id });
    await expect(raceRecordingForToken(full.token, request)).rejects.toThrow();
    await connection()`update host.grants set expires_at=now() where id=${minimal.grant.id}`;
    await expect(raceRecordingForToken(minimal.token, request)).rejects.toThrow();
  });

  it('imports legacy route geometry with an unordered clock but rejects the same new upload', async () => {
    const row = await match();
    const id = row.candidates[0]!.id;
    const saved = recordingGpx(recordedFit()).replace('07:00:30.000Z', '06:59:30.000Z');
    expect(saved).toContain('06:59:30.000Z');
    await transaction((tx) => saveActivityRoute(tx, id, saved));
    const file = { name: 'new.gpx', bytes: Buffer.from(saved) };
    await expect(
      saveMatches({ ...key(), commands: [{ ...choice(row), route: 'manual' }] }, file),
    ).rejects.toMatchObject({ code: 'invalid_recording_time' });
    // A cached copy replaces a download in the review, so require a fresh selection.
    await expect(
      saveMatches({ ...key(), commands: [choice(row, 'provider')] }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const { token } = await read(true);
    const coverage = await raceRecordingForToken(token, request);
    expect(coverage.status).toBe('route-only');
    expect(coverage.coverage).toBeNull();
    const [asset] = await connection()`select source from race_analysis.assets`;
    const geometry = Buffer.from(asset!.source).toString('utf8');
    expect(geometry.match(/<trkpt /g)).toHaveLength(6);
    expect(geometry).not.toContain('<time>');
    expect((await match()).route).toBe('garmin');
    expect((await match()).canEnrich).toBeUndefined();
    expect((await transaction((tx) => readActivityRoute(tx, id)))?.gpx).toBe(saved);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(['paused', 'disabled'] as const)(
    'permits manual upload but no automatic or attempted download while Garmin is %s',
    async (availability) => {
      await unknownGps();
      const { token } = await authorize(true, true, [first]);
      const old = await match();
      try {
        if (availability === 'disabled') {
          await setPluginActivation({ id: 'garmin', enabled: false });
          await advanceActivation('athlete_panel_app', process.cwd(), 'garmin');
        } else access.mockReturnValue({ revision: 'fixture', status: () => 'paused' });
        access.mockClear();
        const row = await match();
        const candidate = row.candidates[0]!;
        expect(candidate.garminGps).toMatchObject({
          evidence: 'unknown',
          availability,
          action: null,
        });
        const hinted = row.candidates.find((c) => c.garminGps?.evidence === 'hint')!;
        expect(hinted).toMatchObject({
          routeAvailable: false,
          garminGps: { availability, action: null },
        });
        const response = await api(token, 'race-matches');
        expect(response.status).toBe(200);
        const {
          races: [visible],
          contextDigest,
        } = await response.json();
        expect(visible.candidates[0].garminGps).toEqual(candidate.garminGps);
        const input = {
          ...key(),
          commands: [choice(visible, 'tryGarmin')],
          summary: 'Attempt unavailable GPS',
          contextDigest,
        };
        expect((await api(token, 'propose-check', input)).ok).toBe(false);
        expect((await api(token, 'propose', input)).ok).toBe(false);
        await expect(
          saveMatches({ ...key(), commands: [choice(old, 'tryGarmin')] }),
        ).rejects.toMatchObject({ code: 'stale_context' });
        expect(downloadSummary([garminRetrieval('manual', candidate)])).toBe(
          '0 Garmin downloads on confirmation',
        );
        await saveMatches(
          { ...key(), commands: [{ ...choice(row), route: 'manual' }] },
          originalFile,
        );
        expect((await match()).route).toBe('manual');
        expect(provider).not.toHaveBeenCalled();
        if (availability === 'disabled') expect(access).not.toHaveBeenCalled();
      } finally {
        if (availability === 'disabled') await seedProviders('garmin');
      }
    },
  );
  it('keeps saved tracks usable but blocks downloads and stale enrichment after Garmin is disabled', async () => {
    const row = await match();
    const id = row.candidates[0]!.id;
    await transaction((tx) => saveActivityRoute(tx, id, recordingGpx(recordedFit())));
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const before = await match();
    expect(before.canEnrich).toBe(true);
    try {
      await setPluginActivation({ id: 'garmin', enabled: false });
      await advanceActivation('athlete_panel_app', process.cwd(), 'garmin');
      const disabled = await match();
      expect(disabled.canEnrich).toBeUndefined();
      expect(disabled.candidates[0]!.garminGps).toMatchObject({
        evidence: 'cached',
        action: 'provider',
        availability: 'local',
      });
      expect(downloadSummary([garminRetrieval('provider', disabled.candidates[0])])).toBe(
        '0 Garmin downloads on confirmation',
      );
      expect(
        disabled.candidates.filter((c) => c.provider === 'garmin' && c.routeAvailable),
      ).toMatchObject([{ id }]);
      await expect(
        saveMatches({ ...key(), commands: [{ ...choice(before), route: 'enrich' }] }),
      ).rejects.toMatchObject({ code: 'stale_context' });
      await saveMatches({ ...key(), commands: [choice(disabled, 'provider')] });
      expect((await match()).route).toBe('garmin');
      expect(provider).not.toHaveBeenCalled();
    } finally {
      await seedProviders('garmin');
    }
  });

  it('checks enrichment against the exact saved and uncached tracks across a race batch', async () => {
    const rows = await ownerMatches({ raceIds: races });
    const commands = rows.map((row, i) => {
      const candidate = row.candidates.find(
        (c) => c.provider === 'garmin' && c.startedAt?.includes(i ? '06:20' : '07:00'),
      )!;
      return {
        ...choice(row, 'provider'),
        activityId: candidate.id,
        expectedActivityRevision: candidate.revision,
      };
    });
    const file = recordedFit();
    await transaction(async (tx) => {
      for (const command of commands)
        await saveActivityRoute(tx, command.activityId!, recordingGpx(file));
    });
    const refreshed = await ownerMatches({ raceIds: races });
    await saveMatches({
      ...key(),
      commands: commands.map((command, i) => ({
        ...command,
        matchDigest: refreshed[i]!.matchDigest,
      })),
    });
    const available = async () =>
      (await ownerMatches({ raceIds: races })).map((row) => row.canEnrich);
    expect(await available()).toEqual([true, true]);
    await transaction((tx) => saveActivityRoute(tx, commands[1]!.activityId!, track));
    expect(await available()).toEqual([true, undefined]);
    provider.mockResolvedValue(file);
    await saveMatches({ ...key(), commands: [{ ...choice(await match()), route: 'enrich' }] });
    expect(await available()).toEqual([undefined, undefined]);
    expect(provider).toHaveBeenCalledOnce();
  });

  it('requires explicit owner enrichment of a legacy Garmin track and rejects different or failed originals', async () => {
    const row = await match();
    const id = row.candidates[0]!.id;
    const file = recordedFit();
    await transaction((tx) => saveActivityRoute(tx, id, recordingGpx(file)));
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    const old = await match();
    expect(old.canEnrich).toBe(true);
    access.mockReturnValueOnce({ revision: 'fixture', status: () => 'paused' });
    expect((await match()).canEnrich).toBeUndefined();
    const { token } = await read(true);
    const before = await raceRecordingForToken(token, request);
    expect(before.coverage?.series.heartRate).toBeUndefined();
    expect(provider).not.toHaveBeenCalled();
    const input = { ...key(), commands: [{ ...choice(old), route: 'enrich' }] };
    provider
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(recordedFit(true, '2024-06-03'))
      .mockResolvedValueOnce(file);
    await expect(saveMatches(input)).rejects.toMatchObject({ code: 'no_route' });
    await expect(saveMatches(input)).rejects.toMatchObject({ code: 'no_enrichment' });
    expect(await raceRecordingForToken(token, request)).toEqual(before);
    const enriched = await saveMatches(input);
    expect((await raceRecordingForToken(token, request)).coverage?.series.heartRate).toBeDefined();
    expect((await match()).canEnrich).toBeUndefined();
    await undoChange({ ...key(), id: enriched.id });
    expect((await raceRecordingForToken(token, request)).coverage).toEqual(before.coverage);
    await saveMatches({ ...key(), commands: [choice(await match(), 'provider')] });
    expect((await raceRecordingForToken(token, request)).coverage?.format).toBe('fit');
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it('denies a race-day-only grant when the recording runs into the next day', async () => {
    const row = await match();
    const file = {
      name: 'night.gpx',
      bytes: Buffer.from(
        syntheticGpx({ count: 125, km: 5, seconds: 3600 })
          .replaceAll('2027-06-01T07:', '2024-06-02T23:')
          .replaceAll('2027-06-01T08:', '2024-06-03T00:'),
      ),
    };
    await saveMatches(
      {
        ...key(),
        commands: [
          { ...choice(row), route: 'manual', activityId: null, expectedActivityRevision: null },
        ],
      },
      file,
    );
    const limited = await read(true);
    await expect(raceRecordingForToken(limited.token, request)).rejects.toMatchObject({
      code: 'forbidden',
    });
    const choices = await comparisonOptionsForToken(limited.token, request);
    expect(choices.selected.available).toEqual([]);
    const raceDay = await read(false, true, false, false, true, null, races);
    const page = await comparisonOptionsForToken(raceDay.token, { raceId: second });
    expect(page.options[0]?.available).toEqual([]);
    await expect(raceComparisonForToken(raceDay.token, compareQuery)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it('keeps standalone FIT measurements on same-activity owner and agent relinks until an explicit change', async () => {
    const row = await match();
    const activityId = row.candidates[0]!.id;
    const upload = { ...choice(row), route: 'manual' };
    await saveMatches({ ...key(), commands: [upload] }, recordedFit(false));
    const { sampleId } = (await loadWorkspace()).raceLinks[0]!;
    expect(sampleId).toBeTruthy();
    const refreshSource = () =>
      transaction(async (tx) => {
        const { activity } = (await readActivityRoute(tx, activityId))!;
        await recordsRepository.save(
          'activity',
          { ...activity, revision: activity.revision + 1 },
          tx,
        );
      });
    const same = choice(await match());
    await expect(saveMatches({ ...key(), commands: [same] })).rejects.toMatchObject({
      code: 'unchanged_match',
    });
    await refreshSource();
    await saveMatches({ ...key(), commands: [choice(await match())] });
    expect((await loadWorkspace()).raceLinks[0]).toMatchObject({
      activityId,
      sampleId,
      activityRevision: 2,
    });
    const { token } = await authorize(true, false, [first]);
    await refreshSource();
    const snapshot = await raceMatchesForToken(token);
    expect(JSON.stringify(snapshot)).not.toContain(sampleId!);
    const input = {
      ...key(),
      commands: [choice(snapshot.races[0]!)],
      contextDigest: snapshot.contextDigest,
      summary: 'Refresh the existing recording',
    };
    const { id, digest } = await submitProposal(token, input);
    const review = await reviewProposal({ id, digest });
    expect(review.conflicts).toEqual([]);
    await applyProposal({
      ...key(),
      id,
      digest,
      reviewedContextDigest: review.currentContextDigest,
    });
    expect((await loadWorkspace()).raceLinks[0]).toMatchObject({
      activityId,
      sampleId,
      activityRevision: 3,
    });
    const current = await match();
    const other = current.candidates.find((c) => c.id !== activityId)!;
    const replace = await saveMatches({
      ...key(),
      commands: [
        { ...choice(current), activityId: other.id, expectedActivityRevision: other.revision },
      ],
    });
    expect((await loadWorkspace()).raceLinks[0]?.sampleId).toBeUndefined();
    await undoChange({ ...key(), id: replace.id });
    expect((await loadWorkspace()).raceLinks[0]?.sampleId).toBe(sampleId);
    await saveMatches({
      ...key(),
      commands: [
        {
          ...choice(await match()),
          operation: 'unlink',
          activityId: null,
          expectedActivityRevision: null,
        },
      ],
    });
    expect((await loadWorkspace()).raceLinks[0]?.sampleId).toBeUndefined();
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(['stationary', 'short'] as const)(
    'saves a timed FIT with %s GPS without creating a route',
    async (mode) => {
      const row = await match();
      await saveMatches(
        {
          ...key(),
          commands: [
            { ...choice(row), route: 'manual', activityId: null, expectedActivityRevision: null },
          ],
        },
        recordedFit(mode),
      );
      const link = (await loadWorkspace()).raceLinks[0]!;
      expect(link.route).toBeNull();
      expect(link.sampleId).toBeTruthy();
      expect(await connection()`select id from race_analysis.assets`).toHaveLength(0);
      const { token } = await read(true);
      expect(await raceRecordingForToken(token, request)).toMatchObject({
        status: 'recorded',
        coverage: {
          recordedPauses: { seconds: 90 },
          series: { position: { samples: 6 }, heartRate: { samples: 5 } },
        },
      });
      expect(provider).not.toHaveBeenCalled();
    },
  );

  it('supports FIT without GPS and preserves a valid version on failed replacement', async () => {
    const { token } = await read(true);
    const manual = async () => {
      const row = await match();
      return {
        ...key(),
        commands: [
          { ...choice(row), activityId: null, expectedActivityRevision: null, route: 'manual' },
        ],
      };
    };
    await saveMatches(await manual(), recordedFit(false));
    const before = await raceRecordingForToken(token, request);
    expect(before).toMatchObject({
      source: 'manual',
      status: 'recorded',
      coverage: { elapsedSeconds: 210 },
    });
    expect(before.coverage?.series.position).toBeUndefined();
    expect((await loadWorkspace()).raceLinks[0]!.route).toBeNull();
    await expect(
      saveMatches(await manual(), recordedFit(false, '2024-06-03')),
    ).rejects.toMatchObject({ code: 'recording_date' });
    await expect(
      saveMatches(await manual(), { name: 'bad.fit', bytes: Buffer.from('bad') }),
    ).rejects.toThrow();
    expect(await raceRecordingForToken(token, request)).toEqual(before);
    await saveMatches(await manual(), recordedFit());
    const after = await raceRecordingForToken(token, request);
    expect(after.coverage?.series.position).toBeDefined();
    expect(after.recordingRevision).not.toBe(before.recordingRevision);
    expect(provider).not.toHaveBeenCalled();
  });
});

it('keeps mixed recording drafts whole, redacts them after narrowing access and preserves owner inspection', async () => {
  const { token, grant } = await authorize(true, true, races, true);
  const initial = await raceMatchesForToken(token);
  const draft = await checked(token, initial.races);
  const page = await raceMatchesForToken(token);
  expect(page.contextDigest).toBe(initial.contextDigest);
  for (const row of page.races)
    expect(row.proposalStatus).toMatchObject([{ proposalId: draft.id, kind: 'raceLink' }]);
  const query = { raceId: races[0], proposalId: draft.id };
  expect((await raceProposalsForToken(token, query)).items[0]?.targets).toHaveLength(races.length);
  await connection()`update host.grants set scope=jsonb_set(scope,'{history,raceMatching,raceIds}',jsonb_build_array(${races[0]!}::text)) where id=${grant.id}`;
  expect(await raceProposalsForToken(token, query)).toEqual({ items: [], nextBefore: null });
  const limited = await raceMatchesForToken(token);
  expect(JSON.stringify(limited)).not.toContain(draft.id);
  const own = {
    ...key(),
    commands: limited.races.map((r) => choice(r)),
    summary: 'One recording',
    contextDigest: limited.contextDigest,
  };
  expect(await preflightProposal(token, own)).toMatchObject({ status: 'checked' });
  await expect(preflightProposal(token, { ...own, replaces: [draft.id] })).rejects.toMatchObject({
    code: 'invalid_predecessor',
  });
  expect((await proposalDetails({ id: draft.id })).changes).toHaveLength(races.length);
  expect(provider).not.toHaveBeenCalled();
});

it('links separate pending recording and result actions and retains an expired grant’s link-only review deadline', async () => {
  const period = { from: date, to: date };
  const { token, grant } = await createGrant({
    version: 2,
    raceProposalStatus: true,
    label: 'Private recording and result',
    planning: null,
    history: {
      ...period,
      weekStartsOn: 1,
      includeNotes: false,
      categories: ['activities'],
      raceMatching: { raceIds: races, propose: true, importRoutes: false },
      raceHistory: {
        ...period,
        raceIds: races,
        read: true,
        raceResults: { read: true, structured: true, propose: true },
      },
    },
  });
  const initial = await raceMatchesForToken(token);
  const raceId = initial.races[0]!.raceId;
  const link = await submitProposal(token, {
    ...key(),
    commands: initial.races.map((r) => choice(r)),
    summary: 'Link both recordings',
    contextDigest: initial.contextDigest,
  });
  const history = async () => (await raceHistoryForToken(token, { raceIds: [raceId] })).rows[0]!;
  const result = await submitProposal(token, {
    ...key(),
    commands: [
      {
        action: 'raceResult.patch',
        source: 'owner',
        raceId,
        values: { outcome: 'finished', officialSeconds: 4092 },
      },
    ],
    summary: 'Draft one result',
    contextDigest: (await history()).result!.contextDigest,
  });
  expect((await history()).proposalStatus?.map((p) => p.proposalId)).toEqual([result.id, link.id]);
  expect(await pendingRaces({ raceIds: [raceId] })).toEqual([
    { raceId, kind: 'raceResult', proposalId: result.id },
    { raceId, kind: 'raceLink', proposalId: link.id },
  ]);
  expect((await proposalDetails({ id: link.id })).changes).toHaveLength(2);
  await connection()`update host.grants set expires_at=now()-interval '1 minute' where id=${grant.id}`;
  await expect(raceProposalsForToken(token, { raceId })).rejects.toMatchObject({ status: 401 });
  expect(await pendingRaces({ raceIds: [raceId] })).toEqual([
    { raceId, kind: 'raceLink', proposalId: link.id },
  ]);
  expect((await reviewProposal({ id: link.id, digest: link.digest })).applicability).toBe('ready');
  expect((await reviewProposal({ id: result.id, digest: result.digest })).applicability).toBe(
    'expired',
  );
});
