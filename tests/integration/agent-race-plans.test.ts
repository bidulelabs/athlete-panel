import { approveConnection } from '../support/legacy-connection';
import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyRaceNutrition, type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { recentChanges } from '../../plugins/training/history-read';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  raceOverviewForToken,
  raceProposalsForToken,
  createGrant,
  preflightProposal,
  rejectProposal,
  proposalDetails,
  raceHistoryForToken,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { startConnection } from '../../plugins/agent-bridge/connections';
import { summarizeProposal } from '../../plugins/agent-bridge/proposal-weeks';
import { analysis, settings, upload } from '../../plugins/race-analysis/service';
import { endsOf } from '../../plugins/race-analysis/section-layout';
import { scenarioOutdatedReasons } from '../../plugins/race-analysis/scenarios';
import { courseReferences, syntheticGpx } from '../fixtures/race-analysis';

const raceAnalysis = vi.hoisted(() => ({ enabled: true }));
vi.mock('../../packages/host/src/plugins', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../packages/host/src/plugins')>();
  return {
    ...original,
    isDeployedPluginEnabled: (id: string) =>
      id === 'race-analysis' ? raceAnalysis.enabled : original.isDeployedPluginEnabled(id),
  };
});

vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-12-01',
}));

const url = isolatedDatabaseUrl();
const range = { from: '2026-11-01', to: '2027-06-30' };
const raceId = randomUUID();
const otherRaceId = randomUUID();
const raceAfterRangeId = randomUUID();
const pastRaceId = randomUUID();
const olderRaceId = randomUUID();
let courseId: string;
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
beforeEach(async () => {
  raceAnalysis.enabled = true;
  await connection()`truncate race_analysis.reference_efforts,race_analysis.pacing,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.courses,race_analysis.assets,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,garmin.coverage`;
  await owner([
    race(raceId, 'Synthetic mountain race', '2027-06-20'),
    race(otherRaceId, 'Synthetic spring race', '2027-04-04'),
    race(raceAfterRangeId, 'Synthetic autumn race', '2027-10-16'),
    race(pastRaceId, 'Synthetic summer race', '2026-08-15'),
    race(olderRaceId, 'Synthetic winter race', '2026-02-07'),
  ]);
  courseId = await uploadCourse(0, { waypointNames: ['PRIVATE_WAYPOINT'] });
});
afterAll(closeDatabase);

const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const race = (id: string, title: string, date: string): CommandInput => ({
  action: 'event.create',
  values: { id, title, kind: 'race', date },
});
const gpxFile = (options: Parameters<typeof syntheticGpx>[0] = {}) => ({
  name: 'synthetic-course.gpx',
  bytes: Buffer.from(syntheticGpx(options)),
});
async function uploadCourse(
  expectedRevision = 0,
  options: Parameters<typeof syntheticGpx>[0] = {},
) {
  const uploaded = await upload(gpxFile(options), {
    raceId,
    expectedRevision,
    idempotencyKey: randomUUID(),
    purpose: 'course',
  });
  return uploaded.assetId!;
}
const agentWrites = (writtenForCourseId: string | null = courseId) => ({
  briefing: 'Start easy, keep the long climb steady.',
  pacing: [{ fromMeters: 0, toMeters: 5000, effort: 'Easy' }],
  courseId: writtenForCourseId,
});
const createRacePlan = (eventId = raceId) => ({
  action: 'racePlan.create',
  values: { eventId, ...agentWrites(eventId === raceId ? courseId : null) },
});
const grantWithRace = (
  planning: Record<string, unknown> = { raceIds: [raceId], includeRehearsals: true },
) =>
  createGrant({
    label: 'Synthetic race preparation',
    version: 2,
    history: null,
    planning: { ...range, includeNotes: false, ...planning },
  });
