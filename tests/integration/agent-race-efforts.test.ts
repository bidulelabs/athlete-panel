import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RACE_EFFORT_CREATES_PER_PROPOSAL,
  activitySchema,
  type CommandInput,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recentChanges } from '../../plugins/training/history-read';
import { mutate, undoChange } from '../../plugins/training/service';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  listActivitiesWithRoute,
  saveActivityRoute,
} from '../../plugins/activity-records/imported-activities';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  proposalDetails,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { inboxPage } from '../../plugins/agent-bridge/workspace-lists';
import { analysis, upload } from '../../plugins/race-analysis/service';
import { courseReferences, syntheticGpx } from '../fixtures/race-analysis';

const raceAnalysis = vi.hoisted(() => ({
  enabled: true,
  garminEnabled: true,
  today: '2026-12-01',
}));
const garminRoute = vi.hoisted(() => ({
  read: vi.fn(),
}));
vi.mock('../../packages/host/src/plugins', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../packages/host/src/plugins')>();
  return {
    ...original,
    isDeployedPluginEnabled: (id: string) =>
      id === 'race-analysis'
        ? raceAnalysis.enabled
        : id === 'garmin'
          ? raceAnalysis.garminEnabled
          : original.isDeployedPluginEnabled(id),
  };
});
vi.mock('../../plugins/garmin/public/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/garmin/public/server')>()),
  downloadGarminRaceFile: garminRoute.read,
}));
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => raceAnalysis.today,
}));

const range = { from: '2026-11-01', to: '2027-06-30' };
const raceId = randomUUID();
const otherRaceId = randomUUID();
const runDate = '2026-11-20';
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
beforeEach(async () => {
  raceAnalysis.today = '2026-12-01';
  raceAnalysis.enabled = true;
  raceAnalysis.garminEnabled = true;
  garminRoute.read.mockReset();
  await connection()`truncate race_analysis.reference_efforts,race_analysis.pacing,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,activity_records.routes`;
  await owner([
    race(raceId, 'Synthetic mountain race', '2027-06-20'),
    race(otherRaceId, 'Synthetic spring race', '2027-04-04'),
  ]);
  await addOwnerEfforts(raceId, 2);
});
afterAll(closeDatabase);

const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const race = (id: string, title: string, date: string): CommandInput => ({
  action: 'event.create',
  values: { id, title, kind: 'race', date },
});
const gpxFile = (options: Parameters<typeof syntheticGpx>[0], name = 'synthetic.gpx') => ({
  name,
  bytes: Buffer.from(syntheticGpx(options)),
});
const revisionOf = async (id: string) => (await analysis({ raceId: id })).revision;
async function addOwnerEfforts(id: string, count: number) {
  await upload(gpxFile({}, 'course.gpx'), {
    raceId: id,
    expectedRevision: await revisionOf(id),
    idempotencyKey: randomUUID(),
    purpose: 'course',
  });
  for (const reference of courseReferences.slice(0, count))
    await upload(gpxFile(reference), {
      raceId: id,
      expectedRevision: await revisionOf(id),
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title: reference.title,
      durationSeconds: null,
      terrain: 3,
    });
}
const thirdReference = courseReferences[2]!;
const runGpx = (salt = 'run') =>
  syntheticGpx({
    km: thirdReference.km,
    ascent: thirdReference.ascent,
    seconds: thirdReference.seconds,
    salt,
  });
async function importActivity(
  options: {
    sport?: string;
    localDate?: string;
    routeAvailable?: boolean;
    gpx?: string | null;
    title?: string;
  } = {},
) {
  const {
    sport = 'running',
    localDate = runDate,
    routeAvailable = true,
    gpx = runGpx(),
    title = 'Synthetic ridge run',
  } = options;
  const id = randomUUID();
  const activity = activitySchema.parse({
    id,
    revision: 1,
    provider: 'apple-health',
    externalId: id,
    sport,
    title,
    startedAt: `${localDate}T07:00:00Z`,
    localDate,
    dateSource: 'provider',
    durationSeconds: thirdReference.seconds,
    distanceMeters: thirdReference.km * 1000,
    elevationMeters: thirdReference.ascent,
    averageHeartRateBpm: null,
    appleHealth: {
      recordingSource: 'Synthetic Watch',
      workoutType: sport,
      routeAvailable,
      estimatedElevationMeters: thirdReference.ascent,
    },
  });
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    if (gpx) await saveActivityRoute(tx, id, gpx);
  });
  return id;
}
async function importGarminRun(
  options: {
    garminRouteAvailable?: boolean;
    sport?: string;
    localDate?: string;
    externalId?: string;
  } = {},
) {
  const {
    garminRouteAvailable = true,
    sport = 'running',
    localDate = runDate,
    externalId = randomUUID().replaceAll('-', '').replace(/\D/g, '').slice(0, 12) || '1',
  } = options;
  const id = randomUUID();
  await transaction((tx) =>
    recordsRepository.save(
      'activity',
      activitySchema.parse({
        id,
        revision: 1,
        provider: 'garmin',
        externalId,
        sport,
        title: 'Synthetic Garmin run',
        startedAt: `${localDate}T07:00:00Z`,
        localDate,
        dateSource: 'provider',
        durationSeconds: thirdReference.seconds,
        distanceMeters: thirdReference.km * 1000,
        elevationMeters: thirdReference.ascent,
        averageHeartRateBpm: null,
        ...(garminRouteAvailable ? { garminRouteAvailable } : {}),
      }),
      tx,
    ),
  );
  return id;
}
async function importIgpsportRun(options: { sport?: string; localDate?: string } = {}) {
  const { sport = 'running', localDate = runDate } = options;
  const id = randomUUID();
  await transaction((tx) =>
    recordsRepository.save(
      'activity',
      activitySchema.parse({
        id,
        revision: 1,
        provider: 'igpsport',
        externalId: randomUUID().replace(/\D/g, '').slice(0, 12) || '1',
        sport,
        title: 'Synthetic iGPSPORT run',
        startedAt: `${localDate}T07:00:00Z`,
        localDate,
        dateSource: 'provider',
        durationSeconds: thirdReference.seconds,
        distanceMeters: thirdReference.km * 1000,
        elevationMeters: thirdReference.ascent,
        averageHeartRateBpm: null,
        igpsport: {
          deviceName: 'iGPSPORT iGS630',
          fitSport: sport,
          fitSubSport: 'generic',
          routeAvailable: true,
        },
      }),
      tx,
    ),
  );
  return id;
}
const grantWithRace = (planning: Record<string, unknown> = { raceIds: [raceId] }) =>
  createGrant({
    label: 'Synthetic race preparation',
    version: 2,
    history: null,
    planning: { ...range, includeNotes: false, ...planning },
  });
