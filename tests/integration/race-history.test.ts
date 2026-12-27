import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, it, expect, vi } from 'vitest';
import * as services from '../../instance/services';
import {
  assistantAccess,
  recommendedPermissions,
  raceHistoryFromSearch,
  activitySchema,
  emptyRaceReviewFields,
  raceReviewSchema,
  agentCommandSchema,
  type HistoryScope,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import {
  createGrant,
  raceProposalsForToken,
  raceHistoryForToken,
  raceOverviewForToken,
  submitProposal,
  rejectProposal,
  preflightProposal,
  proposalDetails,
  reviewProposal,
  applyProposal,
  revokeGrant,
  raceMatchesForToken,
} from '../../plugins/agent-bridge/service';
import { inboxPage, pendingRaces } from '../../plugins/agent-bridge/workspace-lists';
import { readRaceHistory } from '../../plugins/race-analysis/race-history';
import { ownerMatches, saveMatches } from '../../plugins/race-analysis/race-links';
import { readHistory } from '../../plugins/agent-bridge/history';
import { trainingRepository } from '../../plugins/training/repository';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { mutate, undoChange } from '../../plugins/training/service';
import { syntheticDay } from '../fixtures/historical';
import { POST } from '../../apps/web/app/api/agent/[operation]/route';

const key = () => ({ idempotencyKey: randomUUID() });
const ids = Array.from({ length: 5 }, () => randomUUID());
const start = '2024-01-01',
  end = '2024-12-31';
const grant = (
  raceIds: string[] | 'all' = ids.slice(0, 2),
  results = true,
  categories: string[] = ['activities', 'training'],
) =>
  createGrant({
    version: 2,
    label: 'Synthetic race reader',
    planning: null,
    history: {
      from: start,
      to: end,
      weekStartsOn: 1,
      includeNotes: false,
      categories,
      raceHistory: {
        from: start,
        to: end,
        raceIds,
        read: true,
        ...(results ? { raceResults: { read: true } } : {}),
      },
    },
  });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate race_analysis.reference_efforts,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
  await transaction(async (tx) => {
    for (const [index, id] of ids.entries()) {
      const date = '2024-02-0' + (index + 1);
      const event = {
        id,
        revision: 1,
        kind: 'race' as const,
        date,
        title: 'Ridge ' + (2018 + index),
        notes: 'Personal',
        raceEdition: { series: 'Series', variant: 'Loop', distanceMeters: 10000 },
      };
      await trainingRepository.save('event', event, tx);
      if (index === 4) continue;
      const a = activitySchema.parse({
        ...syntheticDay(date, index + 1).activities[0],
        localDate: date,
        id: randomUUID(),
        externalId: randomUUID(),
        distanceMeters: index === 2 ? 5000 : 10000,
        durationSeconds: 3600 + index * 60,
        elevationMeters: 0,
      });
      if (index !== 3) await recordsRepository.save('activity', a, tx);
      await trainingRepository.save(
        'raceReview',
        raceReviewSchema.parse({
          ...emptyRaceReviewFields,
          revision: 1,
          id: randomUUID(),
          raceDate: date,
          eventId: id,
          planned: null,
          timezone: 'UTC',
          outcome: ['finished', 'finished', 'missedCutoff', 'didNotStart'][index],
          activity:
            index === 3
              ? null
              : {
                  id: a.id,
                  startedAt: a.startedAt,
                  durationSeconds: a.durationSeconds,
                  distanceMeters: a.distanceMeters,
                  elevationGainMeters: 0,
                  averageHeartRate: null,
                },
        }),
        tx,
      );
    }
  });
});

it('limits aggregates, suggestions, bests and owner links to the grant before pagination', async () => {
  const { token } = await grant([ids[0]!, ids[2]!]);
  const result = await raceHistoryForToken(token, { limit: 1, sort: 'date', direction: 'asc' });
  expect(result.totals).toMatchObject({
    events: 2,
    finished: 1,
    dnf: 1,
    distanceMeters: { count: 2, value: 15000 },
  });
  expect(result.pages).toBe(2);
  expect(result.seasonTotals.events).toBe(2);
  expect(result.proposals).toEqual({ linkRaceIds: [], results: false });
  expect(result.rows[0]).toMatchObject({ id: ids[0], best: false, editions: [{ id: ids[2] }] });
  for (const id of [ids[1], ids[3], ids[4]]) expect(JSON.stringify(result)).not.toContain(id);
  expect(JSON.stringify(result)).not.toContain('Personal');
  expect((await raceHistoryForToken(token, { raceIds: [ids[1]!] })).totals.events).toBe(0);
  expect((await raceHistoryForToken(token, { search: '2019' })).totals.events).toBe(0);
  const owner = await readSnapshot((tx) =>
    readRaceHistory(
      tx,
      raceHistoryFromSearch(new URL(result.ownerPath, 'http://localhost').search),
    ),
  );
  expect(owner.totals).toEqual(result.totals);
  expect(owner.rows).toEqual(result.rows);
  const all = await grant('all');
  const response = await POST(
    new Request('http://localhost/api/agent/race-history', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + all.token, 'content-type': 'application/json' },
      body: '{}',
    }),
    { params: Promise.resolve({ operation: 'race-history' }) },
  );
  expect(response.status).toBe(200);
  const whole = await response.json();
  expect(whole.totals).toMatchObject({
    events: 5,
    finished: 2,
    starts: 3,
    dns: 1,
    dnf: 1,
    unknown: 1,
  });
  expect(whole.totals.coverage).toEqual({
    activities: { count: 3, eligible: 4 },
    results: { count: 4, eligible: 5 },
    tracks: { count: 0, eligible: 4 },
  });
  expect(whole.totals.recorded.durationSeconds).toEqual({ count: 3, value: 10980 });
  expect(whole.totals).toEqual(
    (await readSnapshot((tx) => readRaceHistory(tx, { year: 2024 }))).totals,
  );
});