async function submit(token: string, commands: unknown[]) {
  const context = await contextForToken(token);
  const result = await submitProposal(token, {
    commands,
    summary: 'Prepare the race',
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
const createOwnerRacePlan = async (eventId: string, target: string) => {
  const id = randomUUID();
  await owner([{ action: 'racePlan.create', values: { id, eventId, target } }]);
  return id;
};
it('limits the overview to selected in-period planning races and never returns private course data', async () => {
  const { token } = await grantWithRace({ raceIds: [raceId, raceAfterRangeId, pastRaceId] });
  await createOwnerRacePlan(raceId, 'Even effort');
  const overview = await raceOverviewForToken(token, { raceId });
  expect(overview).toMatchObject({
    raceId,
    state: 'upcoming',
    preparation: { target: 'Even effort', course: { distanceMeters: expect.any(Number) } },
    proposals: ['racePlan'],
  });
  expect(overview).not.toHaveProperty('result');
  expect(JSON.stringify(overview)).not.toMatch(
    /PRIVATE_WAYPOINT|recording|longitude|latitude|weatherNote/,
  );
  for (const id of [raceAfterRangeId, pastRaceId, otherRaceId, randomUUID()]) {
    await expect(raceOverviewForToken(token, { raceId: id })).rejects.toMatchObject({
      code: 'forbidden',
    });
  }
  raceAnalysis.enabled = false;
  await expect(raceOverviewForToken(token, { raceId })).rejects.toMatchObject({
    code: 'forbidden',
  });
});

it('uses only pacing from the start as opening effort in the shared overview', async () => {
  const { token } = await grantWithRace({ raceIds: [raceId, otherRaceId] });
  await owner([
    {
      action: 'racePlan.create',
      values: {
        eventId: raceId,
        courseId,
        pacing: [{ fromMeters: 4000, toMeters: 5000, effort: 'Push on the final climb' }],
      },
    },
    { action: 'racePlan.create', values: { eventId: otherRaceId, ...agentWrites(null) } },
  ]);
  const later = await raceOverviewForToken(token, { raceId });
  expect(later.preparation).toMatchObject({
    needsReview: false,
    openingEffort: null,
    pacingWritten: true,
  });
  const start = await raceOverviewForToken(token, { raceId: otherRaceId });
  expect(start.preparation?.openingEffort).toBe('Easy');
});

const addReferences = async () => {
  let expectedRevision = 1;
  for (const reference of courseReferences)
    await upload(gpxFile(reference), {
      raceId,
      expectedRevision: expectedRevision++,
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title: reference.title,
      durationSeconds: null,
      terrain: 3,
    });
};
const setOtherTerrain = async () => {
  const { revision, sections, terrain } = await analysis({ raceId });
  await settings({
    raceId,
    expectedRevision: revision,
    idempotencyKey: randomUUID(),
    terrain: terrain === 5 ? 1 : 5,
    sections: endsOf(sections),
    sectionTerrain: {},
  });
};
const changeTerrain = async () => {
  await setOtherTerrain();
  return (await analysis({ raceId })).estimate!.seconds;
};

it.each([
  ['no race on the grant', {}, raceId, 'forbidden'],
  ['another race on the grant', { raceIds: [otherRaceId] }, raceId, 'forbidden'],
  ['two other races on the grant', { raceIds: [otherRaceId, pastRaceId] }, raceId, 'forbidden'],
  [
    'a race after the proposal dates',
    { raceIds: [raceAfterRangeId] },
    raceAfterRangeId,
    'out_of_scope',
  ],
])('refuses a race plan with %s', async (_label, planning, eventId, code) => {
  const { token } = await grantWithRace(planning);
  await expect(submit(token, [createRacePlan(eventId)])).rejects.toMatchObject({ code });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('hides whether another race has a plan from an agent that proposes one for it', async () => {
  await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
  const { token } = await grantWithRace();
  await expect(submit(token, [createRacePlan(otherRaceId)])).rejects.toMatchObject({
    code: 'forbidden',
  });
  await expect(submit(token, [createRacePlan(randomUUID())])).rejects.toMatchObject({
    code: 'forbidden',
  });
});

it('shares only the plan of the granted race, and no plan without a race', async () => {
  const granted = await createOwnerRacePlan(raceId, 'Finish comfortably');
  await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
  const withRace = await contextForToken((await grantWithRace()).token);
  expect(withRace.context.racePlans?.map((racePlan) => racePlan.id)).toEqual([granted]);
  const withoutRace = await contextForToken((await grantWithRace({})).token);
  expect(withoutRace.context).not.toHaveProperty('racePlans');
});

it('keeps a proposal ready on a grant without a race when a race plan changes', async () => {
  const { token } = await grantWithRace({ allowPhaseChanges: true });
  const submitted = await submit(token, [
    {
      action: 'period.create',
      values: {
        name: 'Winter base',
        role: 'base',
        startDate: '2026-11-02',
        endDate: '2027-01-31',
        weeklyDurationSeconds: {
          firstWeek: { min: 28800, max: 32400 },
          lastWeek: { min: 36000, max: 39600 },
        },
      },
    },
  ]);
  await createOwnerRacePlan(raceId, 'Finish comfortably');
  expect(await reviewProposal(submitted)).toMatchObject({
    applicability: 'ready',
    contextChanges: [],
  });
});

it('refuses updating the plan of a race outside the grant', async () => {
  const otherPlan = await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
  const { token } = await grantWithRace();
  await expect(
    submit(token, [
      { action: 'racePlan.update', id: otherPlan, expectedRevision: 1, values: agentWrites() },
    ]),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
});

it('applies and undoes a race plan together with a phase and a workout', async () => {
  const { token } = await grantWithRace({ raceIds: [raceId], allowPhaseChanges: true });
  const submitted = await submit(token, [
    createRacePlan(),
    {
      action: 'period.create',
      values: {
        name: 'Race build',
        role: 'build',
        startDate: '2027-03-01',
        endDate: '2027-06-13',
        weeklyDurationSeconds: {
          firstWeek: { min: 28800, max: 32400 },
          lastWeek: { min: 36000, max: 39600 },
        },
      },
    },
    {
      action: 'workout.create',
      values: {
        title: 'Long climb',
        sport: 'running',
        schedule: { kind: 'independent', date: '2027-05-15' },
      },
    },
  ]);
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
  const details = await proposalDetails({ id: submitted.id });
  expect(summarizeProposal(details.changes)).toMatchObject({
    from: '2027-03-01',
    to: '2027-06-13',
    added: 3,
  });
  const listed = await readWorkspaceResponse(range);
  expect(listed.proposals.find((proposal) => proposal.id === submitted.id)?.dateBounds).toEqual({
    from: '2027-03-01',
    to: '2027-06-13',
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const saved = await loadWorkspace();
  expect(saved.racePlans).toMatchObject([
    {
      eventId: raceId,
      target: '',
      briefing: agentWrites().briefing,
      writtenFor: { courseId, target: '' },
    },
  ]);
  expect([saved.periods.length, saved.workouts.length]).toEqual([1, 1]);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  const undone = await loadWorkspace();
  expect([undone.racePlans.length, undone.periods.length, undone.workouts.length]).toEqual([
    0, 0, 0,
  ]);
});

it('stores the name an agent gives a pacing section and nothing for a section without one', async () => {
  const { token } = await grantWithRace();
  const pacing = [
    { fromMeters: 0, toMeters: 5000, effort: 'Easy', name: ' Opening stretch ' },
    { fromMeters: 5000, toMeters: 9000, effort: 'Steady' },
  ];
  const submitted = await submit(token, [
    { ...createRacePlan(), values: { ...createRacePlan().values, pacing } },
  ]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [stored] = (await loadWorkspace()).racePlans;
  expect(stored!.pacing).toEqual([
    { fromMeters: 0, toMeters: 5000, effort: 'Easy', name: 'Opening stretch' },
    { fromMeters: 5000, toMeters: 9000, effort: 'Steady' },
  ]);
  expect(stored!.pacing[1]).not.toHaveProperty('name');
  expect((await contextForToken(token)).context.racePlans![0]!.pacing).toEqual(stored!.pacing);
});
it('refuses a pacing section name that is blank or longer than 60 characters', async () => {
  const { token } = await grantWithRace();
  for (const name of ['   ', 'a'.repeat(61)])
    await expect(
      submit(token, [
        {
          ...createRacePlan(),
          values: {
            ...createRacePlan().values,
            pacing: [{ fromMeters: 0, toMeters: 5000, effort: 'Easy', name }],
          },
        },
      ]),
    ).rejects.toThrow();
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
});
it('refuses assumptions, open questions and a briefing over 1500 characters', async () => {
  const { token } = await grantWithRace();
  for (const extra of [
    { assumptions: ['Dry trail'] },
    { openQuestions: ['Poles allowed?'] },
    { briefing: 'a'.repeat(1501) },
  ])
    await expect(
      submit(token, [{ ...createRacePlan(), values: { ...createRacePlan().values, ...extra } }]),
    ).rejects.toThrow();
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
  await submit(token, [
    {
      ...createRacePlan(),
      values: { ...createRacePlan().values, briefing: 'a'.repeat(1500) },
    },
  ]);
});
it('gives a proposal with only a race plan no date bounds', async () => {
  const { token } = await grantWithRace();
  const submitted = await submit(token, [createRacePlan()]);
  const listed = await readWorkspaceResponse(range);
  expect(listed.proposals.find((proposal) => proposal.id === submitted.id)?.dateBounds).toEqual({
    from: null,
    to: null,
  });
  const details = await proposalDetails({ id: submitted.id });
  expect(summarizeProposal(details.changes)).toMatchObject({ from: undefined, to: undefined });
});

it('asks for a new review when the owner edits the plan while a proposal waits', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  expect(await reviewProposal(submitted)).toMatchObject({ applicability: 'ready' });
  await owner([
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: { target: 'Win' } },
  ]);
  const review = await reviewProposal(submitted);
  expect(review.applicability).toBe('conflict');
  expect(review.contextChanges).toMatchObject([{ entity: 'racePlan', id: racePlanId }]);
});

it('keeps the owner target when the proposal is applied, then refuses undo after an owner edit', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([
    {
      revision: 2,
      target: 'Finish comfortably',
      writtenFor: { courseId, target: 'Finish comfortably' },
    },
  ]);
  await owner([
    {
      action: 'racePlan.update',
      id: racePlanId,
      expectedRevision: 2,
      values: { briefing: 'Mine' },
    },
  ]);
  await expect(undoChange({ id: applied.id, idempotencyKey: randomUUID() })).rejects.toThrow();
  expect((await loadWorkspace()).racePlans[0]).toMatchObject({ briefing: 'Mine' });
});

it('undoes a race deletion together with its plan and names the plan in history', async () => {
  await createOwnerRacePlan(raceId, 'Finish comfortably');
  const deleted = await owner([{ action: 'event.delete', id: raceId, expectedRevision: 1 }]);
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
  await undoChange({ id: deleted.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([{ eventId: raceId }]);
  const titles = (await recentChanges()).map((entry) => entry.title);
  expect(titles).toContain('Created race plan: Synthetic mountain race');
});

it('shares the course summary of the granted race without coordinates or file names', async () => {
  await upload(gpxFile({ seconds: 23000 }), {
    raceId,
    expectedRevision: 1,
    idempotencyKey: randomUUID(),
    purpose: 'reference',
    title: 'PRIVATE_EFFORT_TITLE',
    terrain: 3,
    durationSeconds: null,
  });
  const { sections } = await analysis({ raceId });
  await settings({
    raceId,
    expectedRevision: 2,
    idempotencyKey: randomUUID(),
    terrain: 3,
    sections: endsOf(sections),
    sectionTerrain: { [sections[0]!.id]: 5 },
  });
  const { context } = await contextForToken((await grantWithRace()).token);
  expect(context.raceCourses).toHaveLength(1);
  const [raceCourse] = context.raceCourses! as Extract<
    NonNullable<typeof context.raceCourses>[number],
    { courseId: string }
  >[];
  expect(raceCourse).toMatchObject({
    eventId: raceId,
    courseId,
    terrain: 3,
    estimate: null,
    references: [{ terrain: 3, hasGaps: false }],
  });
  expect(raceCourse!.sections[0]).toMatchObject({ fromMeters: 0, terrain: 5 });
  expect(raceCourse!.sections[1]).toMatchObject({ terrain: 3 });
  expect(raceCourse!.estimateReasons.length).toBeGreaterThan(0);
  const shared = JSON.stringify(context.raceCourses);
  for (const hidden of [
    'latitude',
    'longitude',
    'points',
    'filename',
    'synthetic-course',
    'PRIVATE_EFFORT_TITLE',
    'PRIVATE_WAYPOINT',
    'assetId',
  ])
    expect(shared).not.toContain(hidden);
  for (const { id } of sections) expect(shared).not.toContain(id);
});

it('shares no course for a race without one, and no course key without a race', async () => {
  const withoutCourse = await contextForToken(
    (await grantWithRace({ raceIds: [otherRaceId] })).token,
  );
  expect(withoutCourse.context.raceCourses).toEqual([{ eventId: otherRaceId, course: null }]);
  const withoutRace = await contextForToken((await grantWithRace({})).token);
  expect(withoutRace.context).not.toHaveProperty('raceCourses');
});

it.each([
  ['deleted', { action: 'event.delete', id: raceId, expectedRevision: 1 }],
  [
    'turned into a goal',
    { action: 'event.update', id: raceId, expectedRevision: 1, values: { kind: 'goal' } },
  ],
] as const)('shares no course once the race is %s', async (_label, command) => {
  const { token } = await grantWithRace();
  expect((await contextForToken(token)).context.raceCourses).toMatchObject([
    { eventId: raceId, courseId },
  ]);
  await owner([command as CommandInput]);
  expect((await contextForToken(token)).context.raceCourses).toEqual([]);
});

it('refuses a race plan written for a course that is no longer in use', async () => {
  const { token } = await grantWithRace();
  const writtenForOldCourse = createRacePlan();
  courseId = await uploadCourse(1, { km: 30, salt: 'replacement' });
  await expect(submit(token, [writtenForOldCourse])).rejects.toMatchObject({
    code: 'stale_context',
  });
  await expect(
    submit(token, [{ ...writtenForOldCourse, values: { ...agentWrites(null), eventId: raceId } }]),
  ).rejects.toMatchObject({ code: 'stale_context' });
  await submit(token, [createRacePlan()]);
  expect(await connection()`select id from host.proposals`).toHaveLength(1);
});

it('accepts a proposal whose context was read before the course was replaced', async () => {
  const { token } = await grantWithRace();
  const read = await contextForToken(token);
  courseId = await uploadCourse(1, { km: 30, salt: 'replacement' });
  const submitted = await submitProposal(token, {
    commands: [createRacePlan()],
    summary: 'Prepare the race',
    contextDigest: read.contextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(await reviewProposal({ id: submitted.id, digest: submitted.digest })).toMatchObject({
    applicability: 'ready',
  });
});

it('still applies a proposal after its course was replaced, leaving the plan to review', async () => {
  const { token } = await grantWithRace();
  const submitted = await submit(token, [createRacePlan()]);
  const writtenFor = courseId;
  await uploadCourse(1, { km: 30, salt: 'replacement' });
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans[0]!.writtenFor.courseId).toBe(writtenFor);
});

const raceDay = {
  startTime: '07:00',
  finishCutoff: { dayOffset: 0, time: '15:00' },
  stations: [
    {
      id: randomUUID(),
      name: 'Synthetic col',
      distanceMeters: 9000,
      cutoff: { dayOffset: 0, time: '09:15' },
      stopSeconds: 240,
      water: true,
      food: 'bananas',
      dropBag: [{ productId: randomUUID(), servings: 2 }],
      action: 'Refill both bottles',
      source: 'race guide',
      verified: true,
    },
  ],
  nutrition: {
    targets: {
      carbohydrateGramsPerHour: 60,
      fluidMillilitresPerHour: 500,
      sodiumMilligramsPerHour: null,
    },
    schedule: [{ productId: randomUUID(), servings: 1, everyMinutes: 30 }],
    cues: [{ when: 'Long climbs', text: 'Eat on the gentler approach' }],
    daysBefore: '',
    breakfast: 'Oats at 04:00',
    recovery: '',
  },
};

it('keeps the owner race day fields when an agent proposal updates the strategy', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  await owner([
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: raceDay },
  ]);
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
  ]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { revision: 3, briefing: agentWrites().briefing, ...raceDay },
  ]);
});

it('reads a plan stored before race day fields with none of them', async () => {
  await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const written = await contextForToken(token);
  await connection()`update training.records set data = data - 'startTime' - 'finishCutoff' - 'stations' - 'nutrition' - 'gear' where kind = 'racePlan'`;
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { startTime: null, finishCutoff: null, stations: [], nutrition: emptyRaceNutrition, gear: [] },
  ]);
  expect((await contextForToken(token)).contextDigest).toBe(written.contextDigest);
});

it('changes the context of a race grant, not of a grant without a race, when race day fields are saved', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const withRace = (await grantWithRace()).token;
  const withoutRace = (await grantWithRace({})).token;
  const [raceRead, otherRead] = await Promise.all([
    contextForToken(withRace),
    contextForToken(withoutRace),
  ]);
  await owner([
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: raceDay },
  ]);
  expect((await contextForToken(withRace)).contextDigest).not.toBe(raceRead.contextDigest);
  expect((await contextForToken(withoutRace)).contextDigest).toBe(otherRead.contextDigest);
  await expect(
    submitProposal(withRace, {
      commands: [
        { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
      ],
      summary: 'Prepare the race',
      contextDigest: raceRead.contextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
});

const gelId = randomUUID();
const drinkId = randomUUID();
const product = (id: string, name: string) => ({
  id,
  name,
  kind: 'gel',
  carbohydrateGrams: 30,
  fluidMillilitres: null,
  sodiumMilligrams: null,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'comfortable',
});
const setNutrition = (
  products = [product(gelId, 'Synthetic citrus gel'), product(drinkId, 'Synthetic drink mix')],
  expectedRevision: number | null = null,
) =>
  owner([
    {
      action: 'profile.set',
      expectedRevision,
      values: {
        displayName: 'Synthetic owner',
        nutrition: { products, carryCapacityMillilitres: 1000, preferences: '' },
      },
    } as CommandInput,
  ]);
const agentStation = (name: string, distanceMeters: number, values: object = {}) => ({
  name,
  distanceMeters,
  cutoff: null,
  stopSeconds: 300,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  ...values,
});
const agentRaceDay = (stations: object[], schedule: object[] = []) => ({
  startTime: '07:00',
  finishCutoff: { dayOffset: 1, time: '01:30' },
  stations,
  nutrition: {
    ...emptyRaceNutrition,
    targets: { ...emptyRaceNutrition.targets, carbohydrateGramsPerHour: 60 },
    schedule,
  },
});
const logRehearsal = async (eventId: string, date = '2026-11-20') => {
  const workoutId = randomUUID();
  await owner([
    {
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Synthetic long run',
        sport: 'running',
        schedule: { kind: 'independent', date },
      },
    },
  ]);
  await owner([
    {
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: { status: 'completed', performedDate: date, durationSeconds: 9600 },
    },
    {
      action: 'rehearsal.create',
      values: {
        eventId,
        workoutId,
        items: [],
        extraFluidMillilitres: 500,
        stomach: 'comfortable',
        conditions: 'Synthetic conditions',
        lesson: 'Synthetic lesson',
      },
    },
  ]);
};

it.each(['create', 'update'])(
  'keeps new station and gear IDs out of race plan %s retry identity',
  async (operation) => {
    const command =
      operation === 'create'
        ? createRacePlan()
        : {
            action: 'racePlan.update',
            id: await createOwnerRacePlan(raceId, 'Finish comfortably'),
            expectedRevision: 1,
            values: agentWrites(),
          };
    const commands = [
      {
        ...command,
        values: {
          ...command.values,
          stations: [agentStation('Summit', 2300)],
          gear: [{ name: 'Poles', where: 'On me', mandatory: true }],
        },
      },
    ];
    const { token } = await grantWithRace();
    const other = await grantWithRace();
    const first = await submit(token, commands);
    const retry = {
      contextDigest: (await contextForToken(token)).contextDigest,
      commands,
      summary: 'Prepare the race',
      idempotencyKey: randomUUID(),
    };
    await expect(submit(other.token, commands)).rejects.toMatchObject({
      code: 'race_proposal_pending',
    });
    for (const send of [preflightProposal, submitProposal])
      await expect(send(token, { ...retry, replaces: [first.id] })).rejects.toMatchObject({
        code: 'race_proposal_pending',
      });
    await rejectProposal({ id: first.id });
    await expect(submit(token, commands)).rejects.toMatchObject({ code: 'race_proposal_rejected' });
    await expect(
      submitProposal(token, { ...retry, retryRejected: first.id }),
    ).resolves.toMatchObject({ status: 'pending' });
  },
);

it('treats a retained station or packed item and its replacement as different instructions', async () => {
  const id = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const gear = { name: 'Poles', where: 'On me', mandatory: true };
  const itemId = randomUUID(),
    stationId = randomUUID();
  await owner([
    {
      action: 'racePlan.update',
      id,
      expectedRevision: 1,
      values: {
        gear: [{ ...gear, id: itemId, packed: true }],
        stations: [
          { ...agentStation('Summit', 2300), id: stationId, verified: true, source: 'Race guide' },
        ],
      },
    } as CommandInput,
  ]);
  const { token } = await grantWithRace();
  const plan = (keepStation: boolean, keepItem: boolean) => ({
    action: 'racePlan.update',
    id,
    expectedRevision: 2,
    values: {
      courseId,
      stations: [agentStation('Summit', 2300, keepStation ? { id: stationId } : {})],
      gear: [{ ...gear, where: 'In vest', ...(keepItem && { id: itemId }) }],
    },
  });
  const retained = await submit(token, [plan(true, true)]);
  await rejectProposal({ id: retained.id });
  const gearChanged = await submit(token, [plan(true, false)]);
  await rejectProposal({ id: gearChanged.id });
  await expect(submit(token, [plan(false, true)])).resolves.toMatchObject({
    id: expect.any(String),
  });
});

it('reviews refreshed instructions against the authenticated demo grant only', async () => {
  const visitor = async () => {
    const owner = { actor: 'owner' as const, demoSessionHash: digest(randomUUID()) };
    await connection()`insert into host.sessions(token_hash,expires_at) values (${owner.demoSessionHash},now()+interval '1 hour')`;
    const request = await startConnection({ label: 'Demo runner' });
    await approveConnection(
      {
        id: request.id,
        code: request.code,
        label: 'Demo runner',
        version: 2,
        history: null,
        planning: { ...range, raceIds: [raceId], includeRehearsals: true },
        expiresInHours: 1,
      },
      owner,
    );
    return { owner, token: request.token };
  };
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  try {
    const first = await visitor(),
      other = await visitor();
    const commands = [createRacePlan()];
    const original = await submit(first.token, commands);
    await submit(other.token, commands);
    await logRehearsal(raceId);
    expect((await reviewProposal(original, first.owner)).applicability).toBe('review-required');
    await expect(reviewProposal(original, other.owner)).rejects.toMatchObject({ status: 404 });
    const revise = async (token: string) =>
      submitProposal(token, {
        commands,
        contextDigest: (await contextForToken(token)).contextDigest,
        summary: 'Refresh race plan',
        replaces: [original.id],
        idempotencyKey: randomUUID(),
      });
    await expect(revise(other.token)).rejects.toMatchObject({ code: 'invalid_predecessor' });
    await expect(revise(first.token)).resolves.toMatchObject({ status: 'pending' });
    await expect(raceProposalsForToken(first.token, {})).rejects.toMatchObject({ status: 403 });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('applies and undoes aid stations, targets and a food schedule from the agent', async () => {
  await setNutrition();
  const { token } = await grantWithRace();
  const dropBag = [{ productId: gelId, servings: 2 }];
  const submitted = await submit(token, [
    {
      action: 'racePlan.create',
      values: {
        eventId: raceId,
        ...agentWrites(),
        ...agentRaceDay(
          [agentStation('Synthetic start', 0), agentStation('Synthetic hut', 9000, { dropBag })],
          [{ productId: gelId, servings: 1, everyMinutes: 30 }],
        ),
      },
    },
  ]);
  expect((await reviewProposal(submitted)).applicability).toBe('ready');
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [racePlan] = (await loadWorkspace()).racePlans;
  expect(racePlan).toMatchObject({
    startTime: '07:00',
    finishCutoff: { dayOffset: 1, time: '01:30' },
    stations: [
      { name: 'Synthetic start', verified: false, source: '' },
      { name: 'Synthetic hut', verified: false, source: '', dropBag },
    ],
    nutrition: { schedule: [{ productId: gelId, servings: 1, everyMinutes: 30 }] },
  });
  expect(racePlan!.stations.every((station) => /^[0-9a-f-]{36}$/.test(station.id))).toBe(true);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
});

it('applies and undoes a gear checklist from the agent, keeps the ticks of the owner and refuses a tick from the agent', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const headlampId = randomUUID();
  const shoesId = randomUUID();
  await owner([
    {
      action: 'racePlan.update',
      id: racePlanId,
      expectedRevision: 1,
      values: {
        gear: [
          { id: headlampId, name: 'Headlamp', where: 'On me', mandatory: true, packed: true },
          { id: shoesId, name: 'Spare shoes', where: 'Drop bag', mandatory: false, packed: true },
        ],
      },
    },
  ]);
  const { token } = await grantWithRace();
  const written = await contextForToken(token);
  expect(written.context.racePlans?.[0]).toMatchObject({
    gear: [
      { id: headlampId, packed: true },
      { id: shoesId, packed: true },
    ],
  });
  const submitted = await submit(token, [
    {
      action: 'racePlan.update',
      id: racePlanId,
      expectedRevision: 2,
      values: {
        courseId,
        gear: [
          { id: shoesId, name: 'Spare shoes', where: 'Bag', mandatory: false },
          { name: 'Poles', where: 'On me', mandatory: true },
        ],
      },
    },
  ]);
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [racePlan] = (await loadWorkspace()).racePlans;
  expect(racePlan!.gear).toMatchObject([
    { id: shoesId, where: 'Bag', packed: true },
    { name: 'Poles', mandatory: true, packed: false },
  ]);
  expect(racePlan!.gear[1]!.id).toMatch(/^[0-9a-f-]{36}$/);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans[0]!.gear).toMatchObject([
    { id: headlampId, packed: true },
    { id: shoesId, where: 'Drop bag', packed: true },
  ]);
  await expect(
    submit(token, [
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 2,
        values: {
          courseId,
          gear: [{ id: headlampId, name: 'Headlamp', where: '', mandatory: true, packed: false }],
        },
      },
    ]),
  ).rejects.toMatchObject({ issues: [{ code: 'unrecognized_keys', keys: ['packed'] }] });
});

it('creates a plan with gear from the agent, every item unticked and with an id from the server', async () => {
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    {
      action: 'racePlan.create',
      values: {
        eventId: raceId,
        ...agentWrites(),
        gear: [{ name: 'Headlamp', where: 'On me', mandatory: true }],
      },
    },
  ]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [racePlan] = (await loadWorkspace()).racePlans;
  expect(racePlan!.gear).toMatchObject([
    { name: 'Headlamp', where: 'On me', mandatory: true, packed: false },
  ]);
  expect(racePlan!.gear[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
});

it('keeps the owner confirmation unless the agent renames or moves the station', async () => {
  await setNutrition();
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const stationId = randomUUID();
  await owner([
    {
      action: 'racePlan.update',
      id: racePlanId,
      expectedRevision: 1,
      values: {
        stations: [
          {
            ...agentStation('Synthetic hut', 9000),
            id: stationId,
            source: 'race guide',
            verified: true,
          },
        ],
      },
    },
  ]);
  const { token } = await grantWithRace();
  let revision = 2;
  const agentUpdatesStation = async (values: object) => {
    const submitted = await submit(token, [
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: revision++,
        values: {
          courseId,
          stations: [{ ...agentStation('Synthetic hut', 9000), id: stationId, ...values }],
        },
      },
    ]);
    await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
    return (await loadWorkspace()).racePlans[0]!.stations[0];
  };
  expect(await agentUpdatesStation({ stopSeconds: 600 })).toMatchObject({
    stopSeconds: 600,
    verified: true,
    source: 'race guide',
  });
  expect(await agentUpdatesStation({ distanceMeters: 9500 })).toMatchObject({
    verified: false,
    source: 'race guide',
  });
});

it('refuses a drop bag or a food schedule naming a product outside the profile', async () => {
  await setNutrition();
  const { token } = await grantWithRace();
  const unknownProductId = randomUUID();
  const create = (stations: object[], schedule: object[]) => [
    {
      action: 'racePlan.create',
      values: { eventId: raceId, ...agentWrites(), ...agentRaceDay(stations, schedule) },
    },
  ];
  await expect(
    submit(
      token,
      create(
        [
          agentStation('Synthetic hut', 9000, {
            dropBag: [{ productId: unknownProductId, servings: 1 }],
          }),
        ],
        [],
      ),
    ),
  ).rejects.toMatchObject({ code: 'unknown_product' });
  await expect(
    submit(token, create([], [{ productId: unknownProductId, servings: 1, everyMinutes: 30 }])),
  ).rejects.toMatchObject({ code: 'unknown_product' });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('refuses a station confirmed by the agent and a rehearsal written by the agent', async () => {
  const { token } = await grantWithRace();
  const confirmed = [{ ...agentStation('Synthetic hut', 9000), id: randomUUID(), verified: true }];
  await expect(
    submit(token, [
      {
        action: 'racePlan.create',
        values: { eventId: raceId, ...agentWrites(), stations: confirmed },
      },
    ]),
  ).rejects.toMatchObject({ issues: [{ code: 'unrecognized_keys', keys: ['verified'] }] });
  await expect(
    submit(token, [
      {
        action: 'rehearsal.create',
        values: { eventId: raceId, workoutId: randomUUID(), items: [] },
      },
    ]),
  ).rejects.toMatchObject({ issues: [{ code: 'invalid_union' }] });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('refuses a source written by the agent when it updates a station', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const station = {
    ...agentStation('Synthetic hut', 9000),
    id: randomUUID(),
    source: 'race guide',
  };
  await expect(
    submit(token, [
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 1,
        values: { courseId, stations: [station] },
      },
    ]),
  ).rejects.toMatchObject({ issues: [{ code: 'unrecognized_keys', keys: ['source'] }] });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

const updateSchedule = (racePlanId: string, schedule: object[], expectedRevision: number) => [
  {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision,
    values: { courseId, nutrition: { ...emptyRaceNutrition, schedule } },
  },
];
const everyHalfHour = (productId: string) => ({ productId, servings: 1, everyMinutes: 30 });

it('checks the products of a plan update against the profile', async () => {
  await setNutrition();
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  await expect(
    submit(token, updateSchedule(racePlanId, [everyHalfHour(randomUUID())], 1)),
  ).rejects.toMatchObject({ code: 'unknown_product' });
  await expect(
    submit(token, updateSchedule(racePlanId, [everyHalfHour(drinkId)], 1)),
  ).resolves.toBeDefined();
});

it('accepts a product already in the plan that the profile no longer has', async () => {
  await setNutrition();
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  await owner(updateSchedule(racePlanId, [everyHalfHour(gelId)], 1) as CommandInput[]);
  await setNutrition([product(drinkId, 'Synthetic drink mix')], 1);
  const { token } = await grantWithRace();
  await expect(
    submit(token, updateSchedule(racePlanId, [everyHalfHour(gelId), everyHalfHour(drinkId)], 2)),
  ).resolves.toBeDefined();
  await expect(
    submit(token, updateSchedule(racePlanId, [everyHalfHour(randomUUID())], 2)),
  ).rejects.toMatchObject({ code: 'unknown_product' });
});

it('shares the rehearsals of the granted race only, and none without a race', async () => {
  await logRehearsal(raceId);
  await logRehearsal(otherRaceId);
  const withRace = await contextForToken((await grantWithRace()).token);
  expect(withRace.context.rehearsals?.map((rehearsal) => rehearsal.eventId)).toEqual([raceId]);
  expect(withRace.context.rehearsals?.[0]).toMatchObject({
    lesson: '',
    conditions: '',
    stomach: null,
  });
  expect(
    (await contextForToken((await grantWithRace({ includeRehearsals: true })).token)).context,
  ).not.toHaveProperty('rehearsals');
});

it('shares no rehearsals with a race grant approved before rehearsals were shared', async () => {
  await logRehearsal(raceId, '2026-10-20');
  const { token } = await grantWithRace({ raceIds: [raceId] });
  const before = await contextForToken(token);
  expect(before.context).not.toHaveProperty('rehearsals');
  await logRehearsal(raceId, '2026-10-20');
  const after = await contextForToken(token);
  expect(after.context).not.toHaveProperty('rehearsals');
  expect(after.contextDigest).toBe(before.contextDigest);
});

it('keeps the digest of a grant without a race when a rehearsal is logged', async () => {
  const { token } = await grantWithRace({});
  const before = await contextForToken(token);
  await logRehearsal(raceId, '2026-10-20');
  const after = await contextForToken(token);
  expect(after.context).not.toHaveProperty('rehearsals');
  expect(after.contextDigest).toBe(before.contextDigest);
});

it('asks a race grant to read again once a rehearsal is logged', async () => {
  const { token } = await grantWithRace();
  const before = await contextForToken(token);
  const stored = await submit(token, [createRacePlan()]);
  await logRehearsal(raceId);
  await expect(
    submitProposal(token, {
      commands: [createRacePlan()],
      summary: 'Prepare the race',
      contextDigest: before.contextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'stale_context' });
  const review = await reviewProposal(stored);
  expect(review.applicability).toBe('review-required');
  expect(review.contextChanges.map((change) => change.entity)).toContain('rehearsal');
});

const withoutEffortAndWeather = <Plan extends object>(plan: Plan) => {
  const {
    effortPercent: _effortPercent,
    weatherPercent: _weatherPercent,
    weatherNote: _weatherNote,
    ...old
  } = plan as Plan & Record<string, unknown>;
  return old;
};
const assumption = { effortPercent: 8, weatherPercent: 6.5, weatherNote: 'Hot afternoon' };
const setAssumption = (racePlanId: string, expectedRevision: number) =>
  owner([{ action: 'racePlan.update', id: racePlanId, expectedRevision, values: assumption }]);
const storeRecordsAsBeforeAssumption = () =>
  connection()`update training.records set data = data - 'effortPercent' - 'weatherPercent' - 'weatherNote' where kind = 'racePlan'`;
async function storeProposalAsBeforeAssumption(proposal: { id: string }) {
  const [row] =
    await connection()`select commands,changes,context,summary from host.proposals where id = ${proposal.id}`;
  const changes = (
    row!.changes as { entity: string; before: object | null; after: object | null }[]
  ).map((change) =>
    change.entity === 'racePlan'
      ? {
          ...change,
          before: change.before && withoutEffortAndWeather(change.before),
          after: change.after && withoutEffortAndWeather(change.after),
        }
      : change,
  );
  const proposalDigest = digest(
    canonical({
      commands: row!.commands,
      changes,
      contextDigest: (row!.context as { digest: string }).digest,
      summary: row!.summary,
    }),
  );
  await connection()`update host.proposals set changes = ${connection().json(changes as never)}, digest = ${proposalDigest} where id = ${proposal.id}`;
  return { id: proposal.id, digest: proposalDigest };
}

it('keeps the digest of a race grant when a plan stored before the assumption is read', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const written = await contextForToken(token);
  await storeRecordsAsBeforeAssumption();
  expect((await contextForToken(token)).contextDigest).toBe(written.contextDigest);
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { id: racePlanId, effortPercent: 0, weatherPercent: 0, weatherNote: '' },
  ]);
});

it('hides the assumption from the context of a race grant and keeps the digest of a grant without a race', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const withRace = (await grantWithRace()).token;
  const withoutRace = (await grantWithRace({})).token;
  const [raceRead, otherRead] = await Promise.all([
    contextForToken(withRace),
    contextForToken(withoutRace),
  ]);
  await setAssumption(racePlanId, 1);
  const raceAfter = await contextForToken(withRace);
  expect((await contextForToken(withoutRace)).contextDigest).toBe(otherRead.contextDigest);
  const { revision: _before, ...planBefore } = raceRead.context.racePlans![0]!;
  const { revision: _after, ...planAfter } = raceAfter.context.racePlans![0]!;
  expect(planAfter).toEqual(planBefore);
  expect(planAfter).not.toHaveProperty('effortPercent');
  expect(planAfter).not.toHaveProperty('weatherPercent');
  expect(planAfter).not.toHaveProperty('weatherNote');
});

it('keeps the owner assumption when an agent proposal updates the strategy', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  await setAssumption(racePlanId, 1);
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
  ]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { revision: 3, briefing: agentWrites().briefing, ...assumption },
  ]);
});

