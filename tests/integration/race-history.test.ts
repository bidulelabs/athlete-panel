import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, it, expect, vi } from 'vitest';
import * as services from '../../instance/services';
import {
  raceHistoryFromSearch,
  activitySchema,
  emptyRaceReviewFields,
  raceReviewSchema,
  agentCommandSchema,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import {
  createGrant,
  raceHistoryForToken,
  submitProposal,
  reviewProposal,
  applyProposal,
  revokeGrant,
  raceMatchesForToken,
} from '../../plugins/agent-bridge/service';
import { readRaceHistory } from '../../plugins/race-analysis/race-history';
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
  await connection()`truncate race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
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