it('requires explicit results and activity permissions and cannot propose links or use general history with a race-only grant', async () => {
  const { token } = await grant('all', false, []);
  const history = await raceHistoryForToken(token, {});
  expect(
    history.rows.every(
      (r) =>
        !r.edition &&
        r.hasActivity === null &&
        r.timeSeconds === null &&
        r.distanceMeters === null &&
        !r.best,
    ),
  ).toBe(true);
  expect(history.totals.coverage).toEqual({ results: { count: 4, eligible: 5 } });
  for (const t of [history.totals, history.seasonTotals]) {
    expect(t.recorded).toBeUndefined();
    expect(t.manual).toBeUndefined();
  }
  expect(history.missingPaths).toEqual({ result: expect.stringContaining('missing=result') });
  expect(history.incomplete?.preview.map((r) => r.missing)).toEqual([['result']]);
  expect(history.rows.every((r) => !r.recording && !r.track)).toBe(true);
  expect((await raceHistoryForToken(token, { missing: 'activity' })).totals.events).toBe(0);
  expect((await raceHistoryForToken(token, { missing: 'result' })).totals.events).toBe(1);
  await expect(readHistory(token, 'discover')).rejects.toMatchObject({ status: 403 });
  await expect(raceMatchesForToken(token)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submitProposal(token, {
      ...key(),
      commands: [
        {
          action: 'raceLink.set',
          operation: 'link',
          raceId: ids[0],
          activityId: randomUUID(),
          expectedActivityRevision: 1,
          expectedRaceRevision: 1,
          expectedLinkRevision: 0,
          route: 'none',
          matchDigest: 'a'.repeat(64),
        },
      ],
      contextDigest: 'b'.repeat(64),
      summary: 'Link race',
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  const watch = await grant('all', false, ['activities']);
  const limited = await raceHistoryForToken(watch.token, {});
  expect(limited.totals.times.watch.count).toBe(3);
  expect(limited.rows.every((r) => !r.edition && !r.best)).toBe(true);
});

it('only offers matching proposals on separately approved races on the current page', async () => {
  const { token } = await createGrant({
    version: 2,
    label: 'Selected matching access',
    planning: null,
    history: {
      from: start,
      to: end,
      weekStartsOn: 1,
      includeNotes: false,
      categories: ['activities'],
      raceHistory: { read: true, from: start, to: end, raceIds: 'all' },
      raceMatching: { raceIds: [ids[4]!], propose: true, importRoutes: false },
    },
  });
  const first = await raceHistoryForToken(token, { limit: 1 });
  expect(first.proposals).toEqual({ linkRaceIds: [ids[4]], results: false });
  const rest = await raceHistoryForToken(token, { limit: 1, page: 2 });
  expect(rest.proposals).toEqual({ linkRaceIds: [], results: false });
  const recording = syntheticDay('2024-02-05', 5).activities[0]!;
  await transaction(async (tx) => {
    await recordsRepository.save('activity', recording, tx);
  });
  expect((await raceMatchesForToken(token)).races[0]?.ambiguous).toBe(true);
  await mutate({
    ...key(),
    commands: [
      {
        action: 'racePlan.create',
        values: { eventId: ids[4], courseId: null, startTime: '08:00' },
      },
    ],
  });
  const { races, contextDigest } = await raceMatchesForToken(token);
  const race = races.find((r) => r.raceId === first.proposals!.linkRaceIds[0])!;
  const { id, digest } = await submitProposal(token, {
    ...key(),
    contextDigest,
    summary: 'Link Ridge 2022 to the recorded run.',
    commands: [
      {
        action: 'raceLink.set',
        operation: 'link',
        route: 'none',
        raceId: race.raceId,
        matchDigest: race.matchDigest,
        expectedRaceRevision: race.expectedRaceRevision,
        expectedLinkRevision: race.expectedLinkRevision,
        activityId: recording.id,
        expectedActivityRevision: recording.revision,
      },
    ],
  });
  const latest = async () => (await raceHistoryForToken(token, { limit: 1 })).rows[0];
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  expect(await latest()).toMatchObject({ hasActivity: false, status: 'unknown' });
  const applied = await applyProposal({
    ...key(),
    id,
    digest,
    reviewedContextDigest: review.currentContextDigest,
  });
  expect(await latest()).toMatchObject({
    hasActivity: true,
    activityId: recording.id,
    distanceMeters: 5000,
    reviewed: false,
    status: 'unknown',
  });
  await undoChange({ id: applied.id, ...key() });
  expect(await latest()).toMatchObject({ hasActivity: false, distanceMeters: null });
});

// Commit a real concurrent write on another connection after the first snapshot read.
async function duringHistoryRead(token: string, change: () => Promise<void>) {
  const load = services.loadProfile;
  const hook = vi.spyOn(services, 'loadProfile').mockImplementationOnce(async (tx) => {
    const profile = await load(tx);
    await change();
    return profile;
  });
  try {
    return await raceHistoryForToken(token, {});
  } finally {
    hook.mockRestore();
  }
}

it.each([{ date: '2025-02-05' }, { kind: 'goal' }])(
  'keeps the approved event snapshot during an out-of-scope edit %o',
  async (values) => {
    const id = ids[4]!;
    const { token } = await grant([id]);
    const result = await duringHistoryRead(token, async () => {
      await mutate({
        ...key(),
        commands: [
          {
            action: 'event.update',
            id,
            expectedRevision: 1,
            values: { ...values, title: 'Private revision' },
          },
        ],
      });
    });
    expect(result.rows).toMatchObject([{ id, title: 'Ridge 2022', date: '2024-02-05' }]);
    expect(JSON.stringify(result)).not.toContain('Private revision');
    const next = await raceHistoryForToken(token, {});
    expect(next.seasonTotals.events).toBe(0);
    expect(next.rows).toEqual([]);
  },
);

it('denies delivery if a grant is revoked during the history snapshot', async () => {
  const { token, grant: access } = await grant();
  await expect(
    duringHistoryRead(token, async () => {
      await revokeGrant({ id: access.id });
    }),
  ).rejects.toMatchObject({ code: 'invalid_grant' });
});

it('gates reviewed times separately from watch metrics even with explicit query flags', async () => {
  const id = ids[0]!;
  const [record] =
    await connection()`select id from training.records where kind='raceReview' and data->>'eventId'=${id}`;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.update',
        id: record!.id,
        expectedRevision: 1,
        values: { startedAt: '08:00', finishedAt: { time: '09:05', dayOffset: 0 } },
      },
    ],
  });
  const { token } = await grant([id], false, ['activities']);
  const watch = await raceHistoryForToken(token, { hideResults: false });
  expect(watch.rows[0]).toMatchObject({ timeSeconds: 3600, timeSource: 'watch', edition: null });
  expect(watch.totals.times.owner).toEqual({ count: 0, value: null });
  const authorized = await grant([id], true, []);
  const result = await raceHistoryForToken(authorized.token, { hideActivities: false });
  expect(result.rows[0]).toMatchObject({
    timeSeconds: 3900,
    timeSource: 'owner',
    activityId: null,
    distanceMeters: null,
  });
  expect(result.totals.times.watch).toEqual({ count: 0, value: null });
});

it('denies existing, expired, revoked and out-of-scope grants', async () => {
  const existing = await createGrant({
    version: 2,
    label: 'Older grant',
    history: {
      from: start,
      to: end,
      categories: ['activities'],
      includeNotes: true,
      weekStartsOn: 1,
      raceMatching: { raceIds: 'all', propose: true, importRoutes: true },
    },
    planning: null,
  });
  await expect(raceHistoryForToken(existing.token, {})).rejects.toMatchObject({ status: 403 });
  await expect(grant([randomUUID()])).rejects.toMatchObject({ code: 'invalid_race' });
  const expired = await grant();
  await connection()`update host.grants set expires_at=now()-interval '1 hour' where id=${expired.grant.id}`;
  await expect(raceOverviewForToken(expired.token, { raceId: ids[0] })).rejects.toMatchObject({
    status: 401,
  });
  await expect(raceHistoryForToken(expired.token, {})).rejects.toMatchObject({
    code: 'invalid_grant',
  });
  const revoked = await grant();
  await revokeGrant({ id: revoked.grant.id });
  await expect(raceHistoryForToken(revoked.token, {})).rejects.toMatchObject({
    code: 'invalid_grant',
  });
});

it('records edition changes in owner history and limits edits to the current revision', async () => {
  const command = {
    action: 'event.update',
    id: ids[4],
    expectedRevision: 1,
    values: { raceEdition: null },
  };
  expect(agentCommandSchema.safeParse(command).success).toBe(false);
  const saved = await mutate({ ...key(), commands: [command] });
  await expect(mutate({ ...key(), commands: [command] })).rejects.toThrow();
  const view = () => readSnapshot((tx) => readRaceHistory(tx, { year: 2024, raceIds: [ids[4]!] }));
  expect((await view()).rows[0]!.edition).toBeNull();
  await undoChange({ ...key(), id: saved.id });
  expect((await view()).rows[0]!.edition?.series).toBe('Series');
});

const resultGrant = (
  raceId: string,
  lessons = false,
  categories: HistoryScope['categories'] = [],
  track = false,
) =>
  createGrant({
    version: 2,
    label: 'Result drafts',
    ...(track && { raceProposalStatus: true }),
    planning: null,
    history: {
      from: start,
      to: end,
      weekStartsOn: 1,
      includeNotes: false,
      categories,
      raceHistory: {
        from: start,
        to: end,
        raceIds: [raceId],
        read: true,
        raceResults: { read: true, structured: true, propose: true },
        ...(lessons && { raceLessons: { propose: true } }),
      },
    },
  });
async function resultDraft(token: string, raceId: string) {
  const page = await raceHistoryForToken(token, { raceIds: [raceId] });
  expect(page.proposals?.results).toBe(true);
  return {
    ...key(),
    contextDigest: page.rows[0]!.result!.contextDigest,
    summary: 'Draft the reported finish and overall placing.',
    commands: [
      {
        action: 'raceResult.patch',
        raceId,
        source: 'owner',
        values: {
          outcome: 'finished',
          officialSeconds: 6128,
          overallRank: 54,
          overallFieldSize: 310,
        },
      },
    ],
  };
}
it('does not turn a restricted result or recording into a missing-data prompt', async () => {
  const hidden = await grant([ids[0]!], false, []);
  const raceId = ids[0]!;
  const read = () => raceOverviewForToken(hidden.token, { raceId });
  const overview = await read();
  expect(overview.actions).toEqual([]);
  expect(overview.result).toBeUndefined();
  expect(overview.recording).toBeUndefined();
  expect(JSON.stringify(overview)).not.toMatch(
    /Personal|finished|watch|official|Record result|Find activity/,
  );
  await expect(raceOverviewForToken(hidden.token, { raceId: ids[1] })).rejects.toMatchObject({
    status: 403,
  });
  await revokeGrant({ id: hidden.grant.id });
  await expect(read()).rejects.toMatchObject({ status: 401 });
  const visible = await grant('all');
  expect(await raceOverviewForToken(visible.token, { raceId })).toMatchObject({
    state: 'reviewed',
    recording: { distanceMeters: 10000, ascentMeters: 0 },
    result: { status: 'finished', timeSource: 'watch' },
  });
  const dns = await raceOverviewForToken(visible.token, { raceId: ids[3] });
  expect(dns.result).toEqual({ status: 'dns' });
  expect(dns.recording).toBeUndefined();
  expect(dns.actions.map((a) => a.label)).toEqual(['Open review']);
  const dnf = await raceOverviewForToken(visible.token, { raceId: ids[2] });
  expect(dnf).toMatchObject({ result: { status: 'dnf' }, recording: { distanceMeters: 5000 } });
});