const createEffort = (
  activityId: string,
  values: Record<string, unknown> = {},
  eventId = raceId,
) => ({
  action: 'raceEffort.create',
  values: {
    eventId,
    activityId,
    title: 'Ridge run in November',
    movingSeconds: null,
    terrain: 3,
    ...values,
  },
});
async function submit(token: string, commands: unknown[]) {
  const context = await contextForToken(token);
  const result = await submitProposal(token, {
    commands,
    summary: 'Add past efforts',
    contextDigest: context.contextDigest,
    idempotencyKey: randomUUID(),
  });
  return { id: result.id, digest: result.digest };
}
const applyReviewed = async (proposal: { id: string; digest: string }) =>
  applyProposal({
    ...proposal,
    reviewedContextDigest: (await reviewProposal(proposal)).currentContextDigest,
    idempotencyKey: randomUUID(),
  });
const historyUntil = (to: string, from: string | null = null, categories = ['activities']) => ({
  from,
  to,
  categories,
  weekStartsOn: 1,
  includeNotes: false,
});
const grantWithHistory = (history: ReturnType<typeof historyUntil>) =>
  createGrant({
    label: 'Synthetic race preparation with history',
    version: 2,
    history,
    planning: { ...range, includeNotes: false, raceIds: [raceId] },
  });
const effortRows = (id = raceId) =>
  connection()`select r.id,r.title,r.duration_seconds,r.duration_source,r.terrain,a.sha256,a.source from race_analysis.reference_efforts r join race_analysis.assets a on a.id=r.asset_id where r.race_id=${id} order by r.title`;
const proposalCount = async () => (await connection()`select id from host.proposals`).length;