it('reviews, applies and undoes a proposal stored before the assumption existed', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  await storeRecordsAsBeforeAssumption();
  const stored = await storeProposalAsBeforeAssumption(submitted);
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { effortPercent: 0, weatherPercent: 0, weatherNote: '' },
  ]);
  expect(await reviewProposal(stored)).toMatchObject({
    applicability: 'ready',
    contextChanges: [],
  });
  const applied = await applyProposal({ ...stored, idempotencyKey: randomUUID() });
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([{ revision: 3, briefing: '' }]);
});

it('undoes a change stored before the assumption existed', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [entry] = await connection()`select changes from host.changes where id = ${applied.id}`;
  const changes = (entry!.changes as { before: object | null; after: object | null }[]).map(
    (change) => ({
      ...change,
      before: change.before && withoutEffortAndWeather(change.before),
      after: change.after && withoutEffortAndWeather(change.after),
    }),
  );
  await connection()`update host.changes set changes = ${connection().json(changes as never)} where id = ${applied.id}`;
  await storeRecordsAsBeforeAssumption();
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([{ revision: 3, briefing: '' }]);
});

const withoutGear = <Plan extends object>(plan: Plan) => {
  const { gear: _gear, ...old } = plan as Plan & Record<string, unknown>;
  return old;
};
const storeRecordsAsBeforeGear = () =>
  connection()`update training.records set data = data - 'gear' where kind = 'racePlan'`;