it('offers a new match when only a stored watch snapshot survives', async () => {
  const { token } = await grant('all');
  const view = await raceOverviewForToken(token, { raceId: ids[2] });
  expect(view.recording?.source).not.toBe('watch');
  await connection()`update activity_records.records set deleted=true where kind='activity'`;
  const saved = await raceOverviewForToken(token, { raceId: ids[2] });
  expect(saved.recording).toMatchObject({ source: 'watch', distanceMeters: 5000 });
  const retained = await raceHistoryForToken(token, { raceIds: [ids[2]], missing: 'activity' });
  expect(retained.totals.recorded?.distanceMeters).toEqual({ count: 1, value: 5000 });
  expect(retained.totals.coverage?.activities).toEqual({ count: 0, eligible: 1 });
  expect(retained.rows[0]?.provider).toBe('watch');
  expect(saved.actions.map((a) => a.label)).toEqual(['Open review', 'Find activity']);
});

it('filters pending proposals by the exact race and leaves a rejected overview unchanged', async () => {
  const raceId = ids[4]!;
  const { token } = await resultGrant(raceId, true);
  const read = () => raceOverviewForToken(token, { raceId });
  const before = await read();
  expect(before).toMatchObject({ state: 'past', proposals: ['raceResult', 'raceLessons'] });
  const { id } = await submitProposal(token, await resultDraft(token, raceId));
  const pending = async (id: string) =>
    (await inboxPage({ raceId: id, section: 'pending' })).items.map((item) => item.id);
  expect(await pending(raceId)).toEqual([id]);
  const coverage = async () => (await raceHistoryForToken(token, {})).totals.coverage?.results;
  expect(await coverage()).toEqual({ count: 0, eligible: 1 });
  expect(await pendingRaces({ raceIds: ids })).toEqual([
    { raceId, proposalId: id, kind: 'raceResult' },
  ]);
  expect(await pendingRaces({ raceIds: [ids[0]] })).toEqual([]);
  expect(JSON.stringify(await raceHistoryForToken(token, {}))).not.toContain(id);
  expect(await pending(ids[0]!)).toEqual([]);
  expect(await read()).toEqual(before);
  await rejectProposal({ id });
  expect(await pendingRaces({ raceIds: ids })).toEqual([]);
  expect(await coverage()).toEqual({ count: 0, eligible: 1 });
  expect(await pending(raceId)).toEqual([]);
  expect(await read()).toEqual(before);
});

const fullCoachingGrant = () =>
  createGrant({
    label: 'New Full coaching',
    ...assistantAccess({
      profile: 'Full coaching',
      // Preserve this fixed historical approval and its evidence.
      rights: { ...recommendedPermissions('Full coaching'), workoutDates: false },
      today: end,
      history: { from: null, to: end },
      planning: { from: end, to: null },
      categories: ['activities', 'health', 'training', 'context'],
      weekStartsOn: 1,
    }),
  });

it('offers the newest result first, then the older result, then the recording proposal', async () => {
  const { raceId, date } = await linkManualRace();
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.create',
        values: { eventId: raceId, raceDate: date, planned: null, outcome: 'finished' },
      },
    ],
  });
  const { token } = await fullCoachingGrant();
  const other = await resultGrant(raceId, false, [], true);
  const first = await submitProposal(other.token, await resultDraft(other.token, raceId));
  const correction = await resultDraft(token, raceId);
  correction.commands[0]!.values.officialSeconds++;
  const second = await submitProposal(token, correction);
  const { races, contextDigest } = await raceMatchesForToken(token);
  const race = races.find((r) => r.raceId === raceId)!;
  const recording = await submitProposal(token, {
    ...key(),
    contextDigest,
    summary: 'Remove the incorrect recording.',
    commands: [
      {
        action: 'raceLink.set',
        operation: 'unlink',
        route: 'none',
        raceId,
        matchDigest: race.matchDigest,
        expectedRaceRevision: race.expectedRaceRevision,
        expectedLinkRevision: race.expectedLinkRevision,
        activityId: null,
        expectedActivityRevision: null,
      },
    ],
  });
  // Both edits target an existing row. New records have only the after side.
  for (const [id, entity] of [
    [second.id, 'raceReview'],
    [recording.id, 'raceLink'],
  ] as const) {
    const [row] = await connection()`select changes from host.proposals where id=${id}`;
    expect(row?.changes).toMatchObject([
      { entity, before: { eventId: raceId }, after: { eventId: raceId } },
    ]);
  }
  const ordered = [
    { raceId, proposalId: second.id, kind: 'raceResult' },
    { raceId, proposalId: first.id, kind: 'raceResult' },
    { raceId, proposalId: recording.id, kind: 'raceLink' },
  ];
  const pending = async (agent: string) =>
    (await raceProposalsForToken(agent, { raceId, status: 'pending' })).items.map(
      (item) => item.proposalId,
    );
  expect(await pending(token)).toEqual([recording.id, second.id]);
  expect(await pending(other.token)).toEqual([first.id]);
  for (const [i, { proposalId: id }] of ordered.entries()) {
    expect(await pendingRaces({ raceIds: ids })).toEqual(ordered.slice(i));
    await rejectProposal({ id });
    expect(await pending(token)).not.toContain(id);
    expect(await pending(other.token)).not.toContain(id);
  }
  expect(await pendingRaces({ raceIds: ids })).toEqual([]);
});