describe('context', () => {
  it('only reads route candidates in the requested workout window on a coaching grant', async () => {
    const recent = await importActivity({ localDate: '2026-11-30' });
    const older = await importActivity({ localDate: '2025-06-10' });
    const { token } = await createGrant({
      label: 'Coaching with a race',
      version: 2,
      history: historyUntil('2026-12-01', null, ['training', 'activities']),
      planning: {
        from: '2026-12-01',
        to: null,
        workoutDates: { from: null, to: null },
        raceIds: [raceId],
      },
    });
    const first = await contextForToken(token);
    expect(first.context.routeActivities?.map((row) => row.id)).toEqual([recent]);
    const second = await contextForToken(token, { from: '2025-06-10', to: '2025-06-10' });
    expect(second.context.routeActivities?.map((row) => row.id)).toEqual([older]);
    raceAnalysis.today = '2026-12-02';
    const tomorrow = await importActivity({ localDate: raceAnalysis.today, gpx: runGpx('new') });
    const proposal = await submit(token, [createEffort(tomorrow)]);
    await applyReviewed(proposal);
    expect(await effortRows()).toHaveLength(3);
  });

  it('lists running and hiking activities with a route inside the dates, newest first, and the id of each past effort', async () => {
    const newest = await importActivity({ localDate: '2026-12-02', title: 'Newest run' });
    const hike = await importActivity({ sport: 'hiking', localDate: '2026-11-25' });
    await importActivity({ sport: 'cycling' });
    await importActivity({ routeAvailable: false, gpx: null });
    await importActivity({ localDate: '2026-09-01' });
    const { context } = await contextForToken((await grantWithRace()).token);
    expect(context.routeActivities?.map((activity) => activity.id)).toEqual([newest, hike]);
    expect(context.routeActivities?.[0]).toEqual({
      id: newest,
      title: 'Newest run',
      sport: 'running',
      localDate: '2026-12-02',
      distanceMeters: thirdReference.km * 1000,
      elevationMeters: thirdReference.ascent,
      durationSeconds: thirdReference.seconds,
    });
    const firstCourse = context.raceCourses?.[0];
    const references = firstCourse && 'references' in firstCourse ? firstCourse.references : [];
    expect(references?.map((reference) => reference.id).sort()).toEqual(
      (await effortRows()).map(({ id }) => id).sort(),
    );
    expect(JSON.stringify(context)).not.toMatch(/latitude|<gpx|Crêtes/);
  });

  it('lists the runs of the history before the connection starts when activities are shared', async () => {
    const lastYear = await importActivity({ localDate: '2025-06-10', title: 'Last year race' });
    const hike = await importActivity({ sport: 'hiking', localDate: '2026-08-15' });
    const recent = await importActivity({ localDate: '2026-11-20' });
    await importActivity({ localDate: '2026-09-01' });
    const listed = async (grant: Promise<{ token: string }>) =>
      (await contextForToken((await grant).token)).context.routeActivities?.map(({ id }) => id);
    expect(await listed(grantWithHistory(historyUntil('2026-08-31')))).toEqual([
      recent,
      hike,
      lastYear,
    ]);
    expect(await listed(grantWithHistory(historyUntil('2026-08-31', null, ['health'])))).toEqual([
      recent,
    ]);
    expect(await listed(grantWithRace())).toEqual([recent]);
  });

  it('has no route activities without a race, or when Race analysis is off', async () => {
    await importActivity();
    expect((await contextForToken((await grantWithRace({})).token)).context).not.toHaveProperty(
      'routeActivities',
    );
    raceAnalysis.enabled = false;
    expect((await contextForToken((await grantWithRace()).token)).context).not.toHaveProperty(
      'routeActivities',
    );
  });
});