async function storeProposalAsBeforeGear(proposal: { id: string }) {
  const [row] =
    await connection()`select commands,changes,context,summary from host.proposals where id = ${proposal.id}`;
  const changes = (
    row!.changes as { entity: string; before: object | null; after: object | null }[]
  ).map((change) =>
    change.entity === 'racePlan'
      ? {
          ...change,
          before: change.before && withoutGear(change.before),
          after: change.after && withoutGear(change.after),
        }
      : change,
  );
  const context = row!.context as { snapshot: { racePlans: object[] } };
  const snapshot = { ...context.snapshot, racePlans: context.snapshot.racePlans.map(withoutGear) };
  const contextDigest = digest(canonical(snapshot));
  const proposalDigest = digest(
    canonical({
      commands: row!.commands,
      changes,
      contextDigest,
      summary: row!.summary,
    }),
  );
  await connection()`update host.proposals set changes = ${connection().json(changes as never)}, context = ${connection().json({ ...context, snapshot, digest: contextDigest } as never)}, digest = ${proposalDigest} where id = ${proposal.id}`;
  return { id: proposal.id, digest: proposalDigest };
}

it('reviews, applies and undoes a proposal stored before the gear checklist existed', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  await storeRecordsAsBeforeGear();
  const stored = await storeProposalAsBeforeGear(submitted);
  expect((await loadWorkspace()).racePlans).toMatchObject([{ gear: [] }]);
  expect(await reviewProposal(stored)).toMatchObject({
    applicability: 'ready',
    contextChanges: [],
  });
  const applied = await applyProposal({ ...stored, idempotencyKey: randomUUID() });
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { revision: 3, briefing: '', gear: [] },
  ]);
});