it('lets a new Full coaching grant draft results and lessons without extending a prior read grant', async () => {
  const legacy = await grant('all');
  const { token } = await fullCoachingGrant();
  const raceId = ids[4]!;
  const input = await resultDraft(token, raceId);
  Object.assign(input.commands[0]!, {
    suggestedLessons: [{ kind: 'change', text: 'Start more slowly.' }],
  });
  expect((await raceHistoryForToken(legacy.token, {})).proposals?.results).toBe(false);
  await expect(submitProposal(legacy.token, input)).rejects.toMatchObject({ code: 'forbidden' });
  const { id, digest } = await submitProposal(token, input);
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  await expect(
    applyProposal({ id, digest, reviewedContextDigest: review.currentContextDigest, ...key() }),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  expect((await services.loadWorkspace()).raceReviews.some((r) => r.eventId === raceId)).toBe(
    false,
  );
});
it('binds one result to a scoped read and requires acknowledgement before creating a frozen review', async () => {
  const raceId = ids[4]!;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'racePlan.create',
        values: { eventId: raceId, courseId: null, startTime: '07:00' },
      },
    ],
  });
  const { token } = await resultGrant(raceId, true);
  const input = await resultDraft(token, raceId);
  Object.assign(input.commands[0]!, {
    suggestedLessons: [{ kind: 'repeat', text: 'Keep an even effort.' }],
  });
  expect(await preflightProposal(token, input)).toMatchObject({ status: 'checked' });
  const submitted = await submitProposal(token, input);
  expect(await submitProposal(token, input)).toEqual(submitted);
  const { id, digest } = submitted;
  const reviewed = await reviewProposal({ id, digest });
  expect(reviewed.conflicts).toEqual([]);
  const request = { id, digest, reviewedContextDigest: reviewed.currentContextDigest };
  await expect(applyProposal({ ...request, ...key() })).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  await expect(
    applyProposal({ id, digest, ...key(), confirmedRaceResult: true }),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  const current = async () =>
    (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId);
  expect(await current()).toBeUndefined();
  const proposed = (await proposalDetails({ id })).changes[0]!.after;
  const coverage = async () => (await raceHistoryForToken(token, {})).totals.coverage?.results;
  expect(await coverage()).toEqual({ count: 0, eligible: 1 });
  const apply = { ...request, ...key(), confirmedRaceResult: true };
  const applied = await applyProposal(apply);
  expect(await applyProposal(apply)).toEqual(applied);
  expect(await coverage()).toEqual({ count: 1, eligible: 1 });
  expect(await pendingRaces({ raceIds: [raceId] })).toEqual([]);
  expect(await current()).toMatchObject({
    officialSeconds: 6128,
    overallRank: 54,
    planned: { planRevision: 1 },
    lessons: [{ kind: 'repeat' }],
  });
  expect(await current()).toEqual(proposed);
  const row = (await raceHistoryForToken(token, {})).rows[0]!;
  expect(row).toMatchObject({
    timeSeconds: 6128,
    timeSource: 'official',
    result: { snapshot: 'afterStart', forecastSeconds: null },
  });
  expect(JSON.stringify(row)).not.toContain('even effort');
  await undoChange({ id: applied.id, ...key() });
  expect(await coverage()).toEqual({ count: 0, eligible: 1 });
  expect(await current()).toBeUndefined();
});
it('keeps hidden fields, a separate watch discrepancy and legacy read rights through review and undo', async () => {
  const raceId = ids[0]!;
  const old = (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId)!;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.update',
        id: old.id,
        expectedRevision: old.revision,
        values: {
          explanation: 'Private reason',
          satisfaction: 0,
          perceivedEffort: 7,
          lessons: [{ id: randomUUID(), kind: 'change', text: 'Private lesson' }],
        },
      },
    ],
  });
  const { token } = await resultGrant(raceId);
  const draft = await resultDraft(token, raceId);
  const c = draft.commands[0]!;
  await expect(
    submitProposal(token, {
      ...draft,
      ...key(),
      commands: [{ ...c, suggestedLessons: [{ kind: 'repeat', text: 'Try' }] }],
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submitProposal(token, { ...draft, ...key(), commands: [{ ...c, raceId: ids[1] }] }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submitProposal(token, {
      ...draft,
      ...key(),
      commands: [{ ...c, values: { satisfaction: 6 } }],
    }),
  ).rejects.toThrow();
  const { id, digest } = await submitProposal(token, draft);
  const review = await reviewProposal({ id, digest });
  const applied = await applyProposal({
    ...key(),
    id,
    digest,
    confirmedRaceResult: true,
    reviewedContextDigest: review.currentContextDigest,
  });
  const view = await raceHistoryForToken(token, { hideActivities: false });
  expect(view.rows[0]!.result).toMatchObject({ overallRank: 54, officialSeconds: 6128 });
  expect(view.rows[0]!.result?.watch).toBeUndefined();
  expect(JSON.stringify(view)).not.toMatch(
    /Private|satisfaction|perceivedEffort|explanation|averageHeartRate/,
  );
  const legacy = await grant([raceId]);
  expect((await raceHistoryForToken(legacy.token, {})).rows[0]!.result).toBeUndefined();
  await expect(submitProposal(legacy.token, { ...draft, ...key() })).rejects.toMatchObject({
    code: 'forbidden',
  });
  const watch = await resultGrant(raceId, false, ['activities']);
  expect((await raceHistoryForToken(watch.token, {})).rows[0]!.result?.watch).toMatchObject({
    durationSeconds: 3600,
    differenceSeconds: -2528,
  });
  const read = async () =>
    (await services.loadWorkspace()).raceReviews.find((r) => r.id === old.id);
  expect(await read()).toMatchObject({
    explanation: 'Private reason',
    satisfaction: 0,
    lessons: [{ text: 'Private lesson' }],
  });
  await undoChange({ ...key(), id: applied.id });
  expect(await read()).toMatchObject({
    explanation: 'Private reason',
    satisfaction: 0,
    lessons: [{ text: 'Private lesson' }],
  });
  expect((await read())?.officialSeconds).toBeUndefined();
});
it('invalidates an acknowledged result if the permitted watch recording is revised', async () => {
  const raceId = ids[0]!;
  const { token } = await resultGrant(raceId, false, ['activities']);
  const { id, digest } = await submitProposal(token, await resultDraft(token, raceId));
  const reviewed = await reviewProposal({ id, digest });
  expect(reviewed.resultWatchSeconds).toBe(3600);
  const recordingId = (await raceHistoryForToken(token, {})).rows[0]!.activityId!;
  await transaction(async (tx) => {
    const [watch] = await recordsRepository.select('activity', { ids: [recordingId] }, tx);
    await recordsRepository.save(
      'activity',
      { ...watch!, revision: watch!.revision + 1, durationSeconds: 6252 },
      tx,
    );
  });
  expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
  await expect(
    applyProposal({
      ...key(),
      id,
      digest,
      confirmedRaceResult: true,
      reviewedContextDigest: reviewed.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  expect((await raceHistoryForToken(token, {})).rows[0]!.result).toMatchObject({
    officialSeconds: null,
    watch: { durationSeconds: 6252 },
  });
});

async function linkManualRace(distanceMeters?: number) {
  const raceId = ids[4]!;
  const workoutId = randomUUID();
  const date = '2024-02-05';
  const complete = (expectedRevision: number, durationSeconds: number) => ({
    action: 'workout.complete',
    id: workoutId,
    expectedRevision,
    values: { performedDate: date, status: 'completed', durationSeconds, distanceMeters },
  });
  await mutate({
    ...key(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          sport: 'running',
          title: 'Manual race',
          schedule: { kind: 'independent', date },
        },
      },
      complete(1, 3600),
    ],
  });
  const [match] = await ownerMatches({ raceIds: [raceId] });
  const manual = match!.candidates.find((c) => c.id === workoutId)!;
  await saveMatches({
    ...key(),
    commands: [
      {
        action: 'raceLink.set',
        operation: 'link',
        route: 'none',
        raceId,
        matchDigest: match!.matchDigest,
        expectedRaceRevision: match!.expectedRaceRevision,
        expectedLinkRevision: match!.expectedLinkRevision,
        activityId: workoutId,
        expectedActivityRevision: manual.revision,
      },
    ],
  });
  return { raceId, workoutId, date, manual, complete };
}

it('references only a shared linked workout, withholds its note and invalidates the race draft after correction', async () => {
  const { raceId, workoutId, date, complete } = await linkManualRace(10000);
  const report = async (revision: number, limiters: string[]) => {
    const command = complete(revision, 3600);
    await mutate({
      ...key(),
      commands: [
        {
          ...command,
          values: { ...command.values, feedback: { limiters, limiterNote: 'Private lap' } },
        },
      ],
    });
  };
  await report(1, ['legs', 'heat']);
  const access = async (includeFollowUp: boolean) =>
    createGrant({
      version: 2,
      label: 'Linked race',
      planning: null,
      history: {
        from: start,
        to: end,
        weekStartsOn: 1,
        includeNotes: true,
        includeFollowUp,
        categories: ['training', 'activities'],
        raceHistory: {
          from: start,
          to: end,
          raceIds: [raceId],
          read: true,
          raceFeedback: { read: true, propose: true },
        },
      },
    });
  const limited = await access(false);
  const hidden = await raceHistoryForToken(limited.token, {});
  const filtered = await raceHistoryForToken(limited.token, { hideActivities: true });
  expect(hidden.rows[0]!.feedback?.contextDigest).toHaveLength(64);
  expect(filtered.rows[0]!.feedback?.contextDigest).toBe(hidden.rows[0]!.feedback?.contextDigest);
  expect(hidden.rows[0]!.feedback?.linkedWorkout).toBeUndefined();
  expect(hidden.totals.limitations?.missing).toBe(1);
  const { token } = await access(true);
  const shared = await raceHistoryForToken(token, {});
  expect(shared.rows[0]!.feedback).toMatchObject({
    limiters: null,
    linkedWorkout: {
      id: workoutId,
      date,
      source: 'workout',
      revision: 2,
      limiters: ['legs', 'heat'],
    },
  });
  expect(shared.totals.limitations?.factors).toEqual({ legs: 1, heat: 1 });
  expect(JSON.stringify(shared)).not.toContain('Private lap');
  for (const reduced of [{ hideManual: true }, { hideActivities: true }]) {
    const page = await raceHistoryForToken(token, reduced);
    expect(page.rows[0]!.feedback?.linkedWorkout).toBeUndefined();
    expect(page.rows[0]!.feedback).not.toHaveProperty('contextDigest');
    expect(page.proposals?.feedback).toBeUndefined();
    expect(page.totals.limitations?.missing).toBe(1);
  }
  expect(shared.proposals?.feedback).toBe(true);
  expect(shared.rows[0]!.feedback?.contextDigest).toHaveLength(64);
  const { id, digest } = await submitProposal(
    token,
    await feedbackDraft(token, raceId, { satisfaction: 7 }),
  );
  await report(2, ['heat']);
  expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
});

it('keeps a reported DNF distance separate from a manual recording without distance', async () => {
  const { raceId, date } = await linkManualRace();
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.create',
        values: {
          eventId: raceId,
          raceDate: date,
          planned: null,
          outcome: 'didNotFinish',
          partialDistanceMeters: 4500,
        },
      },
    ],
  });
  const { token } = await resultGrant(raceId, false, ['activities', 'training']);
  const overview = await raceOverviewForToken(token, { raceId });
  expect(overview.result).toMatchObject({ status: 'dnf', partialDistanceMeters: 4500 });
  expect(overview.recording).toMatchObject({
    source: 'manual',
    durationSeconds: 3600,
    distanceMeters: null,
    paceSecondsPerKm: null,
  });
  const history = await raceHistoryForToken(token, {});
  expect(history.rows[0]).toMatchObject({ distanceMeters: 4500, recordedDistanceMeters: null });
  expect(history.totals.distanceMeters.value).toBe(4500);
  expect(history.totals.recorded).toMatchObject({
    recordings: 0,
    distanceMeters: { count: 0, value: null },
  });
  expect(history.totals.manual).toMatchObject({
    recordings: 1,
    durationSeconds: { value: 3600 },
    distanceMeters: { value: null },
  });
  expect(history.totals.reportedPartialMeters).toEqual({ count: 1, value: 4500 });
  const restricted = await resultGrant(raceId, false, ['activities']);
  const hidden = await raceHistoryForToken(restricted.token, {});
  expect(hidden.totals.manual).toBeUndefined();
  expect(hidden.totals.coverage?.activities).toEqual({ count: 0, eligible: 0 });
  expect(hidden.missingPaths).toEqual({});
  expect(hidden.rows[0]).not.toHaveProperty('recordedDistanceMeters');
  expect((await raceOverviewForToken(restricted.token, { raceId })).recording).toBeUndefined();
});