describe('proposing a past effort', () => {
  it('adds the effort only after review, with a copy of the route and the estimate before and after', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    const revisionBefore = await revisionOf(raceId);
    const proposal = await submit(token, [createEffort(activityId)]);
    expect(await effortRows()).toHaveLength(2);
    expect(await revisionOf(raceId)).toBe(revisionBefore);

    const review = await reviewProposal(proposal);
    expect(review.applicability).toBe('ready');
    expect(review.raceEffortOutcomes).toHaveLength(1);
    const [outcome] = review.raceEffortOutcomes!;
    expect(outcome).toMatchObject({
      eventId: raceId,
      raceTitle: 'Synthetic mountain race',
      estimateBefore: null,
      estimateReason: null,
    });
    expect(outcome!.estimateAfter!.seconds).toBeGreaterThan(0);
    expect(outcome!.efforts).toEqual([
      {
        action: 'add',
        title: 'Ridge run in November',
        activityTitle: 'Synthetic ridge run',
        date: runDate,
        distanceMeters: expect.closeTo(thirdReference.km * 1000, -3),
        ascentMeters: expect.any(Number),
        movingSeconds: expect.closeTo(thirdReference.seconds, -1),
        terrain: 3,
      },
    ]);
    expect(await proposalDetails({ id: proposal.id })).toMatchObject({ changes: [] });

    const applied = await applyReviewed(proposal);
    expect(applied.changes).toEqual([]);
    const rows = await effortRows();
    expect(rows).toHaveLength(3);
    const added = rows.find((row) => row.title === 'Ridge run in November')!;
    expect(added).toMatchObject({ terrain: 3, duration_source: 'file' });
    expect(Buffer.from(added.source).toString()).toBe(runGpx());
    expect(await revisionOf(raceId)).toBe(revisionBefore + 1);
    const loaded = await analysis({ raceId });
    expect(loaded.references).toHaveLength(3);
    expect(loaded.estimate?.seconds).toBeCloseTo(outcome!.estimateAfter!.seconds, 5);
  });

  it('keeps the moving time the agent sends as an owner time', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [
      createEffort(activityId, { movingSeconds: 20000, terrain: 4 }),
    ]);
    await applyReviewed(proposal);
    expect((await effortRows()).find((row) => row.title === 'Ridge run in November')).toMatchObject(
      {
        duration_seconds: 20000,
        duration_source: 'owner',
        terrain: 4,
      },
    );
  });

  it('removes a past effort of the granted race and keeps its stored file', async () => {
    const { token } = await grantWithRace();
    const [removed] = await effortRows();
    const assetsBefore = await connection()`select id from race_analysis.assets`;
    const proposal = await submit(token, [{ action: 'raceEffort.delete', id: removed!.id }]);
    const review = await reviewProposal(proposal);
    expect(review.raceEffortOutcomes![0]!.efforts).toEqual([
      expect.objectContaining({ action: 'remove', title: removed!.title, date: null }),
    ]);
    await applyReviewed(proposal);
    expect((await effortRows()).map((row) => row.id)).not.toContain(removed!.id);
    expect(await connection()`select id from race_analysis.assets`).toHaveLength(
      assetsBefore.length,
    );
  });

  it('shows the removal and the estimate without the effort when the id is in capitals', async () => {
    await upload(gpxFile(courseReferences[2]!), {
      raceId,
      expectedRevision: await revisionOf(raceId),
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title: 'Third owner effort',
      durationSeconds: null,
      terrain: 3,
    });
    const [removed] = await effortRows();
    const { token } = await grantWithRace();
    const proposal = await submit(token, [
      { action: 'raceEffort.delete', id: removed!.id.toUpperCase() },
    ]);
    const outcome = (await reviewProposal(proposal)).raceEffortOutcomes![0]!;
    expect(outcome.efforts).toEqual([
      expect.objectContaining({ action: 'remove', title: removed!.title }),
    ]);
    expect(outcome.estimateBefore).not.toBeNull();
    expect(outcome.estimateAfter).toBeNull();
    await applyReviewed(proposal);
    expect((await effortRows()).map((row) => row.id)).not.toContain(removed!.id);
  });

  it('lists the efforts of a race that has no course, so an agent can remove them', async () => {
    await upload(gpxFile(courseReferences[0]!), {
      raceId: otherRaceId,
      expectedRevision: await revisionOf(otherRaceId),
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title: 'Effort without a course',
      durationSeconds: null,
      terrain: 3,
    });
    const { token } = await grantWithRace({ raceIds: [raceId, otherRaceId] });
    const { context } = await contextForToken(token);
    const entry = context.raceCourses?.find((course) => course.eventId === otherRaceId);
    const [stored] = await effortRows(otherRaceId);
    expect(entry).toMatchObject({
      course: null,
      references: [expect.objectContaining({ id: stored!.id })],
    });
    expect(JSON.stringify(entry)).not.toMatch(/latitude|<gpx|Effort without a course/);
    await applyReviewed(await submit(token, [{ action: 'raceEffort.delete', id: stored!.id }]));
    expect(await effortRows(otherRaceId)).toHaveLength(0);
  });

  it('creates the course row of a race that has none', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace({ raceIds: [otherRaceId] });
    const proposal = await submit(token, [createEffort(activityId, {}, otherRaceId)]);
    const review = await reviewProposal(proposal);
    expect(review.raceEffortOutcomes![0]).toMatchObject({
      estimateBefore: null,
      estimateAfter: null,
      estimateReason: expect.stringContaining('Upload a GPX course'),
    });
    await applyReviewed(proposal);
    expect(await effortRows(otherRaceId)).toHaveLength(1);
    expect(await revisionOf(otherRaceId)).toBe(1);
  });

  it('checks a proposal without storing it', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    const context = await contextForToken(token);
    const checked = await preflightProposal(token, {
      commands: [createEffort(activityId)],
      summary: 'Add past efforts',
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
    });
    expect(checked.raceEffortOutcomes?.[0]?.efforts).toHaveLength(1);
    expect(await proposalCount()).toBe(0);
    expect(await effortRows()).toHaveLength(2);
  });

  it('counts the efforts of a proposal in the inbox', async () => {
    const activityId = await importActivity();
    await submit((await grantWithRace()).token, [createEffort(activityId)]);
    const page = await inboxPage({ section: 'pending' });
    expect(page.items[0]!.affectedCount).toBe(1);
  });

  it('writes a history entry that cannot be undone', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    const applied = await applyReviewed(proposal);
    const entry = (await recentChanges()).find((change) => change.id === applied.id);
    expect(entry).toMatchObject({ undoable: false, affectedCount: 0 });
    await expect(
      undoChange({ id: applied.id, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'undo_unavailable',
    });
    expect(await effortRows()).toHaveLength(3);
  });
});