it('undoes a change stored before the gear checklist existed', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [entry] = await connection()`select changes from host.changes where id = ${applied.id}`;
  const changes = (entry!.changes as { before: object | null; after: object | null }[]).map(
    (change) => ({
      ...change,
      before: change.before && withoutGear(change.before),
      after: change.after && withoutGear(change.after),
    }),
  );
  await connection()`update host.changes set changes = ${connection().json(changes as never)} where id = ${applied.id}`;
  await storeRecordsAsBeforeGear();
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).racePlans).toMatchObject([
    { revision: 3, briefing: '', gear: [] },
  ]);
});

it('keeps a proposal read after the upgrade ready when the plan holds an assumption', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  await setAssumption(racePlanId, 1);
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
  ]);
  expect(await reviewProposal(submitted)).toMatchObject({
    applicability: 'ready',
    contextChanges: [],
  });
});

it('blocks a waiting proposal when the owner changes the assumption', async () => {
  const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
  const { token } = await grantWithRace();
  const submitted = await submit(token, [
    { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
  ]);
  await setAssumption(racePlanId, 1);
  expect(await reviewProposal(submitted)).toMatchObject({
    applicability: 'conflict',
    contextChanges: [{ entity: 'racePlan', id: racePlanId }],
  });
});

const lessonOf = (kind: 'repeat' | 'change', text: string) => ({ id: randomUUID(), kind, text });
async function reviewRace(
  eventId: string,
  raceDate: string,
  ...lessons: ReturnType<typeof lessonOf>[]
) {
  const id = randomUUID();
  await owner([
    {
      action: 'raceReview.create',
      values: { id, eventId, raceDate, planned: null, explanation: 'Private explanation', lessons },
    },
  ]);
  return id;
}
const editLessons = (id: string, lessons: ReturnType<typeof lessonOf>[]) =>
  owner([{ action: 'raceReview.update', id, expectedRevision: 1, values: { lessons } }]);

it('shares no lessons without the flag, and keeps the digest when a lesson is written', async () => {
  const { token } = await grantWithRace();
  const before = await contextForToken(token);
  await reviewRace(pastRaceId, '2026-08-15', lessonOf('repeat', 'Start at plan pace'));
  const after = await contextForToken(token);
  expect(after.context).not.toHaveProperty('raceLessons');
  expect(after.contextDigest).toBe(before.contextDigest);
});

it('shares the lessons of the other races with the flag, newest race first and nothing else', async () => {
  const older = lessonOf('change', 'Carry more water');
  const newer = lessonOf('repeat', 'Start at plan pace');
  await reviewRace(olderRaceId, '2026-02-07', older);
  await reviewRace(pastRaceId, '2026-08-15', newer);
  const { context } = await contextForToken(
    (await grantWithRace({ raceIds: [raceId], includeRaceLessons: true })).token,
  );
  expect(context.raceLessons).toEqual([
    { ...newer, eventId: pastRaceId, raceTitle: 'Synthetic summer race', raceDate: '2026-08-15' },
    { ...older, eventId: olderRaceId, raceTitle: 'Synthetic winter race', raceDate: '2026-02-07' },
  ]);
  expect(JSON.stringify(context)).not.toContain('Private explanation');
});

it.each([false, true])(
  'future planning with lesson access set to %s cannot read or draft official results',
  async (includeRaceLessons) => {
    const review = await reviewRace(pastRaceId, '2026-08-15', lessonOf('repeat', 'Pace well'));
    await owner([
      {
        action: 'raceReview.update',
        id: review,
        expectedRevision: 1,
        values: { outcome: 'finished', officialSeconds: 6128, satisfaction: 0 },
      },
    ]);
    const { token } = await grantWithRace({ raceIds: [raceId], includeRaceLessons });
    const { context } = await contextForToken(token);
    expect(JSON.stringify(context)).not.toMatch(/officialSeconds|satisfaction|Private explanation/);
    await expect(raceHistoryForToken(token, { raceIds: [pastRaceId] })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      submit(token, [
        {
          action: 'raceResult.patch',
          raceId: pastRaceId,
          source: 'owner',
          values: { officialSeconds: 6129 },
        },
      ]),
    ).rejects.toMatchObject({ status: 403 });
  },
);

it('leaves out the lessons of the granted race itself', async () => {
  await reviewRace(pastRaceId, '2026-08-15', lessonOf('repeat', 'Start at plan pace'));
  const { context } = await contextForToken(
    (await grantWithRace({ raceIds: [pastRaceId], includeRaceLessons: true })).token,
  );
  expect(context.raceLessons).toEqual([]);
});

it('shares an empty list when no other race has lessons, and changes the digest when one is written', async () => {
  const { token } = await grantWithRace({ raceIds: [raceId], includeRaceLessons: true });
  const before = await contextForToken(token);
  expect(before.context.raceLessons).toEqual([]);
  await reviewRace(pastRaceId, '2026-08-15', lessonOf('repeat', 'Start at plan pace'));
  expect((await contextForToken(token)).contextDigest).not.toBe(before.contextDigest);
});

it('puts a stored proposal back in review when a lesson changes, only for a grant with the flag', async () => {
  const reviewId = await reviewRace(
    pastRaceId,
    '2026-08-15',
    lessonOf('repeat', 'Start at plan pace'),
  );
  const withFlag = await grantWithRace({ raceIds: [raceId], includeRaceLessons: true });
  const withoutFlag = await grantWithRace();
  const storedWithFlag = await submit(withFlag.token, [createRacePlan()]);
  await expect(submit(withoutFlag.token, [createRacePlan()])).rejects.toMatchObject({
    code: 'race_proposal_pending',
  });
  const alternative = createRacePlan();
  alternative.values.briefing = 'Ease into the climb by feel.';
  const storedWithoutFlag = await submit(withoutFlag.token, [alternative]);
  expect((await reviewProposal(storedWithFlag)).changedLessonRaces).toBeUndefined();
  expect((await reviewProposal(storedWithFlag)).applicability).toBe('ready');
  await editLessons(reviewId, [lessonOf('change', 'Leave earlier')]);
  const changed = await reviewProposal(storedWithFlag);
  expect(changed.applicability).toBe('review-required');
  expect(changed.contextChanges).toEqual([]);
  expect(changed.changedLessonRaces).toEqual([
    { eventId: pastRaceId, raceTitle: 'Synthetic summer race' },
  ]);
  const unchanged = await reviewProposal(storedWithoutFlag);
  expect(unchanged.applicability).toBe('ready');
  expect(unchanged.changedLessonRaces).toBeUndefined();
});

it('shares the lessons of the ten most recent other races only', async () => {
  const raceIds: string[] = [];
  for (let month = 1; month <= 11; month++) {
    const eventId = randomUUID();
    const date = `2025-${String(month).padStart(2, '0')}-10`;
    await owner([race(eventId, `Synthetic race ${month}`, date)]);
    await reviewRace(eventId, date, lessonOf('repeat', `Lesson ${month}`));
    raceIds.push(eventId);
  }
  const { context } = await contextForToken(
    (await grantWithRace({ raceIds: [raceId], includeRaceLessons: true })).token,
  );
  expect(context.raceLessons?.map((lesson) => lesson.text)).toEqual(
    Array.from({ length: 10 }, (_, index) => `Lesson ${11 - index}`),
  );
});

it('skips races whose review has no lesson when counting the ten', async () => {
  for (let day = 1; day <= 10; day++) {
    const eventId = randomUUID();
    const date = `2026-10-${String(day).padStart(2, '0')}`;
    await owner([race(eventId, `Synthetic race ${day}`, date)]);
    await reviewRace(eventId, date);
  }
  await reviewRace(olderRaceId, '2026-02-07', lessonOf('repeat', 'Carry more water'));
  const { context } = await contextForToken(
    (await grantWithRace({ raceIds: [raceId], includeRaceLessons: true })).token,
  );
  expect(context.raceLessons?.map((lesson) => lesson.text)).toEqual(['Carry more water']);
});

it('removes a deleted lesson from the shared lessons, and an undo brings it back', async () => {
  const kept = lessonOf('repeat', 'Start at plan pace');
  const removed = lessonOf('change', 'Leave earlier');
  const reviewId = await reviewRace(pastRaceId, '2026-08-15', kept, removed);
  const { token } = await grantWithRace({ raceIds: [raceId], includeRaceLessons: true });
  const texts = async () =>
    (await contextForToken(token)).context.raceLessons?.map((lesson) => lesson.text);
  expect(await texts()).toEqual(['Start at plan pace', 'Leave earlier']);
  const deletion = (await owner([
    { action: 'raceReview.update', id: reviewId, expectedRevision: 1, values: { lessons: [kept] } },
  ])) as { id: string };
  expect(await texts()).toEqual(['Start at plan pace']);
  await undoChange({ id: deletion.id, idempotencyKey: randomUUID() });
  expect(await texts()).toEqual(['Start at plan pace', 'Leave earlier']);
});

describe('race scenarios in the context', () => {
  const stationId = randomUUID();
  const assumption = { effortPercent: 8, weatherPercent: 6.5, weatherNote: 'Hot afternoon' };
  const createScenario = async (eventId: string, name: string) => {
    const id = randomUUID();
    await owner([
      {
        action: 'raceScenario.create',
        values: {
          id,
          eventId,
          name,
          ...assumption,
          stops: [{ stationId, stopSeconds: 600 }],
          basedOn: { courseId: null, stations: [{ id: stationId, distanceMeters: 12000 }] },
        },
      },
    ]);
    return id;
  };
  const planWithScenario = async (eventId: string, name: string) => {
    const racePlanId = await createOwnerRacePlan(eventId, 'Finish comfortably');
    await owner([
      { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: assumption },
    ]);
    return { racePlanId, scenarioId: await createScenario(eventId, name) };
  };

  it('shares the effort, weather and scenarios of the granted race with the flag, and of no other race', async () => {
    const { scenarioId } = await planWithScenario(raceId, 'Hot day');
    await planWithScenario(otherRaceId, 'Spring plan B');
    const { context } = await contextForToken(
      (await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true })).token,
    );
    expect(context.racePlans).toMatchObject([{ eventId: raceId, ...assumption }]);
    expect(context.raceScenarios).toMatchObject([
      { id: scenarioId, eventId: raceId, name: 'Hot day', ...assumption },
    ]);
  });

  it('shares neither the weather nor any scenario without the flag, and the digest ignores them', async () => {
    const { token } = await grantWithRace({ raceIds: [raceId] });
    await planWithScenario(raceId, 'Hot day');
    const before = await contextForToken(token);
    await createScenario(raceId, 'Longer stops');
    const after = await contextForToken(token);
    expect(after.context).not.toHaveProperty('raceScenarios');
    expect(JSON.stringify(after.context)).not.toContain('Hot afternoon');
    expect(after.contextDigest).toBe(before.contextDigest);
  });

  it('records the flag on the grant and refuses it for a connection without a race', async () => {
    await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true });
    const [grant] = await connection()`select scope from host.grants`;
    expect(grant!.scope).toMatchObject({ planning: { allowRaceScenarios: true } });
    await expect(grantWithRace({ allowRaceScenarios: true })).rejects.toThrow();
    expect(await connection()`select id from host.grants`).toHaveLength(1);
  });

  it('puts a stored proposal back in review when a scenario changes, only for a grant with the flag', async () => {
    const { racePlanId, scenarioId } = await planWithScenario(raceId, 'Hot day');
    const withFlag = await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true });
    const withoutFlag = await grantWithRace({ raceIds: [raceId] });
    const update = [
      { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
    ];
    const storedWithFlag = await submit(withFlag.token, update);
    await expect(submit(withoutFlag.token, update)).rejects.toMatchObject({
      code: 'race_proposal_pending',
    });
    const alternative = structuredClone(update);
    alternative[0]!.values.briefing = 'Start steadily and reassess at the summit.';
    const storedWithoutFlag = await submit(withoutFlag.token, alternative);
    expect((await reviewProposal(storedWithFlag)).applicability).toBe('ready');
    await owner([
      {
        action: 'raceScenario.update',
        id: scenarioId,
        expectedRevision: 1,
        values: { effortPercent: 12 },
      },
    ]);
    const changed = await reviewProposal(storedWithFlag);
    expect(changed.applicability).toBe('review-required');
    expect(changed.contextChanges.map((change) => change.entity)).toEqual(['raceScenario']);
    expect((await reviewProposal(storedWithoutFlag)).applicability).toBe('ready');
  });

  it.each([
    [
      'the course estimate',
      true,
      async () => {
        await changeTerrain();
      },
    ],
    ['the terrain of a course without an estimate', false, setOtherTerrain],
    [
      'the course',
      false,
      async () => {
        await uploadCourse((await analysis({ raceId })).revision, { km: 30, salt: 'replacement' });
      },
    ],
  ])(
    'changes the digest of a read when %s changes, only for a grant with the flag',
    async (_label, withReferences, change) => {
      if (withReferences) await addReferences();
      const withFlag = await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true });
      const withoutFlag = await grantWithRace({ raceIds: [raceId] });
      const readWithFlag = await contextForToken(withFlag.token);
      const readWithoutFlag = await contextForToken(withoutFlag.token);
      expect((await contextForToken(withFlag.token)).contextDigest).toBe(
        readWithFlag.contextDigest,
      );
      await change();
      expect((await contextForToken(withFlag.token)).contextDigest).not.toBe(
        readWithFlag.contextDigest,
      );
      expect((await contextForToken(withoutFlag.token)).contextDigest).toBe(
        readWithoutFlag.contextDigest,
      );
    },
  );

  it.each([
    ['the course estimate', true],
    ['the terrain of a course without an estimate', false],
  ])(
    'refuses a proposal when %s changed after the context was read, only for a grant with the flag',
    async (_label, withReferences) => {
      if (withReferences) await addReferences();
      const racePlanId = await createOwnerRacePlan(raceId, 'Finish comfortably');
      const withFlag = await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true });
      const withoutFlag = await grantWithRace({ raceIds: [raceId] });
      const readWithFlag = await contextForToken(withFlag.token);
      const readWithoutFlag = await contextForToken(withoutFlag.token);
      await setOtherTerrain();
      const racePlanUpdate = (read: { contextDigest: string }) => ({
        commands: [
          { action: 'racePlan.update', id: racePlanId, expectedRevision: 1, values: agentWrites() },
        ],
        summary: 'Prepare the race',
        contextDigest: read.contextDigest,
        idempotencyKey: randomUUID(),
      });
      await expect(
        submitProposal(withFlag.token, racePlanUpdate(readWithFlag)),
      ).rejects.toMatchObject({ code: 'stale_context' });
      expect(await connection()`select id from host.proposals`).toHaveLength(0);
      await submitProposal(withoutFlag.token, racePlanUpdate(readWithoutFlag));
      expect(await connection()`select id from host.proposals`).toHaveLength(1);
    },
  );

  it('allows distant races but refuses past or missing races when sharing scenarios', async () => {
    const farRaceId = randomUUID();
    await owner([race(farRaceId, 'Synthetic far race', '2028-01-15')]);
    for (const raceIds of [[pastRaceId], [raceId, pastRaceId], [randomUUID()]])
      await expect(grantWithRace({ raceIds, allowRaceScenarios: true })).rejects.toMatchObject({
        code: 'invalid_race',
      });
    expect(await connection()`select id from host.grants`).toHaveLength(0);
    await grantWithRace({ raceIds: [raceId, otherRaceId], allowRaceScenarios: true });
    await grantWithRace({ raceIds: [pastRaceId] });
    await grantWithRace({ raceIds: [farRaceId], allowRaceScenarios: true });
    expect(await connection()`select id from host.grants`).toHaveLength(3);
  });

  it('refuses a proposal written before a scenario was added', async () => {
    const { racePlanId } = await planWithScenario(raceId, 'Hot day');
    const { token } = await grantWithRace({ raceIds: [raceId], allowRaceScenarios: true });
    const before = await contextForToken(token);
    await createScenario(raceId, 'Longer stops');
    await expect(
      submitProposal(token, {
        commands: [
          { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
        ],
        summary: 'Prepare the race',
        contextDigest: before.contextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'stale_context' });
  });
});