it('invalidates results only for grants that can see the revised manual completion', async () => {
  const { raceId, workoutId, manual, complete } = await linkManualRace(10000);
  const { token } = await resultGrant(raceId, false, ['activities', 'training'], true);
  const restricted = await resultGrant(raceId, false, ['activities']);
  const visible = async (credential: string) =>
    (await raceHistoryForToken(credential, {})).rows[0]!;
  const hidden = await visible(restricted.token);
  expect(hidden).toMatchObject({ activityId: null, timeSeconds: null });
  expect(await visible(token)).toMatchObject({ provider: 'manual', timeSeconds: 3600 });
  expect((await raceOverviewForToken(token, { raceId })).recording?.distanceMeters).toBe(10000);
  const input = await resultDraft(token, raceId);
  const { id, digest } = await submitProposal(token, input);
  const reviewed = await reviewProposal({ id, digest });
  expect(reviewed.applicability).toBe('ready');
  await mutate({ ...key(), commands: [complete(manual.revision, 3900)] });
  expect(await visible(token)).toMatchObject({ activityId: workoutId, timeSeconds: 3900 });
  expect(await visible(restricted.token)).toEqual(hidden);
  await expect(submitProposal(token, { ...input, ...key() })).rejects.toMatchObject({
    code: 'stale_context',
  });
  expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
  await expect(
    applyProposal({
      ...key(),
      id,
      digest,
      confirmedRaceResult: true,
      reviewedContextDigest: reviewed.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  expect((await visible(token)).reviewed).toBe(false);
  expect((await raceProposalsForToken(token, { raceId })).items).toMatchObject([
    { status: 'pending', evidence: 'stale', nextStep: 'refresh' },
  ]);
  const fresh = await resultDraft(token, raceId);
  await expect(preflightProposal(token, fresh)).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  expect(await preflightProposal(token, { ...fresh, replaces: [id] })).toMatchObject({
    status: 'checked',
  });
});

it('rolls back a result when its grant expires during application', async () => {
  const raceId = ids[4]!;
  const { token, grant: access } = await resultGrant(raceId);
  const { id, digest } = await submitProposal(token, await resultDraft(token, raceId));
  const reviewed = await reviewProposal({ id, digest });
  // Expire the locked grant after evaluation begins, without racing a wall-clock delay.
  const load = services.loadProfile;
  const hook = vi.spyOn(services, 'loadProfile').mockImplementationOnce(async (tx) => {
    if (!tx) throw new Error('Expected the application transaction');
    await tx`update host.grants set expires_at=clock_timestamp()-interval '1 second' where id=${access.id}`;
    return load(tx);
  });
  try {
    await expect(
      applyProposal({
        ...key(),
        id,
        digest,
        confirmedRaceResult: true,
        reviewedContextDigest: reviewed.currentContextDigest,
      }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  } finally {
    hook.mockRestore();
  }
  expect((await services.loadWorkspace()).raceReviews.some((r) => r.eventId === raceId)).toBe(
    false,
  );
  expect((await reviewProposal({ id, digest })).applicability).toBe('ready');
});

it('blocks rejected, stale, expired and revoked result proposals', async () => {
  const raceId = ids[0]!;
  const { token, grant: access } = await resultGrant(raceId);
  const draft = await resultDraft(token, raceId);
  const rejected = await submitProposal(token, draft);
  await rejectProposal({ id: rejected.id });
  const pending = await submitProposal(token, { ...draft, ...key(), retryRejected: rejected.id });
  const { id, digest } = pending;
  const reviewed = await reviewProposal({ id, digest });
  const saved = (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId)!;
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.update',
        id: saved.id,
        expectedRevision: saved.revision,
        values: { officialSeconds: 93787 },
      },
    ],
  });
  expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
  await expect(
    applyProposal({
      ...key(),
      id,
      digest,
      confirmedRaceResult: true,
      reviewedContextDigest: reviewed.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  expect((await raceHistoryForToken(token, {})).rows[0]!.timeSeconds).toBe(93787);
  const replacement = await submitProposal(token, {
    ...(await resultDraft(token, raceId)),
    replaces: [id],
    retryRejected: rejected.id,
  });
  const ref = { id: replacement.id, digest: replacement.digest };
  await connection()`update host.grants set expires_at=now()-interval '1 minute' where id=${access.id}`;
  expect((await reviewProposal(ref)).applicability).toBe('expired');
  await revokeGrant({ id: access.id });
  expect((await reviewProposal(ref)).applicability).toBe('revoked');
});

const selection = {
  kind: 'organizer',
  provider: 'Ridge Timing',
  url: 'https://timing.example.test/2018/145',
  eventName: 'Ridge 2018',
  date: '2024-02-01',
  variant: 'Loop',
  editionRef: 'R18',
  runnerRef: '145',
} as const;
const publication = { ...selection, checkedOn: '2024-02-03' };
const facts = {
  resultsUrl: selection.url,
  officialSeconds: 5990,
  overallRank: 48,
  overallFieldSize: 600,
  genderLabel: 'Men',
  genderRank: 39,
  genderFieldSize: 410,
  categoryLabel: 'M40',
  categoryRank: 7,
  categoryFieldSize: 92,
  starters: 630,
  finishers: 600,
  winnerGapSeconds: 0,
  distanceClass: '20K',
  publishedDistanceMeters: 10400,
  publishedAscentMeters: 40,
};
const selectSource = (expectedRevision = 1, runnerRef = '145') =>
  mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: ids[0],
        expectedRevision,
        values: { resultDesignation: { ...selection, runnerRef } },
      },
    ],
  });