describe('refusals', () => {
  const refused = async (commands: (id: string) => unknown[], code: string, grant = {}) => {
    const activityId = await importActivity();
    const { token } = await grantWithRace({ raceIds: [raceId], ...grant });
    await expect(submit(token, commands(activityId))).rejects.toMatchObject({ code });
    expect(await proposalCount()).toBe(0);
  };

  it('refuses a race that is not on the connection', async () => {
    await refused((id) => [createEffort(id, {}, otherRaceId)], 'forbidden');
  });
  it('refuses a connection without races', async () => {
    await refused((id) => [createEffort(id)], 'forbidden', { raceIds: undefined });
  });
  it('refuses to remove a past effort of another race, like one that does not exist', async () => {
    await addOwnerEfforts(otherRaceId, 1);
    const [other] = await effortRows(otherRaceId);
    await refused(() => [{ action: 'raceEffort.delete', id: other!.id }], 'reference_missing');
    await refused(() => [{ action: 'raceEffort.delete', id: randomUUID() }], 'reference_missing');
  });
  it('refuses an activity without a route', async () => {
    const withoutRoute = await importActivity({ routeAvailable: false, gpx: null });
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(withoutRoute)])).rejects.toMatchObject({
      code: 'no_route',
    });
    expect(await proposalCount()).toBe(0);
  });
  it('refuses an activity whose route is not marked available, even with a stored route', async () => {
    const unmarked = await importActivity({ routeAvailable: false });
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(unmarked)])).rejects.toMatchObject({
      code: 'no_route',
    });
  });
  it('accepts an activity after the last date of the connection only when it has no end date', async () => {
    const lateActivity = await importActivity({ localDate: '2027-09-01' });
    await expect(
      submit((await grantWithRace()).token, [createEffort(lateActivity)]),
    ).rejects.toMatchObject({ code: 'activity_unavailable' });
    const { token } = await grantWithRace({ raceIds: [raceId], to: null });
    expect((await contextForToken(token)).context.routeActivities?.map(({ id }) => id)).toEqual([
      lateActivity,
    ]);
    await applyReviewed(await submit(token, [createEffort(lateActivity)]));
    expect(await effortRows()).toHaveLength(3);
  });
  it('refuses an activity before the connection starts unless the history shares activities', async () => {
    const lastYear = await importActivity({ localDate: '2025-06-10' });
    for (const history of [
      historyUntil('2026-10-31', null, ['health', 'training']),
      historyUntil('2026-10-31', '2025-07-01'),
      historyUntil('2025-06-09'),
    ])
      await expect(
        submit((await grantWithHistory(history)).token, [createEffort(lastYear)]),
      ).rejects.toMatchObject({ code: 'activity_unavailable', status: 404 });
    expect(await proposalCount()).toBe(0);
  });
  it('refuses an activity of another sport', async () => {
    const ride = await importActivity({ sport: 'cycling' });
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(ride)])).rejects.toMatchObject({
      code: 'wrong_sport',
    });
  });
  it('answers the same for an activity outside the dates and one that does not exist', async () => {
    const early = await importActivity({ localDate: '2026-09-01' });
    const { token } = await grantWithRace();
    const messages = [];
    for (const id of [early, randomUUID()]) {
      const error = await submit(token, [createEffort(id)]).catch((caught) => caught);
      expect(error).toMatchObject({ code: 'activity_unavailable', status: 404 });
      messages.push(error.message);
    }
    expect(new Set(messages).size).toBe(1);
  });
  it('refuses a route that is already a past effort of the race', async () => {
    const first = await importActivity();
    const again = await importActivity({ title: 'Same route again' });
    const { token } = await grantWithRace();
    await applyReviewed(await submit(token, [createEffort(first)]));
    await expect(submit(token, [createEffort(again)])).rejects.toMatchObject({
      code: 'duplicate_reference',
    });
    const second = await importActivity({ gpx: runGpx('other') });
    await expect(
      submit(token, [createEffort(second), createEffort(again, { title: 'Twice' })]),
    ).rejects.toMatchObject({ code: 'duplicate_reference' });
  });
  it('refuses an id that another effort already has, or that two new efforts share', async () => {
    const [existing] = await effortRows();
    const first = await importActivity();
    const second = await importActivity({ gpx: runGpx('other') });
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(first, { id: existing!.id })])).rejects.toMatchObject({
      code: 'duplicate_command',
    });
    const sharedId = randomUUID();
    await expect(
      submit(token, [
        createEffort(first, { id: sharedId }),
        createEffort(second, { id: sharedId }),
      ]),
    ).rejects.toMatchObject({ code: 'duplicate_command' });
    const replaced = await submit(token, [
      { action: 'raceEffort.delete', id: existing!.id },
      createEffort(first, { id: existing!.id }),
    ]);
    await applyReviewed(replaced);
    expect((await effortRows()).map((row) => row.id)).toContain(existing!.id);
  });
  it('treats an id in capitals as the same id', async () => {
    const [existing] = await effortRows();
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    await expect(
      submit(token, [createEffort(activityId, { id: existing!.id.toUpperCase() })]),
    ).rejects.toMatchObject({ code: 'duplicate_command' });
    await expect(
      submit(token, [
        { action: 'raceEffort.delete', id: existing!.id },
        { action: 'raceEffort.delete', id: existing!.id.toUpperCase() },
      ]),
    ).rejects.toMatchObject({ code: 'duplicate_command' });
  });
  it('refuses a moving time faster than 2:00 per km', async () => {
    await refused((id) => [createEffort(id, { movingSeconds: 3600 })], 'invalid_reference_time');
  });
  it('asks for the moving time when the route has no timestamps', async () => {
    const untimed = await importActivity({
      gpx: syntheticGpx({ km: 30, ascent: 1500, salt: 'untimed' }),
    });
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(untimed)])).rejects.toMatchObject({
      code: 'moving_time_missing',
    });
    const proposal = await submit(token, [createEffort(untimed, { movingSeconds: 14400 })]);
    await applyReviewed(proposal);
    expect(await effortRows()).toHaveLength(3);
  });
  it('limits the efforts added and removed by one proposal', async () => {
    const ids = [];
    for (let index = 0; index < 6; index++)
      ids.push(await importActivity({ gpx: runGpx(`many-${index}`) }));
    const { token } = await grantWithRace();
    await expect(
      submit(
        token,
        ids.map((id, index) => createEffort(id, { title: `Run ${index}` })),
      ),
    ).rejects.toMatchObject({ code: 'too_many_efforts' });
    await expect(
      submit(
        token,
        Array.from({ length: 6 }, () => ({ action: 'raceEffort.delete', id: randomUUID() })),
      ),
    ).rejects.toMatchObject({ code: 'too_many_efforts' });
    const [kept] = await effortRows();
    await expect(
      submit(token, [
        { action: 'raceEffort.delete', id: kept!.id },
        { action: 'raceEffort.delete', id: kept!.id },
      ]),
    ).rejects.toMatchObject({ code: 'duplicate_command' });
    expect(await proposalCount()).toBe(0);
  });
  it('keeps at most 20 past efforts in a race', async () => {
    for (let index = 0; index < 18; index++)
      await upload(gpxFile({ km: 20, ascent: 800 + index, salt: `fill-${index}` }), {
        raceId,
        expectedRevision: await revisionOf(raceId),
        idempotencyKey: randomUUID(),
        purpose: 'reference',
        title: `Filler ${index}`,
        durationSeconds: 7200,
        terrain: 3,
      });
    expect(await effortRows()).toHaveLength(20);
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    await expect(submit(token, [createEffort(activityId)])).rejects.toMatchObject({
      code: 'reference_limit',
    });
    const [removed] = await effortRows();
    await submit(token, [
      createEffort(activityId),
      { action: 'raceEffort.delete', id: removed!.id },
    ]);
  });
  it('holds past efforts alone in a proposal', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace({ raceIds: [raceId], allowEventCreation: true });
    await expect(
      submit(token, [
        createEffort(activityId),
        {
          action: 'event.create',
          values: { title: 'Another race', kind: 'race', date: '2027-02-01' },
        },
      ]),
    ).rejects.toMatchObject({ code: 'mixed_race_efforts' });
    expect(await proposalCount()).toBe(0);
  });
  it('is refused when Race analysis is turned off', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    raceAnalysis.enabled = false;
    await expect(submit(token, [createEffort(activityId)])).rejects.toMatchObject({
      code: 'race_analysis_unavailable',
    });
  });
});