describe('race scenario drafts', () => {
  const huts = [
    { id: randomUUID(), ...agentStation('Synthetic hut', 9000) },
    { id: randomUUID(), ...agentStation('Synthetic lake', 20000) },
  ];
  const withScenarios = { raceIds: [raceId], allowRaceScenarios: true };
  const draft = (values: object = {}) => ({
    action: 'raceScenario.create',
    values: {
      eventId: raceId,
      courseId,
      name: 'Hot afternoon, longer stops',
      effortPercent: 4,
      weatherPercent: 8,
      weatherNote: 'Heat from noon',
      weatherSource: {
        name: 'Synthetic forecast',
        readAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
      stops: [{ stationId: huts[0]!.id, stopSeconds: 600 }],
      ...values,
    },
  });
  const planWithStations = async (eventId = raceId) => {
    const racePlanId = await createOwnerRacePlan(eventId, 'Finish comfortably');
    await owner([
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 1,
        values: { courseId: eventId === raceId ? courseId : null, stations: huts },
      },
    ]);
    return racePlanId;
  };
  const ownerScenario = (name: string): CommandInput => ({
    action: 'raceScenario.create' as const,
    values: {
      eventId: raceId,
      name,
      effortPercent: 0,
      weatherPercent: 0,
      weatherNote: '',
      stops: [],
      basedOn: { courseId, stations: [] },
    },
  });

  it('stores the scenario an owner would save: every stop of the plan, and what it was made from', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    const [proposal] = await connection()`select commands from host.proposals`;
    expect(proposal!.commands).toMatchObject([
      {
        action: 'raceScenario.create',
        values: {
          eventId: raceId,
          stops: [
            { stationId: huts[0]!.id, stopSeconds: 600 },
            { stationId: huts[1]!.id, stopSeconds: 300 },
          ],
          basedOn: {
            courseId,
            stations: [
              { id: huts[0]!.id, distanceMeters: 9000, stopSeconds: 300 },
              { id: huts[1]!.id, distanceMeters: 20000, stopSeconds: 300 },
            ],
            effortPercent: 0,
            weatherPercent: 0,
          },
        },
      },
    ]);
    expect(
      (proposal!.commands as { values: { basedOn: { courseEstimate: { seconds: number } } } }[])[0]!
        .values.basedOn.courseEstimate.seconds,
    ).toBeGreaterThan(0);
    expect((await reviewProposal(submitted)).applicability).toBe('ready');
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
    const applied = await applyReviewed(submitted);
    expect((await loadWorkspace()).raceScenarios).toMatchObject([
      {
        eventId: raceId,
        name: 'Hot afternoon, longer stops',
        effortPercent: 4,
        weatherPercent: 8,
        weatherNote: 'Heat from noon',
        weatherSource: { name: 'Synthetic forecast' },
        stops: [
          { stationId: huts[0]!.id, stopSeconds: 600 },
          { stationId: huts[1]!.id, stopSeconds: 300 },
        ],
      },
    ]);
    await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
  });

  it('saves the plan as it is: a draft never changes effort, weather or stops of the plan', async () => {
    await planWithStations();
    const planBefore = (await loadWorkspace()).racePlans[0]!;
    const submitted = await submit((await grantWithRace(withScenarios)).token, [draft()]);
    await applyReviewed(submitted);
    expect((await loadWorkspace()).racePlans[0]).toEqual(planBefore);
  });

  it('applies a draft only with the digest of its review, and a proposal without a draft without one', async () => {
    await planWithStations();
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const planChange = await planChangeOfOtherRace();
    const withDraft = await submit(token, [draft()]);
    const withoutDraft = await submit(token, [planChange]);
    await expect(
      applyProposal({ ...withDraft, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
    await applyProposal({ ...withoutDraft, idempotencyKey: randomUUID() });
    await applyReviewed(withDraft);
    expect((await loadWorkspace()).raceScenarios).toHaveLength(1);
  });

  it('saves a scenario for the race without a course when the draft says so', async () => {
    await planWithStations(otherRaceId);
    const { token } = await grantWithRace({ raceIds: [otherRaceId], allowRaceScenarios: true });
    await submit(token, [draft({ eventId: otherRaceId, courseId: null, stops: [] })]);
    const [proposal] = await connection()`select commands from host.proposals`;
    expect(proposal!.commands).toMatchObject([
      {
        values: {
          basedOn: { courseId: null, courseEstimate: null },
          stops: [
            { stationId: huts[0]!.id, stopSeconds: 300 },
            { stationId: huts[1]!.id, stopSeconds: 300 },
          ],
        },
      },
    ]);
  });

  it('tells the assistant to ask for a new connection when the grant does not share race scenarios', async () => {
    await planWithStations();
    const { token } = await grantWithRace({ raceIds: [raceId] });
    await expect(submit(token, [draft()])).rejects.toMatchObject({
      code: 'forbidden',
      message: expect.stringContaining('Approve a new connection with this race selected'),
    });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });

  it.each([
    ['a grant without the flag', { raceIds: [raceId] }, {}, 'forbidden'],
    [
      'a race that is not on the grant',
      { raceIds: [otherRaceId], allowRaceScenarios: true },
      {},
      'forbidden',
    ],
    ['a course that changed', withScenarios, { courseId: null }, 'stale_context'],
    [
      'a stop at a station the plan does not have',
      withScenarios,
      { stops: [{ stationId: randomUUID(), stopSeconds: 60 }] },
      'unknown_station',
    ],
    [
      'a forecast read in the future',
      withScenarios,
      {
        weatherSource: {
          name: 'Synthetic forecast',
          readAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      },
      'invalid_weather_source',
    ],
  ])('refuses a draft with %s', async (_label, planning, values, code) => {
    await planWithStations();
    const { token } = await grantWithRace(planning);
    await expect(submit(token, [draft(values)])).rejects.toMatchObject({ code });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });

  it('accepts a forecast read a few minutes ahead of this server clock', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    await submit(token, [
      draft({
        weatherSource: {
          name: 'Synthetic forecast',
          readAt: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
        },
      }),
    ]);
    expect(await connection()`select id from host.proposals`).toHaveLength(1);
  });

  const courseEstimateSecondsOf = (commands: unknown) =>
    (commands as { values: { basedOn: { courseEstimate: { seconds: number } } } }[])[0]!.values
      .basedOn.courseEstimate.seconds;

  it('refuses a draft when the terrain changed after the assistant read the context, and takes it after a new read', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const read = await contextForToken(token);
    const estimateAtRead = (await analysis({ raceId })).estimate!.seconds;
    const estimateAfterChange = await changeTerrain();
    expect(estimateAfterChange).not.toBe(estimateAtRead);
    const draftRead = (contextDigest: string) => ({
      commands: [draft()],
      summary: 'Prepare the race',
      contextDigest,
      idempotencyKey: randomUUID(),
    });
    await expect(submitProposal(token, draftRead(read.contextDigest))).rejects.toMatchObject({
      code: 'stale_context',
    });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
    await submitProposal(token, draftRead((await contextForToken(token)).contextDigest));
    const [proposal] = await connection()`select commands from host.proposals`;
    expect(courseEstimateSecondsOf(proposal!.commands)).toBe(estimateAfterChange);
  });

  it('applies a draft after the terrain changed only with the digest of a review made after the change', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    const [proposal] = await connection()`select commands from host.proposals`;
    const estimateAtSubmission = courseEstimateSecondsOf(proposal!.commands);
    const reviewedBeforeChange = await reviewProposal(submitted);
    expect(await changeTerrain()).not.toBe(estimateAtSubmission);
    for (const staleDigest of [undefined, reviewedBeforeChange.currentContextDigest])
      await expect(
        applyProposal({
          ...submitted,
          idempotencyKey: randomUUID(),
          reviewedContextDigest: staleDigest,
        }),
      ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
    const reviewedAfterChange = await reviewProposal(submitted);
    expect(reviewedAfterChange.applicability).toBe('ready');
    await applyProposal({
      ...submitted,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: reviewedAfterChange.currentContextDigest,
    });
    const { raceScenarios, racePlans } = await loadWorkspace();
    expect(raceScenarios).toHaveLength(1);
    const { estimate } = await analysis({ raceId });
    expect(raceScenarios[0]!.basedOn.courseEstimate!.seconds).toBe(estimateAtSubmission);
    expect(
      scenarioOutdatedReasons(racePlans[0]!, courseId, estimate, raceScenarios[0]!, 'metric'),
    ).toEqual(['The course estimate changed.']);
  });

  it('applies a draft after the course was replaced and saves it with the course it was written for', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    const courseAtSubmission = courseId;
    courseId = await uploadCourse(1, { km: 30, salt: 'replacement' });
    const reviewed = await reviewProposal(submitted);
    expect(reviewed.applicability).toBe('ready');
    await applyProposal({
      ...submitted,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: reviewed.currentContextDigest,
    });
    const { raceScenarios, racePlans } = await loadWorkspace();
    expect(raceScenarios).toHaveLength(1);
    expect(raceScenarios[0]!.basedOn.courseId).toBe(courseAtSubmission);
    const { estimate } = await analysis({ raceId });
    expect(
      scenarioOutdatedReasons(racePlans[0]!, courseId, estimate, raceScenarios[0]!, 'metric'),
    ).toEqual(['The course changed.']);
  });

  it('reviews and applies a pending draft saved with the course id and estimate as its course baseline', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    const [stored] = await connection()<
      {
        context: { snapshot: object; requirements?: object };
        commands: { values: { basedOn: { courseEstimate: object } } }[];
        changes: unknown;
        summary: string;
      }[]
    >`select context,commands,changes,summary from host.proposals where id=${submitted.id}`;
    const snapshot = {
      ...stored!.context.snapshot,
      raceCourseBaselines: [
        {
          eventId: raceId,
          courseId,
          courseEstimate: stored!.commands[0]!.values.basedOn.courseEstimate,
        },
      ],
    };
    const contextDigest = digest(canonical(snapshot));
    const proposalDigest = digest(
      canonical({
        ...('requirements' in stored!.context
          ? { requirements: stored!.context.requirements }
          : {}),
        commands: stored!.commands,
        changes: stored!.changes,
        contextDigest,
        summary: stored!.summary,
      }),
    );
    await connection()`update host.proposals set digest=${proposalDigest},context=${connection().json({ ...stored!.context, digest: contextDigest, snapshot } as never)} where id=${submitted.id}`;
    const pending = { id: submitted.id, digest: proposalDigest };
    const reviewed = await reviewProposal(pending);
    expect(reviewed.applicability).toBe('ready');
    await applyProposal({
      ...pending,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: reviewed.currentContextDigest,
    });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(1);
  });

  it('refuses a draft for a race without a saved plan', async () => {
    const { token } = await grantWithRace(withScenarios);
    await expect(submit(token, [draft()])).rejects.toMatchObject({ code: 'no_race_plan' });
  });

  it('refuses a draft in the same proposal as a change to the plan of that race', async () => {
    const racePlanId = await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    await expect(
      submit(token, [
        draft(),
        { action: 'racePlan.update', id: racePlanId, expectedRevision: 2, values: agentWrites() },
      ]),
    ).rejects.toMatchObject({ code: 'scenario_with_plan_change' });
    await expect(submit(token, [createRacePlan(), draft()])).rejects.toMatchObject({
      code: 'scenario_with_plan_change',
    });
  });

  it('lets a draft for one race go with a change to the plan of another granted race', async () => {
    await planWithStations();
    const otherPlanId = await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    await submit(token, [
      draft(),
      {
        action: 'racePlan.update',
        id: otherPlanId,
        expectedRevision: 1,
        values: { ...agentWrites(null) },
      },
    ]);
    expect(await connection()`select id from host.proposals`).toHaveLength(1);
  });

  it('accepts three drafts for a race in one proposal and refuses a fourth', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const named = (name: string) => draft({ name });
    await submit(token, [named('One'), named('Two'), named('Three')]);
    await expect(
      submit(token, [named('One'), named('Two'), named('Three'), named('Four')]),
    ).rejects.toMatchObject({ code: 'too_many_scenarios' });
  });

  it('counts the drafts of each race apart', async () => {
    await planWithStations();
    await planWithStations(otherRaceId);
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const named = (eventId: string, name: string) =>
      draft({ eventId, name, courseId: eventId === raceId ? courseId : null, stops: [] });
    await submit(token, [
      named(raceId, 'One'),
      named(raceId, 'Two'),
      named(raceId, 'Three'),
      named(otherRaceId, 'One'),
    ]);
    expect(await connection()`select id from host.proposals`).toHaveLength(1);
  });

  it('keeps the limit of four scenarios per race, the owner saved ones included', async () => {
    await planWithStations();
    await owner([ownerScenario('Owner one'), ownerScenario('Owner two')]);
    const { token } = await grantWithRace(withScenarios);
    await expect(
      submit(token, [draft({ name: 'One' }), draft({ name: 'Two' }), draft({ name: 'Three' })]),
    ).rejects.toMatchObject({ code: 'RACE_SCENARIO_LIMIT' });
    await submit(token, [draft({ name: 'One' }), draft({ name: 'Two' })]);
  });

  it('refuses a draft for a race outside the proposal dates', async () => {
    await createOwnerRacePlan(raceAfterRangeId, 'Under 5 hours');
    const { token } = await grantWithRace({
      raceIds: [raceAfterRangeId],
      allowRaceScenarios: true,
    });
    await expect(
      submit(token, [draft({ eventId: raceAfterRangeId, courseId: null, stops: [] })]),
    ).rejects.toMatchObject({ code: 'out_of_scope' });
  });

  it('refuses to apply a draft once the owner removes the flag by revoking the grant', async () => {
    await planWithStations();
    const { token, grant } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    await connection()`update host.grants set revoked=true where id=${grant.id}`;
    expect((await reviewProposal(submitted)).applicability).toBe('revoked');
  });

  it('puts a stored draft back in review when the plan changes after it was written', async () => {
    const racePlanId = await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    await owner([
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 2,
        values: { stations: [{ ...huts[0]!, stopSeconds: 900 }, huts[1]!] },
      },
    ]);
    expect((await reviewProposal(submitted)).applicability).toBe('review-required');
  });

  it('shows the outcome of a draft in the review, computed from the course and the plan', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const review = await reviewProposal(await submit(token, [draft()]));
    expect(review.raceScenarioOutcomes).toMatchObject([
      {
        name: 'Hot afternoon, longer stops',
        assumption: expect.stringMatching(/Effort \+4\s?%.*weather \+8\s?%/),
        weatherSource: expect.stringContaining('Weather from Synthetic forecast'),
        outdatedReasons: [],
        rows: expect.arrayContaining([
          { label: 'Expected finish', plan: expect.anything(), draft: expect.anything() },
        ]),
      },
    ]);
    const [{ reasons }] = review.raceScenarioOutcomes!;
    expect(reasons.join(' ')).toContain('Moving time +');
    expect(reasons.join(' ')).toContain('Synthetic hut 10 min');
  });

  const planChangeOfOtherRace = async () => ({
    action: 'racePlan.update',
    id: await createOwnerRacePlan(otherRaceId, 'Under 3 hours'),
    expectedRevision: 1,
    values: { ...agentWrites(null) },
  });

  it('shows no outcome for a proposal without a draft', async () => {
    await planWithStations();
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const review = await reviewProposal(await submit(token, [await planChangeOfOtherRace()]));
    expect(review.raceScenarioOutcomes).toBeUndefined();
  });

  it('shows an outcome per draft, each with its own name', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const review = await reviewProposal(
      await submit(token, [draft({ name: 'Cool morning' }), draft({ name: 'Hot afternoon' })]),
    );
    expect(review.raceScenarioOutcomes?.map((outcome) => outcome.name)).toEqual([
      'Cool morning',
      'Hot afternoon',
    ]);
  });

  it('marks a draft outdated in the review when the plan changed after it was written, and still lets it apply', async () => {
    const racePlanId = await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    await owner([
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 2,
        values: { stations: [{ ...huts[0]!, stopSeconds: 900 }, huts[1]!] },
      },
    ]);
    const review = await reviewProposal(submitted);
    expect(review.raceScenarioOutcomes![0]!.outdatedReasons).toEqual([
      'The stop at Synthetic hut changed.',
    ]);
    await applyProposal({
      ...submitted,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: review.currentContextDigest!,
    });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(1);
  });

  it('gives the outcome of a draft when the assistant checks the proposal before sending it', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const context = await contextForToken(token);
    const checked = await preflightProposal(token, {
      commands: [draft()],
      summary: 'Prepare the race',
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
    });
    expect(checked).toMatchObject({
      status: 'checked',
      raceScenarioOutcomes: [{ name: 'Hot afternoon, longer stops', outdatedReasons: [] }],
    });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });

  it('gives no outcome when the assistant checks a proposal without a draft', async () => {
    await planWithStations();
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const planChange = await planChangeOfOtherRace();
    const context = await contextForToken(token);
    const checked = await preflightProposal(token, {
      commands: [planChange],
      summary: 'Prepare the race',
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
    });
    expect(checked).not.toHaveProperty('raceScenarioOutcomes');
  });

  it('tells which race each outcome is for when two drafts share a name', async () => {
    await planWithStations();
    await planWithStations(otherRaceId);
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const review = await reviewProposal(
      await submit(token, [
        draft({ name: 'Hot afternoon' }),
        draft({ eventId: otherRaceId, courseId: null, name: 'Hot afternoon' }),
      ]),
    );
    expect(review.raceScenarioOutcomes).toMatchObject([
      {
        name: 'Hot afternoon',
        eventId: raceId,
        raceTitle: 'Synthetic mountain race',
        raceDate: '2027-06-20',
      },
      {
        name: 'Hot afternoon',
        eventId: otherRaceId,
        raceTitle: 'Synthetic spring race',
        raceDate: '2027-04-04',
      },
    ]);
  });

  it('keeps the same review digest while the course is unchanged', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    expect((await reviewProposal(submitted)).currentContextDigest).toBe(
      (await reviewProposal(submitted)).currentContextDigest,
    );
  });

  it('asks for a new review when the course estimate changes between the review and the apply', async () => {
    await planWithStations();
    await addReferences();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    const reviewed = await reviewProposal(submitted);
    await changeTerrain();
    await expect(
      applyProposal({
        ...submitted,
        idempotencyKey: randomUUID(),
        reviewedContextDigest: reviewed.currentContextDigest!,
      }),
    ).rejects.toMatchObject({ code: 'stale_context', status: 409 });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
    const reviewedAgain = await reviewProposal(submitted);
    expect(reviewedAgain.currentContextDigest).not.toBe(reviewed.currentContextDigest);
    expect(reviewedAgain.raceScenarioOutcomes![0]!.outdatedReasons).toEqual([
      'The course estimate changed.',
    ]);
    await applyProposal({
      ...submitted,
      idempotencyKey: randomUUID(),
      reviewedContextDigest: reviewedAgain.currentContextDigest!,
    });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(1);
  });

  it('refuses a draft and the check of a draft while Race analysis is off', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    raceAnalysis.enabled = false;
    const context = await contextForToken(token);
    const submission = {
      commands: [draft({ courseId: null })],
      summary: 'Prepare the race',
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
    };
    await expect(preflightProposal(token, submission)).rejects.toMatchObject({
      code: 'race_analysis_unavailable',
      status: 409,
    });
    await expect(submitProposal(token, submission)).rejects.toMatchObject({
      code: 'race_analysis_unavailable',
      status: 409,
    });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });

  it('blocks a stored draft while Race analysis is off, and lets it apply once it is on again', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    raceAnalysis.enabled = false;
    const review = await reviewProposal(submitted);
    expect(review).toMatchObject({
      applicability: 'conflict',
      conflicts: [{ code: 'race_analysis_unavailable', status: 409 }],
    });
    expect(review.raceScenarioOutcomes).toBeUndefined();
    await expect(
      applyProposal({ ...submitted, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'race_analysis_unavailable' });
    expect((await loadWorkspace()).raceScenarios).toHaveLength(0);
    raceAnalysis.enabled = true;
    expect((await reviewProposal(submitted)).applicability).toBe('ready');
    await applyReviewed(submitted);
    expect((await loadWorkspace()).raceScenarios).toHaveLength(1);
  });

  it('keeps a proposal without a draft ready while Race analysis is off', async () => {
    await planWithStations();
    const { token } = await grantWithRace({
      raceIds: [raceId, otherRaceId],
      allowRaceScenarios: true,
    });
    const submitted = await submit(token, [await planChangeOfOtherRace()]);
    raceAnalysis.enabled = false;
    expect((await reviewProposal(submitted)).applicability).toBe('ready');
  });

  it('reads a saved draft back in the context with its weather source', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const submitted = await submit(token, [draft()]);
    await applyReviewed(submitted);
    const { context } = await contextForToken(token);
    expect(context.raceScenarios).toMatchObject([
      { name: 'Hot afternoon, longer stops', weatherSource: { name: 'Synthetic forecast' } },
    ]);
  });

  it.each(['raceScenario.update', 'raceScenario.delete'])(
    'refuses %s from an assistant',
    async (action) => {
      await planWithStations();
      const { token } = await grantWithRace(withScenarios);
      await expect(
        submit(token, [{ action, id: randomUUID(), expectedRevision: 1, values: { name: 'x' } }]),
      ).rejects.toThrow();
    },
  );

  it('refuses a draft that carries what only the server writes', async () => {
    await planWithStations();
    const { token } = await grantWithRace(withScenarios);
    const { values } = draft();
    await expect(
      submit(token, [
        {
          action: 'raceScenario.create',
          values: { ...values, basedOn: { courseId, stations: [] } },
        },
      ]),
    ).rejects.toThrow();
  });
});