const publishedGrant = (watch = true, propose = true) =>
  createGrant({
    version: 2,
    label: 'Published sources',
    planning: null,
    history: {
      from: start,
      to: end,
      weekStartsOn: 1,
      includeNotes: false,
      categories: watch ? ['activities'] : [],
      raceHistory: {
        from: start,
        to: end,
        raceIds: [ids[0]],
        read: true,
        raceResults: {
          read: true,
          structured: true,
          published: true,
          ...(propose && { propose: true }),
        },
      },
    },
  });
async function publishedDraft(
  token: string,
  fields: Record<string, unknown> = facts,
  options: Record<string, unknown> = {},
) {
  const read = await raceHistoryForToken(token, {});
  return {
    ...key(),
    contextDigest: read.rows[0]!.result!.contextDigest ?? 'x'.repeat(64),
    summary: 'Review published facts',
    commands: [
      {
        action: 'raceResult.patch',
        source: publication,
        raceId: ids[0],
        values: fields,
        ...options,
      },
    ],
  };
}
async function requestAgent(token: string, operation: string, body: unknown) {
  return POST(
    new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ operation }) },
  );
}
async function approveResult({ id, digest }: { id: string; digest: string }) {
  const checked = await reviewProposal({ id, digest });
  expect(checked.conflicts).toEqual([]);
  return applyProposal({
    ...key(),
    id,
    digest,
    confirmedRaceResult: true,
    reviewedContextDigest: checked.currentContextDigest,
  });
}
it('round trips three fields and published evidence, protects a correction, and undoes only the changed facts', async () => {
  await selectSource();
  const old = async () =>
    (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === ids[0])!;
  const before = await old();
  await transaction(async (tx) => {
    const [row] = await recordsRepository.select('activity', { ids: [before.activity!.id] }, tx);
    await recordsRepository.save(
      'activity',
      { ...row!, durationSeconds: 6000, revision: row!.revision + 1 },
      tx,
    );
  });
  const { token } = await publishedGrant();
  const input = await publishedDraft(token);
  const api = await requestAgent(token, 'propose-check', input);
  expect(api.status).toBe(200);
  expect(await api.json()).toMatchObject({
    raceResult: {
      watchDifferenceSeconds: 10,
      source: publication,
      fields: expect.arrayContaining([{ key: 'genderRank', before: null, after: 39 }]),
    },
  });
  const response = await requestAgent(token, 'propose', input);
  expect(response.ok).toBe(true);
  const pending = await response.json();
  expect(pending.ownerPath).toBe('/agent?proposal=' + pending.id);
  expect(await submitProposal(token, input)).toEqual(pending);
  expect(await old()).toEqual(before);
  await approveResult(pending);
  const saved = await old();
  expect(saved).toMatchObject({
    ...facts,
    planned: before.planned,
    activity: before.activity,
    lessons: before.lessons,
    explanation: before.explanation,
  });
  const read = async () => (await raceHistoryForToken(token, {})).rows[0]!;
  expect(await read()).toMatchObject({
    distanceMeters: 10000,
    paceSecondsPerKm: 600,
    result: {
      ...facts,
      watch: { durationSeconds: 6000, differenceSeconds: 10 },
      raceScore: null,
      dnfs: null,
      designation: selection,
      evidence: expect.arrayContaining([
        expect.objectContaining({ values: facts, source: publication }),
      ]),
    },
  });
  const overview = await raceOverviewForToken(token, { raceId: ids[0] });
  expect(overview.result?.published).toMatchObject(facts);
  expect(overview.result?.published).not.toHaveProperty('contextDigest');
  const restricted = await resultGrant(ids[0]!);
  const limited = await raceHistoryForToken(restricted.token, {});
  expect(limited.rows[0]?.result).toMatchObject({ officialSeconds: 5990, categoryRank: 7 });
  expect(JSON.stringify(limited)).not.toMatch(
    /gender|publishedDistanceMeters|Ridge Timing|runnerRef|categoryLabel/,
  );
  expect(limited.ownerPath).toContain('hidePublished=true');
  expect(limited.rows[0]?.result).toMatchObject({ resultsUrl: null, resultsUrlWithheld: true });
  expect(JSON.stringify(limited)).not.toContain(selection.url);
  const owner = await readSnapshot((tx) =>
    readRaceHistory(
      tx,
      raceHistoryFromSearch(new URL(limited.ownerPath, 'http://localhost').search),
    ),
  );
  expect(owner.rows[0]?.result).not.toHaveProperty('evidence');
  const denied = await publishedDraft(restricted.token, { genderRank: 14 }, { source: 'owner' });
  expect((await requestAgent(restricted.token, 'propose-check', denied)).status).toBe(403);
  const conflict = await publishedDraft(token, { officialSeconds: 6002, categoryLabel: null });
  await expect(submitProposal(token, conflict)).rejects.toMatchObject({ code: 'result_conflict' });
  const correction = await publishedDraft(
    token,
    { officialSeconds: 6002, categoryLabel: null },
    { replaceFields: ['officialSeconds', 'categoryLabel'] },
  );
  const applied = await approveResult(await submitProposal(token, correction));
  expect(await old()).toMatchObject({ ...facts, officialSeconds: 6002, categoryLabel: null });
  expect((await old()).resultEvidence).toHaveLength(saved.resultEvidence!.length + 1);
  const active = (await read()).result!.evidence;
  expect(JSON.stringify(active)).not.toMatch(/M40|5990/);
  await undoChange({ ...key(), id: applied.id });
  expect(await old()).toMatchObject({ ...facts, resultEvidence: saved.resultEvidence });
});

it('does not disclose old signed URLs in history, planning or a result preflight for an authorized clearing request', async () => {
  const raceId = ids[0]!;
  const earlier = (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId)!;
  await transaction(async (tx) =>
    trainingRepository.save(
      'raceReview',
      {
        ...earlier,
        categoryRank: 7,
        resultsUrl: 'https://example.test/finish?token=donotdisclose',
      },
      tx,
    ),
  );
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.update',
        id: earlier.id,
        expectedRevision: earlier.revision,
        values: { satisfaction: 5 },
      },
    ],
  });
  expect(
    (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId)!.resultsUrl,
  ).toContain('donotdisclose');
  const { token } = await publishedGrant(false);
  const history = await raceHistoryForToken(token, {});
  expect(history.rows[0]?.result).toMatchObject({
    resultsUrl: null,
    categoryRank: 7,
    categoryLabel: null,
  });
  const clear = await publishedDraft(
    token,
    { resultsUrl: null, genderRank: 1 },
    { source: 'owner' },
  );
  const check = await preflightProposal(token, clear);
  expect(
    JSON.stringify([history, check, await raceOverviewForToken(token, { raceId })]),
  ).not.toContain('donotdisclose');
  expect(check.raceResult).toMatchObject({
    fields: expect.arrayContaining([
      { key: 'resultsUrl', before: null, after: null, beforeWithheld: true },
    ]),
  });
  expect(check.raceResult).not.toHaveProperty('watchDifferenceSeconds');
  const pending = await submitProposal(token, clear);
  const detail = await proposalDetails({ id: pending.id });
  expect(detail.withheldResultLinks).toEqual({ before: true });
  expect(JSON.stringify(detail)).not.toContain('donotdisclose');
  expect((await reviewProposal({ id: pending.id, digest: pending.digest })).applicability).toBe(
    'ready',
  );
});

it('blocks pre-upgrade signed results links without returning the URL or changing stored evidence', async () => {
  const { token } = await publishedGrant(false);
  const submitted = await submitProposal(
    token,
    await publishedDraft(token, { resultsUrl: selection.url }, { source: 'owner' }),
  );
  const id = submitted.id;
  const sql = connection();
  const [stored] =
    await sql`select commands, changes, context, summary from host.proposals where id=${id}`;
  // Simulate the pre-evidence schema, including the original immutable digest.
  const link = 'https://timing.example.test/race?token=donotdisclose';
  const { commands, changes, context, summary } = stored!;
  commands[0].values.resultsUrl = link;
  changes[0].after.resultsUrl = link;
  delete changes[0].after.resultEvidence;
  const checksum = digest(canonical({ summary, commands, changes, contextDigest: context.digest }));
  await sql`update host.proposals set digest=${checksum},commands=${sql.json(commands)},changes=${sql.json(changes)} where id=${id}`;
  const ref = { id, digest: checksum };
  const review = await reviewProposal(ref);
  expect(review).toMatchObject({
    applicability: 'conflict',
    conflicts: [{ code: 'unsafe_result_link', status: 409 }],
  });
  const detail = await proposalDetails({ id });
  expect(detail.withheldResultLinks).toEqual({ after: true });
  const status = await inboxPage({ section: 'pending' });
  const incoming = await publishedDraft(token, { resultsUrl: link }, { source: 'owner' });
  const api = await requestAgent(token, 'propose-check', incoming);
  expect(api.status).toBe(400);
  const error = await applyProposal({ ...key(), ...ref, confirmedRaceResult: true }).catch(
    (e: unknown) => e,
  );
  expect(error).toMatchObject({ code: 'unsafe_result_link' });
  expect(
    JSON.stringify([
      review,
      detail,
      status,
      await api.text(),
      String(error),
      await raceHistoryForToken(token, {}),
    ]),
  ).not.toContain('donotdisclose');
  const [unchanged] =
    await sql`select commands,changes,digest,status from host.proposals where id=${id}`;
  expect(unchanged).toEqual({ commands, changes, digest: checksum, status: 'pending' });
});