describe('past efforts from the history', () => {
  it('adds the effort of a run before the connection starts after review', async () => {
    const lastYear = await importActivity({ localDate: '2025-06-10', title: 'Last year race' });
    const { token } = await grantWithHistory(historyUntil('2026-10-31'));
    const proposal = await submit(token, [createEffort(lastYear)]);
    expect(await effortRows()).toHaveLength(2);
    expect((await reviewProposal(proposal)).raceEffortOutcomes?.[0]?.efforts[0]).toMatchObject({
      action: 'add',
      activityTitle: 'Last year race',
      date: '2025-06-10',
    });
    await applyReviewed(proposal);
    expect(await effortRows()).toHaveLength(3);
  });
  it('reads only the route activities dated inside the readable ranges', async () => {
    const lastYear = await importActivity({ localDate: '2025-06-10' });
    const thisYear = await importActivity({ localDate: '2026-06-10' });
    const recent = await importActivity({ localDate: runDate });
    await importActivity({ localDate: runDate, routeAvailable: false, gpx: null });
    const idsIn = (dates: { from: string | null; to: string | null }[]) =>
      transaction((tx) => listActivitiesWithRoute(tx, dates)).then((activities) =>
        activities.map((activity) => activity.id).sort(),
      );
    expect(
      await idsIn([
        { from: '2026-11-01', to: '2026-12-31' },
        { from: null, to: '2025-12-31' },
      ]),
    ).toEqual([lastYear, recent].sort());
    expect(await idsIn([{ from: '2026-01-01', to: null }])).toEqual([thisYear, recent].sort());
    expect(await idsIn([{ from: null, to: null }])).toEqual([lastYear, thisYear, recent].sort());
    expect(await idsIn([])).toEqual([]);
  });

  it('refuses at apply time when the activity moved out of the history since the review', async () => {
    const lastYear = await importActivity({ localDate: '2025-06-10' });
    const { token } = await grantWithHistory(historyUntil('2026-08-31'));
    const proposal = await submit(token, [createEffort(lastYear)]);
    await connection()`update activity_records.records set data=jsonb_set(data,'{localDate}','"2026-09-01"') where id=${lastYear}`;
    await expect(
      applyProposal({
        ...proposal,
        reviewedContextDigest: (await reviewProposal(proposal)).currentContextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'activity_unavailable' });
    expect(await effortRows()).toHaveLength(2);
  });
});

describe('after submission', () => {
  it('blocks the review and the apply when the activity is gone', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    await connection()`update activity_records.records set deleted=true where id=${activityId}`;
    const review = await reviewProposal(proposal);
    expect(review.applicability).toBe('conflict');
    expect(review.conflicts[0]).toMatchObject({ code: 'activity_unavailable' });
    await expect(
      applyProposal({ ...proposal, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'activity_unavailable',
    });
    expect(await effortRows()).toHaveLength(2);
  });

  it('blocks the apply when the race reached 20 past efforts since', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    for (let index = 0; index < 18; index++)
      await upload(gpxFile({ km: 20, ascent: 800 + index, salt: `late-${index}` }), {
        raceId,
        expectedRevision: await revisionOf(raceId),
        idempotencyKey: randomUUID(),
        purpose: 'reference',
        title: `Late ${index}`,
        durationSeconds: 7200,
        terrain: 3,
      });
    expect((await reviewProposal(proposal)).conflicts[0]).toMatchObject({
      code: 'reference_limit',
    });
    await expect(
      applyProposal({ ...proposal, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'reference_limit',
    });
  });

  it('needs the numbers the owner reviewed', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    await expect(
      applyProposal({ ...proposal, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'stale_context',
    });
    const reviewed = (await reviewProposal(proposal)).currentContextDigest;
    await upload(gpxFile(courseReferences[3]!), {
      raceId,
      expectedRevision: await revisionOf(raceId),
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title: 'Added by the owner',
      durationSeconds: null,
      terrain: 3,
    });
    await expect(
      applyProposal({
        ...proposal,
        reviewedContextDigest: reviewed!,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await effortRows()).toHaveLength(3);
    await applyReviewed(proposal);
    expect(await effortRows()).toHaveLength(4);
  });

  it('needs the course the owner reviewed even when no estimate can be worked out', async () => {
    await upload(gpxFile({}, 'course.gpx'), {
      raceId: otherRaceId,
      expectedRevision: await revisionOf(otherRaceId),
      idempotencyKey: randomUUID(),
      purpose: 'course',
    });
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace({ raceIds: [otherRaceId] })).token, [
      createEffort(activityId, {}, otherRaceId),
    ]);
    const before = await reviewProposal(proposal);
    await upload(gpxFile({ km: 30, ascent: 1500 }, 'other-course.gpx'), {
      raceId: otherRaceId,
      expectedRevision: await revisionOf(otherRaceId),
      idempotencyKey: randomUUID(),
      purpose: 'course',
    });
    const after = await reviewProposal(proposal);
    expect(after.raceEffortOutcomes).toEqual(before.raceEffortOutcomes);
    expect(after.currentContextDigest).not.toBe(before.currentContextDigest);
    await expect(
      applyProposal({
        ...proposal,
        reviewedContextDigest: before.currentContextDigest!,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await effortRows(otherRaceId)).toHaveLength(0);
  });

  it('needs the route the owner reviewed even when its measurements are the same', async () => {
    const activityId = await importActivity();
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    const reviewed = (await reviewProposal(proposal)).currentContextDigest;
    await transaction((tx) => saveActivityRoute(tx, activityId, runGpx('replaced')));
    await expect(
      applyProposal({
        ...proposal,
        reviewedContextDigest: reviewed!,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await effortRows()).toHaveLength(2);
  });

  it('needs each route to stay with its own activity when two activities swap routes', async () => {
    const firstGpx = runGpx('first');
    const secondGpx = runGpx('second');
    const first = await importActivity({ title: 'First run', gpx: firstGpx });
    const second = await importActivity({ title: 'Second run', gpx: secondGpx });
    const proposal = await submit((await grantWithRace()).token, [
      createEffort(first),
      createEffort(second, { title: 'Second effort' }),
    ]);
    const before = await reviewProposal(proposal);
    await transaction(async (tx) => {
      await saveActivityRoute(tx, first, secondGpx);
      await saveActivityRoute(tx, second, firstGpx);
    });
    const after = await reviewProposal(proposal);
    expect(after.raceEffortOutcomes).toEqual(before.raceEffortOutcomes);
    expect(after.currentContextDigest).not.toBe(before.currentContextDigest);
    await expect(
      applyProposal({
        ...proposal,
        reviewedContextDigest: before.currentContextDigest!,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await effortRows()).toHaveLength(2);
  });

  it('refuses an apply for a race the connection no longer covers', async () => {
    const activityId = await importActivity();
    const { token } = await grantWithRace();
    const proposal = await submit(token, [createEffort(activityId)]);
    await connection()`update host.grants set revoked=true`;
    expect((await reviewProposal(proposal)).applicability).toBe('revoked');
    await expect(
      applyProposal({ ...proposal, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    expect(await effortRows()).toHaveLength(2);
  });
});

describe('Garmin routes', () => {
  it('only offers Garmin runs with a saved track, alongside Apple Health routes', async () => {
    const garmin = await importGarminRun({ garminRouteAvailable: false });
    await transaction((tx) => saveActivityRoute(tx, garmin, runGpx('garmin')));
    await importGarminRun();
    await importGarminRun({ garminRouteAvailable: false });
    await importGarminRun({ sport: 'cycling' });
    const apple = await importActivity({ localDate: '2026-11-21' });
    const { context } = await contextForToken((await grantWithRace()).token);
    expect(context.routeActivities?.map(({ id }) => id)).toEqual([apple, garmin]);
  });

  it('offers an iGPSPORT run with a saved track and builds the effort from it', async () => {
    const id = await importIgpsportRun();
    await transaction((tx) => saveActivityRoute(tx, id, runGpx('igpsport')));
    // A ride has no past effort; only the run does.
    await importIgpsportRun({ sport: 'cycling' });
    const { token } = await grantWithRace();
    const { context } = await contextForToken(token);
    expect(context.routeActivities?.map((activity) => activity.id)).toEqual([id]);
    const review = await reviewProposal(await submit(token, [createEffort(id)]));
    expect(review.applicability).toBe('ready');
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('uses a saved Garmin route for the proposal and apply without any new download', async () => {
    const activityId = await importGarminRun({
      externalId: '9007199254740993123',
      garminRouteAvailable: false,
    });
    await transaction((tx) => saveActivityRoute(tx, activityId, runGpx('garmin')));
    const proposal = await submit((await grantWithRace()).token, [createEffort(activityId)]);
    expect(garminRoute.read).not.toHaveBeenCalled();
    const [stored] =
      await connection()`select gpx from activity_records.routes where activity_id=${activityId}`;
    expect(stored!.gpx).toBe(runGpx('garmin'));
    const review = await reviewProposal(proposal);
    expect(review.applicability).toBe('ready');
    expect(review.raceEffortOutcomes![0]!.efforts[0]).toMatchObject({
      action: 'add',
      activityTitle: 'Synthetic Garmin run',
    });
    await applyReviewed(proposal);
    expect(garminRoute.read).not.toHaveBeenCalled();
    const added = (await effortRows()).find((row) => row.title === 'Ridge run in November')!;
    expect(Buffer.from(added.source).toString()).toBe(runGpx('garmin'));
  });

  it('does not ask Garmin again for a route it already holds', async () => {
    const activityId = await importGarminRun();
    await transaction((tx) => saveActivityRoute(tx, activityId, runGpx('held')));
    await submit((await grantWithRace()).token, [createEffort(activityId)]);
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('requires a saved route even when the activity list advertises GPS', async () => {
    const { token } = await grantWithRace();
    const flagged = await importGarminRun();
    await expect(submit(token, [createEffort(flagged)])).rejects.toMatchObject({
      code: 'no_route',
    });
    const unflagged = await importGarminRun({ garminRouteAvailable: false });
    await expect(submit(token, [createEffort(unflagged)])).rejects.toMatchObject({
      code: 'no_route',
    });
    expect(garminRoute.read).not.toHaveBeenCalled();
    expect(await proposalCount()).toBe(0);
  });

  it('refuses a Garmin activity when the Garmin import is turned off, without calling Garmin', async () => {
    const activityId = await importGarminRun();
    raceAnalysis.garminEnabled = false;
    await expect(
      submit((await grantWithRace()).token, [createEffort(activityId)]),
    ).rejects.toMatchObject({ code: 'no_route' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('does not ask Garmin for an activity outside the dates of the connection', async () => {
    const outside = await importGarminRun({ localDate: '2026-09-01' });
    await expect(
      submit((await grantWithRace()).token, [createEffort(outside)]),
    ).rejects.toMatchObject({ code: 'activity_unavailable' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('does not ask Garmin for a race the connection does not cover', async () => {
    const activityId = await importGarminRun();
    await expect(
      submit((await grantWithRace({ raceIds: [otherRaceId] })).token, [createEffort(activityId)]),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      submit((await grantWithRace({ raceIds: undefined })).token, [createEffort(activityId)]),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('does not ask Garmin when the proposal adds more efforts than allowed', async () => {
    const activityIds = [];
    for (let index = 0; index <= RACE_EFFORT_CREATES_PER_PROPOSAL; index++)
      activityIds.push(await importGarminRun());
    await expect(
      submit(
        (await grantWithRace()).token,
        activityIds.map((activityId) => createEffort(activityId)),
      ),
    ).rejects.toMatchObject({ code: 'too_many_efforts' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('does not ask Garmin when the proposal mixes efforts with other changes', async () => {
    const activityId = await importGarminRun();
    await expect(
      submit((await grantWithRace()).token, [
        createEffort(activityId),
        { action: 'plan.create', values: { title: 'Synthetic plan', startDate: '2026-12-01' } },
      ]),
    ).rejects.toMatchObject({ code: 'mixed_race_efforts' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('rejects duplicate saved routes without requesting an activity file', async () => {
    const activityId = await importGarminRun();
    await transaction((tx) => saveActivityRoute(tx, activityId, runGpx('held')));
    await expect(
      submit((await grantWithRace()).token, [
        createEffort(activityId),
        createEffort(activityId, { title: 'Same run, second cut' }),
      ]),
    ).rejects.toMatchObject({ code: 'duplicate_reference' });
    expect(garminRoute.read).not.toHaveBeenCalled();
  });

  it('cannot trigger a download or a cache write from an effort preflight', async () => {
    const activityId = await importGarminRun();
    const { token } = await grantWithRace();
    const { contextDigest } = await contextForToken(token);
    await expect(
      preflightProposal(token, {
        idempotencyKey: randomUUID(),
        contextDigest,
        commands: [createEffort(activityId)],
        summary: 'Check',
      }),
    ).rejects.toMatchObject({ code: 'no_route' });
    expect(garminRoute.read).not.toHaveBeenCalled();
    expect(await connection()`select gpx from activity_records.routes`).toHaveLength(0);
    expect(await proposalCount()).toBe(0);
  });
});