describe('a connection for several races', () => {
  const bothRaces = { raceIds: [raceId, otherRaceId], includeRehearsals: true };
  const uploadCourseOfOtherRace = async () => {
    const uploaded = await upload(gpxFile({ km: 30, salt: 'other race' }), {
      raceId: otherRaceId,
      expectedRevision: 0,
      idempotencyKey: randomUUID(),
      purpose: 'course',
    });
    return uploaded.assetId!;
  };

  it('shares the plans and rehearsals of every granted race and its courses by race date, and nothing of any other race', async () => {
    await createOwnerRacePlan(raceId, 'Finish comfortably');
    await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
    await createOwnerRacePlan(raceAfterRangeId, 'Under 5 hours');
    for (const eventId of [raceId, otherRaceId, raceAfterRangeId]) await logRehearsal(eventId);
    const { context } = await contextForToken((await grantWithRace(bothRaces)).token);
    expect(context.racePlans?.map((plan) => plan.eventId).sort()).toEqual(
      [raceId, otherRaceId].sort(),
    );
    expect(context.rehearsals?.map((rehearsal) => rehearsal.eventId).sort()).toEqual(
      [raceId, otherRaceId].sort(),
    );
    expect(context.raceCourses).toMatchObject([
      { eventId: otherRaceId, course: null },
      { eventId: raceId, courseId },
    ]);
  });

  it('accepts a race plan for each granted race in one proposal, written for the course of its own race', async () => {
    const { token } = await grantWithRace(bothRaces);
    await submit(token, [createRacePlan(raceId), createRacePlan(otherRaceId)]);
    expect(await connection()`select id from host.proposals`).toHaveLength(1);
  });

  it('refuses a race plan written for the course of another granted race', async () => {
    const { token } = await grantWithRace(bothRaces);
    await expect(
      submit(token, [
        createRacePlan(raceId),
        { ...createRacePlan(otherRaceId), values: { eventId: otherRaceId, ...agentWrites() } },
      ]),
    ).rejects.toMatchObject({ code: 'stale_context' });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });

  it('refuses a race plan update written for the course of another granted race', async () => {
    const racePlanId = await createOwnerRacePlan(otherRaceId, 'Under 3 hours');
    const { token } = await grantWithRace(bothRaces);
    const update = (writtenForCourseId: string | null) => ({
      action: 'racePlan.update',
      id: racePlanId,
      expectedRevision: 1,
      values: agentWrites(writtenForCourseId),
    });
    await expect(submit(token, [update(courseId)])).rejects.toMatchObject({
      code: 'stale_context',
    });
    await submit(token, [update(null)]);
    expect(await connection()`select id from host.proposals`).toHaveLength(1);
  });

  it('refuses the race plan of a race whose course was added since the context was read', async () => {
    const { token } = await grantWithRace(bothRaces);
    const read = await contextForToken(token);
    const courseOfOtherRace = await uploadCourseOfOtherRace();
    const submitted = (writtenForCourseId: string | null) =>
      submitProposal(token, {
        commands: [
          {
            action: 'racePlan.create',
            values: { eventId: otherRaceId, ...agentWrites(writtenForCourseId) },
          },
        ],
        summary: 'Prepare the race',
        contextDigest: read.contextDigest,
        idempotencyKey: randomUUID(),
      });
    await expect(submitted(null)).rejects.toMatchObject({ code: 'stale_context' });
    await expect(submitted(courseOfOtherRace)).resolves.toMatchObject({ status: 'pending' });
  });
});

it('allows status for selected planning races alone and rechecks scope and plugin availability', async () => {
  const { token, grant } = await createGrant({
    version: 2,
    label: 'Private plan',
    raceProposalStatus: true,
    history: null,
    planning: { ...range, includeNotes: false, raceIds: [raceId] },
  });
  const { id } = await submit(token, [createRacePlan()]);
  expect((await raceProposalsForToken(token, { raceId })).items).toMatchObject([
    { proposalId: id, targets: [{ kind: 'racePlan', raceId }], nextStep: 'review' },
  ]);
  expect((await raceOverviewForToken(token, { raceId })).proposalStatus).toMatchObject([
    { proposalId: id },
  ]);
  raceAnalysis.enabled = false;
  await expect(raceProposalsForToken(token, { raceId })).rejects.toMatchObject({ status: 403 });
  raceAnalysis.enabled = true;
  await connection()`update host.grants set scope=jsonb_set(scope,'{planning,raceIds}',jsonb_build_array(${otherRaceId}::text)) where id=${grant.id}`;
  expect((await raceProposalsForToken(token, { proposalId: id })).items).toEqual([]);
});