it('rejects mismatched identities and a changed source after preflight or owner review', async () => {
  const { token } = await publishedGrant(false);
  await expect(submitProposal(token, await publishedDraft(token))).rejects.toThrow(
    /select a results source/,
  );
  await selectSource();
  await expect(
    mutate({
      ...key(),
      commands: [
        { action: 'event.update', id: ids[0], expectedRevision: 2, values: { title: 'Different' } },
      ],
    }),
  ).rejects.toThrow(/selected results source/);
  for (const key of ['runnerRef', 'eventName', 'variant', 'editionRef', 'provider', 'url']) {
    const wrong = await publishedDraft(token, facts, {
      source: { ...publication, [key]: key === 'url' ? 'https://example.test/other' : 'Different' },
    });
    await expect(submitProposal(token, wrong)).rejects.toThrow(
      /competitor|course|source|race name/i,
    );
  }
  const input = await publishedDraft(token);
  const check = await preflightProposal(token, input);
  expect(check.raceResult).not.toHaveProperty('watchDifferenceSeconds');
  const submitted = await submitProposal(token, input);
  const { id, digest } = submitted;
  const reviewed = await reviewProposal({ id, digest });
  await selectSource(2, '221');
  await expect(submitProposal(token, { ...input, ...key() })).rejects.toMatchObject({
    code: 'stale_context',
  });
  await expect(
    applyProposal({
      ...key(),
      id,
      digest,
      confirmedRaceResult: true,
      reviewedContextDigest: reviewed.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  const readOnly = await publishedGrant(false, false);
  const denied = await publishedDraft(readOnly.token);
  expect((await requestAgent(readOnly.token, 'propose', denied)).status).toBe(403);
  await revokeGrant({ id: readOnly.grant.id });
  expect((await requestAgent(readOnly.token, 'race-history', {})).status).toBe(401);
});
it('rebinds an equal placing to a second selected source only by explicit decision', async () => {
  await selectSource();
  const { token } = await publishedGrant();
  await approveResult(await submitProposal(token, await publishedDraft(token, { genderRank: 39 })));
  const other = {
    ...selection,
    kind: 'directory',
    provider: 'River book',
    url: 'https://example.test/river',
    runnerRef: '724',
  };
  await mutate({
    ...key(),
    commands: [
      {
        action: 'event.update',
        id: ids[0],
        expectedRevision: 2,
        values: { resultDesignation: other },
      },
    ],
  });
  const source = { ...other, checkedOn: '2024-02-05' };
  const draft = async (replaceFields?: string[]) =>
    publishedDraft(token, { genderRank: 39 }, { source, replaceFields });
  await expect(preflightProposal(token, await draft())).rejects.toMatchObject({
    code: 'result_conflict',
  });
  const exact = await draft(['genderRank']);
  expect((await preflightProposal(token, exact)).raceResult).toMatchObject({
    fields: [{ key: 'genderRank', before: 39, after: 39, previousSource: publication }],
    source,
  });
  const confirmed = await approveResult(await submitProposal(token, exact));
  const read = async () => (await raceHistoryForToken(token, {})).rows[0]!.result!;
  expect((await read()).evidence?.[0]?.source).toEqual(source);
  await undoChange({ ...key(), id: confirmed.id });
  expect((await read()).evidence?.[0]?.source).toEqual(publication);
});

it('indexes older pending reviews, serializes duplicate writers, revises explicitly and reports the owner decision and undo', async () => {
  const raceId = ids[4]!;
  const { token } = await resultGrant(raceId, false, [], true);
  const overview = () => raceOverviewForToken(token, { raceId });
  expect((await overview()).actions.map((a) => a.label)).toEqual(['Record result']);
  const draft = await resultDraft(token, raceId);
  const contenders = [draft, { ...draft, ...key() }];
  const responses = await Promise.all(
    contenders.map((input) => requestAgent(token, 'propose', input)),
  );
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const first = await responses.find((r) => r.ok)!.json();
  expect(await submitProposal(token, contenders[responses.findIndex((r) => r.ok)])).toEqual(first);
  const status = async (body: unknown = {}) => {
    const page = await requestAgent(token, 'race-proposals', body);
    expect(page.status).toBe(200);
    return page.json();
  };
  expect((await overview()).actions).toEqual([{ label: 'Review proposal', path: first.ownerPath }]);
  const pending = {
    kind: 'raceResult',
    status: 'pending',
    proposalId: first.id,
    evidence: 'current',
    nextStep: 'review',
    ownerPath: first.ownerPath,
  };
  expect((await overview()).proposalStatus).toMatchObject([pending]);
  const history = await raceHistoryForToken(token, {});
  expect(history.rows[0]?.proposalStatus).toMatchObject([pending]);
  expect(history.totals.coverage?.results).toEqual({ count: 0, eligible: 1 });
  expect(JSON.stringify(await status())).not.toMatch(/Draft the reported|overallRank|6128/);
  await connection()`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,decided_at)
   select gen_random_uuid(),grant_id,'rejected','Unrelated decision',commands,
     jsonb_set(changes,'{0,after,eventId}',to_jsonb(${ids[0]!}::text)),context,digest,now() from host.proposals,generate_series(1,60) where id=${first.id}`;
  expect(
    (await status({ raceId, kind: 'raceResult', status: 'pending', limit: 1 })).items,
  ).toMatchObject([{ proposalId: first.id }]);
  await expect(
    submitProposal(token, { ...draft, ...key(), replaces: [first.id] }),
  ).rejects.toMatchObject({ code: 'race_proposal_pending' });
  const changed = structuredClone(draft);
  changed.idempotencyKey = randomUUID();
  changed.commands[0]!.values.officialSeconds += 2;
  await expect(preflightProposal(token, changed)).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  await expect(submitProposal(token, changed)).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  const next = await submitProposal(token, { ...changed, replaces: [first.id] });
  const page = await status({ raceId, limit: 1 });
  expect(page.nextBefore).toBe(next.id);
  expect((await status({ raceId, before: page.nextBefore })).items).toMatchObject([
    { proposalId: first.id, status: 'pending' },
  ]);
  const applied = await approveResult(next);
  expect((await status({ raceId })).items).toMatchObject([
    { proposalId: next.id, status: 'applied', nextStep: 'readSaved' },
    { proposalId: first.id, status: 'superseded', nextStep: 'readReplacement' },
  ]);
  expect(await overview()).toMatchObject({
    result: { status: 'finished', timeSeconds: 6130 },
    proposalStatus: [],
  });
  expect((await raceHistoryForToken(token, {})).totals.coverage?.results?.count).toBe(1);
  await expect(approveResult(next)).rejects.toThrow();
  await undoChange({ ...key(), id: applied.id });
  expect((await status({ proposalId: next.id })).items).toMatchObject([
    { status: 'undone', nextStep: 'checkUndo' },
  ]);
});

it('hides other connections, disabled or revoked rights and expired drafts without losing their history', async () => {
  const raceId = ids[4]!;
  const { token, grant: access } = await resultGrant(raceId, false, [], true);
  const other = await resultGrant(raceId, true, [], true);
  const original = await submitProposal(token, await resultDraft(token, raceId));
  const query = { proposalId: original.id };
  const empty = { items: [], nextBefore: null };
  expect(await raceProposalsForToken(other.token, query)).toEqual(empty);
  expect(await raceProposalsForToken(other.token, { before: original.id })).toEqual(empty);
  expect(await raceProposalsForToken(token, { raceId: ids[1] })).toEqual(empty);
  expect(
    (await requestAgent((await resultGrant(raceId)).token, 'race-proposals', query)).status,
  ).toBe(403);
  const otherDraft = await resultDraft(other.token, raceId);
  const conflict = await requestAgent(other.token, 'propose-check', otherDraft);
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).not.toContain(original.id);
  await connection()`update host.grants set scope=scope#-'{history,raceHistory,raceResults}' where id=${access.id}`;
  expect(await raceProposalsForToken(token, query)).toEqual(empty);
  await revokeGrant({ id: access.id });
  expect((await requestAgent(token, 'race-proposals', query)).status).toBe(401);
  expect(await pendingRaces({ raceIds: [raceId] })).toEqual([]);
  const pending = await submitProposal(other.token, otherDraft);
  await connection()`update host.proposals set created_at=now()-interval '8 days' where id=${pending.id}`;
  const expired = (await raceProposalsForToken(other.token, { status: 'expired' })).items[0];
  expect(expired).toMatchObject({ status: 'expired', proposalId: pending.id, nextStep: 'refresh' });
  expect(expired?.ownerPath).toBeUndefined();
  expect((await raceOverviewForToken(other.token, { raceId })).actions[0]?.label).toBe(
    'Record result',
  );
});

function feedbackGrant(raceId: string, propose = true, includeNotes = false) {
  return createGrant({
    version: 2,
    label: 'Reported answers',
    planning: null,
    ...(propose && { raceProposalStatus: true }),
    history: {
      from: start,
      to: end,
      weekStartsOn: 1,
      includeNotes,
      categories: [],
      raceHistory: {
        from: start,
        to: end,
        raceIds: [raceId],
        read: true,
        raceFeedback: { read: true, ...(propose && { propose: true }) },
      },
    },
  });
}
async function feedbackDraft(token: string, raceId: string, values: unknown) {
  const page = await raceHistoryForToken(token, { raceIds: [raceId] });
  return {
    ...key(),
    summary: 'Athlete reported these answers.',
    contextDigest: page.rows[0]!.feedback!.contextDigest,
    commands: [{ action: 'raceFeedback.patch', raceId, values }],
  };
}
it('reviews only reported fields on a no-watch race, keeps omitted answers and withholds feedback counts from results', async () => {
  const raceId = ids[4]!;
  const { token } = await feedbackGrant(raceId);
  const first = await feedbackDraft(token, raceId, { limiters: ['legs', 'heat'], satisfaction: 0 });
  for (const send of [preflightProposal, submitProposal]) {
    await expect(
      send(token, {
        ...first,
        comparisonEvidence: {
          version: 1,
          query: { raceIds: [raceId, ids[1]], baselineId: raceId, metric: 'official' },
          targetRaceId: raceId,
          digest: '0'.repeat(64),
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_comparison_target' });
    await expect(send(token, { ...first, athleteReported: true })).rejects.toMatchObject({
      code: 'invalid_strength_target',
    });
  }
  expect(await preflightProposal(token, first)).toMatchObject({
    raceFeedback: {
      raceId,
      date: '2024-02-05',
      revision: null,
      fields: [
        { key: 'limiters', before: null, after: ['legs', 'heat'] },
        { key: 'satisfaction', before: null, after: 0 },
      ],
    },
  });
  const pending = await submitProposal(token, first);
  const { id, digest } = pending;
  const reviewed = await reviewProposal({ id, digest });
  expect(reviewed.applicability).toBe('ready');
  expect((await raceProposalsForToken(token, { kind: 'raceFeedback' })).items).toHaveLength(1);
  const approval = { id, digest, reviewedContextDigest: reviewed.currentContextDigest };
  await expect(
    applyProposal({ ...approval, ...key(), confirmedRaceResult: true }),
  ).rejects.toMatchObject({ code: 'confirmation_required' });
  await applyProposal({ ...approval, ...key(), confirmedRaceFeedback: true });
  const read = async () => raceHistoryForToken(token, {});
  expect((await read()).totals.limitations).toEqual({
    eligible: 1,
    missing: 0,
    none: 0,
    unknown: 0,
    factors: { legs: 1, heat: 1 },
  });
  const denied = await resultGrant(raceId);
  const limited = await raceHistoryForToken(denied.token, {});
  expect(JSON.stringify(limited)).not.toMatch(
    /limiters|limitations|feedback|satisfaction|legs|heat/i,
  );
  const reordered = await feedbackDraft(token, raceId, { limiters: ['heat', 'legs'] });
  await expect(preflightProposal(token, reordered)).rejects.toMatchObject({
    code: 'unchanged_feedback',
  });
  await expect(submitProposal(token, reordered)).rejects.toMatchObject({
    code: 'unchanged_feedback',
  });
  const mixed = await feedbackDraft(token, raceId, { limiters: ['heat', 'legs'], satisfaction: 6 });
  expect(await preflightProposal(token, mixed)).toMatchObject({
    raceFeedback: { fields: [{ key: 'satisfaction', before: 0, after: 6 }] },
  });
  const correction = await feedbackDraft(token, raceId, { limiters: 'unknown' });
  expect(await preflightProposal(token, correction)).toMatchObject({
    raceFeedback: {
      revision: 1,
      fields: [{ key: 'limiters', before: ['legs', 'heat'], after: 'unknown' }],
    },
  });
  for (const other of [denied, await feedbackGrant(raceId, false), await feedbackGrant(ids[1]!)])
    await expect(submitProposal(other.token, correction)).rejects.toMatchObject({ status: 403 });
  for (const values of [
    { officialSeconds: 3 },
    { lessons: [] },
    { limiterNote: 'private' },
    { limiters: ['none', 'legs'] },
  ])
    await expect(
      submitProposal(token, await feedbackDraft(token, raceId, values)),
    ).rejects.toThrow();
  const next = await submitProposal(token, correction);
  const review = await reviewProposal({ id: next.id, digest: next.digest });
  const applied = await applyProposal({
    id: next.id,
    digest: next.digest,
    ...key(),
    reviewedContextDigest: review.currentContextDigest,
    confirmedRaceFeedback: true,
  });
  expect((await read()).rows[0]!.feedback).toMatchObject({
    satisfaction: 0,
    limiters: 'unknown',
    revision: 2,
  });
  await undoChange({ id: applied.id, ...key() });
  expect((await read()).rows[0]!.feedback).toMatchObject({
    satisfaction: 0,
    limiters: ['legs', 'heat'],
  });
});
it('rejects a stale, rejected or revoked race feedback patch without touching private text or results', async () => {
  const raceId = ids[0]!;
  const current = async () =>
    (await services.loadWorkspace()).raceReviews.find((r) => r.eventId === raceId)!;
  const original = await current();
  const { token, grant: access } = await feedbackGrant(raceId);
  const rejected = await submitProposal(
    token,
    await feedbackDraft(token, raceId, { limiters: 'none' }),
  );
  await rejectProposal({ id: rejected.id });
  expect(await current()).toEqual(original);
  const { id, digest } = await submitProposal(
    token,
    await feedbackDraft(token, raceId, { limiters: ['breathing'] }),
  );
  const review = await reviewProposal({ id, digest });
  await mutate({
    ...key(),
    commands: [
      {
        action: 'raceReview.update',
        id: original.id,
        expectedRevision: original.revision,
        values: { limiterNote: 'Private reason', limiters: 'unknown' },
      },
    ],
  });
  expect((await reviewProposal({ id, digest })).conflicts[0]?.code).toBe('stale_context');
  await expect(
    applyProposal({
      id,
      digest,
      ...key(),
      confirmedRaceFeedback: true,
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toThrow();
  expect(await current()).toMatchObject({
    outcome: 'finished',
    limiterNote: 'Private reason',
    limiters: 'unknown',
  });
  expect(JSON.stringify(await raceHistoryForToken(token, {}))).not.toContain('Private reason');
  const notes = await feedbackGrant(raceId, false, true);
  expect((await raceHistoryForToken(notes.token, {})).rows[0]!.feedback?.limiterNote).toBe(
    'Private reason',
  );
  await revokeGrant({ id: access.id });
  await expect(raceHistoryForToken(token, {})).rejects.toMatchObject({ code: 'invalid_grant' });
  expect((await reviewProposal({ id, digest })).applicability).toBe('revoked');
});
