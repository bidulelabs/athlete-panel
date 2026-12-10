import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { emptyRaceNutrition, type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { mutate, undoChange } from '../../plugins/training/service';
import {
  analysis,
  removeReference,
  upload,
  updateReference,
} from '../../plugins/race-analysis/service';
import {
  copyFromRace,
  readPastEffortsToCopy,
  pickEffortsToCopy,
  undoCopyFromRace,
} from '../../plugins/race-analysis/copy-past-efforts';
import plugin from '../../plugins/race-analysis/server';
import { syntheticGpx } from '../fixtures/race-analysis';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,host.changes,host.idempotency,training.records cascade`;
  for (const [id, title, date] of [
    [sourceId, 'Lakeside 10K', '2027-03-07'],
    [raceId, 'Valley Trail 30', '2027-04-04'],
    [thirdRaceId, 'Ridge Sky 25', '2027-05-02'],
  ])
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [{ action: 'event.create', values: { id, title, kind: 'race', date } }],
    });
});
afterAll(closeDatabase);

const sourceId = randomUUID();
const raceId = randomUUID();
const thirdRaceId = randomUUID();
const revisionOf = async (id: string) => (await analysis({ raceId: id })).revision;
const addEffort = async (id: string, effortIndex: number, title = `Effort ${effortIndex}`) =>
  upload(
    {
      name: `effort-${effortIndex}.gpx`,
      bytes: Buffer.from(syntheticGpx({ salt: `${effortIndex}` })),
    },
    {
      raceId: id,
      expectedRevision: await revisionOf(id),
      idempotencyKey: randomUUID(),
      purpose: 'reference',
      title,
      durationSeconds: 16000,
      terrain: 3,
    },
  );
const addEfforts = async (id: string, from: number, count: number) => {
  for (let index = from; index < from + count; index++) await addEffort(id, index);
};
const copyRequest = async (
  target = raceId,
  source = sourceId,
  command: CommandInput | null = null,
) => ({
  raceId: target,
  sourceRaceId: source,
  expectedRevision: await revisionOf(target),
  idempotencyKey: randomUUID(),
  command: command as never,
});
const foodPlanCommand = (eventId = raceId): CommandInput => ({
  action: 'racePlan.create',
  values: {
    eventId,
    nutrition: {
      ...emptyRaceNutrition,
      targets: { ...emptyRaceNutrition.targets, carbohydrateGramsPerHour: 70 },
    },
    courseId: null,
  },
});
const effortRows = (id: string) =>
  connection()`select id,asset_id,title,duration_seconds,duration_source,terrain from race_analysis.reference_efforts where race_id=${id} order by title,id`;
const assetCount = async () =>
  Number((await connection()`select count(*)::int as count from race_analysis.assets`)[0]!.count);
const racePlanOf = async (id: string) =>
  (await loadWorkspace()).racePlans.find((plan) => plan.eventId === id);
const snapshot = async () => ({
  efforts: await connection()`select * from race_analysis.reference_efforts order by id`,
  courses: await connection()`select * from race_analysis.courses order by race_id`,
  assets: await assetCount(),
  receipts: await connection()`select key from host.idempotency order by key`,
  racePlans: (await loadWorkspace()).racePlans,
});

it('points new rows at the stored files of the source and creates the course row of a race without one', async () => {
  await addEfforts(sourceId, 1, 3);
  const assetsBefore = await assetCount();
  const [sourceEffort] = await effortRows(sourceId);
  expect(
    await connection()`select race_id from race_analysis.courses where race_id=${raceId}`,
  ).toHaveLength(0);

  const result = await copyFromRace(await copyRequest());

  expect(result).toMatchObject({ revision: 1, changeId: null, skipped: 0 });
  expect(result.referenceIds).toHaveLength(3);
  expect(await assetCount()).toBe(assetsBefore);
  const copied = await effortRows(raceId);
  expect(copied.map((row) => row.id).sort()).toEqual([...result.referenceIds].sort());
  expect(copied.map(({ id: _id, ...row }) => row)).toEqual(
    (await effortRows(sourceId)).map(({ id: _id, ...row }) => row),
  );
  expect(copied[0]!.asset_id).toBe(sourceEffort!.asset_id);
  const loaded = await analysis({ raceId });
  expect(loaded).toMatchObject({ revision: 1, course: null });
  expect(loaded.references.map((reference) => reference.title)).toEqual([
    'Effort 1',
    'Effort 2',
    'Effort 3',
  ]);
  expect((await effortRows(sourceId)).length).toBe(3);
  expect(await revisionOf(sourceId)).toBe(3);
});

it('keeps the course of the race when efforts are copied into it', async () => {
  await upload(
    { name: 'course.gpx', bytes: Buffer.from(syntheticGpx()) },
    { raceId, expectedRevision: 0, idempotencyKey: randomUUID(), purpose: 'course' },
  );
  const course = (await analysis({ raceId })).course;
  await addEfforts(sourceId, 1, 2);
  await copyFromRace(await copyRequest());
  const loaded = await analysis({ raceId });
  expect(loaded.course?.id).toBe(course?.id);
  expect(loaded.references).toHaveLength(2);
  expect(loaded.revision).toBe(2);
});

it('skips an effort whose file is already in the race, even from another upload of the same file', async () => {
  await addEfforts(sourceId, 1, 3);
  await addEffort(raceId, 2, 'My own name for the same file');
  const assetsBefore = await assetCount();

  const result = await copyFromRace(await copyRequest());

  expect(result.skipped).toBe(1);
  expect(result.referenceIds).toHaveLength(2);
  expect((await effortRows(raceId)).map((row) => row.title)).toEqual([
    'Effort 1',
    'Effort 3',
    'My own name for the same file',
  ]);
  expect(await assetCount()).toBe(assetsBefore);
});

it('refuses a second copy of the same race and changes nothing', async () => {
  await addEfforts(sourceId, 1, 2);
  await copyFromRace(await copyRequest());
  const before = await snapshot();
  await expect(copyFromRace(await copyRequest())).rejects.toMatchObject({
    code: 'nothing_to_copy',
  });
  expect(await snapshot()).toEqual(before);
});

it('refuses a source without past efforts', async () => {
  const before = await snapshot();
  await expect(copyFromRace(await copyRequest())).rejects.toMatchObject({
    code: 'nothing_to_copy',
  });
  expect(await snapshot()).toEqual(before);
  expect(await connection()`select race_id from race_analysis.courses`).toHaveLength(0);
});

it('refuses a copy that would pass 20 efforts, with no row, no course revision and no race plan written', async () => {
  await addEfforts(sourceId, 1, 3);
  await addEfforts(raceId, 10, 18);
  const before = await snapshot();
  await expect(
    copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand())),
  ).rejects.toMatchObject({
    code: 'reference_limit',
  });
  expect(await snapshot()).toEqual(before);
  expect(await racePlanOf(raceId)).toBeUndefined();
});

it('fills the race exactly to 20', async () => {
  await addEfforts(sourceId, 1, 3);
  await addEfforts(raceId, 10, 17);
  const result = await copyFromRace(await copyRequest());
  expect(result.referenceIds).toHaveLength(3);
  expect(await effortRows(raceId)).toHaveLength(20);
});

it('refuses to copy a race into itself, from a race that is gone or from something that is not a race', async () => {
  await addEfforts(sourceId, 1, 1);
  const before = await snapshot();
  await expect(copyFromRace(await copyRequest(sourceId, sourceId))).rejects.toMatchObject({
    code: 'invalid_copy',
  });
  const goalId = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'event.create',
        values: { id: goalId, title: 'A goal', kind: 'goal', date: '2027-06-01' },
      },
    ],
  });
  await expect(copyFromRace(await copyRequest(raceId, goalId))).rejects.toMatchObject({
    code: 'race_missing',
  });
  await connection()`update training.records set deleted=true where id=${sourceId}`;
  await expect(copyFromRace(await copyRequest())).rejects.toMatchObject({ code: 'race_missing' });
  expect((await snapshot()).efforts).toEqual(before.efforts);
});

it('refuses a copy built from an older revision of the race and a retry with other content', async () => {
  await addEfforts(sourceId, 1, 2);
  const request = await copyRequest();
  await addEffort(raceId, 50);
  const before = await snapshot();
  await expect(copyFromRace(request)).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await snapshot()).toEqual(before);

  const fresh = await copyRequest();
  const first = await copyFromRace(fresh);
  expect(await copyFromRace(fresh)).toEqual(first);
  expect(await effortRows(raceId)).toHaveLength(3);
  await expect(copyFromRace({ ...fresh, sourceRaceId: thirdRaceId })).rejects.toMatchObject({
    code: 'idempotency_conflict',
  });
});

it('writes the race plan and the efforts in one change, and one undo takes both back', async () => {
  await addEfforts(sourceId, 1, 2);
  const result = await copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand()));
  expect(result.changeId).not.toBeNull();
  expect((await racePlanOf(raceId))?.nutrition.targets.carbohydrateGramsPerHour).toBe(70);
  expect(await effortRows(raceId)).toHaveLength(2);

  const undone = await undoCopyFromRace({
    raceId,
    expectedRevision: result.revision,
    idempotencyKey: randomUUID(),
    referenceIds: result.referenceIds,
    changeId: result.changeId,
  });

  expect(undone.revision).toBe(result.revision + 1);
  expect(await racePlanOf(raceId)).toBeUndefined();
  expect(await effortRows(raceId)).toHaveLength(0);
  expect((await analysis({ raceId })).references).toEqual([]);
  expect(await effortRows(sourceId)).toHaveLength(2);
});

it('undoes the efforts alone when the copy wrote no race plan, and replays the same undo', async () => {
  await addEfforts(sourceId, 1, 2);
  const copied = await copyFromRace(await copyRequest());
  const undoRequest = {
    raceId,
    expectedRevision: copied.revision,
    idempotencyKey: randomUUID(),
    referenceIds: copied.referenceIds,
    changeId: null,
  };
  const undone = await undoCopyFromRace(undoRequest);
  expect(await undoCopyFromRace(undoRequest)).toEqual(undone);
  expect(await effortRows(raceId)).toHaveLength(0);
  await expect(
    undoCopyFromRace({ ...undoRequest, idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: 'undo_conflict' });
});

it('refuses the undo when the race plan was edited after the copy, and keeps the efforts', async () => {
  await addEfforts(sourceId, 1, 2);
  const copied = await copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand()));
  const plan = (await racePlanOf(raceId))!;
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'racePlan.update',
        id: plan.id,
        expectedRevision: plan.revision,
        values: { target: 'Under 5 h' },
      },
    ],
  });
  const before = await snapshot();
  await expect(
    undoCopyFromRace({
      raceId,
      expectedRevision: copied.revision,
      idempotencyKey: randomUUID(),
      referenceIds: copied.referenceIds,
      changeId: copied.changeId,
    }),
  ).rejects.toMatchObject({ code: 'undo_conflict' });
  expect(await snapshot()).toEqual(before);
  const [change] =
    await connection()`select undone_at from host.changes where id=${copied.changeId!}`;
  expect(change!.undone_at).toBeNull();
});

it('refuses the undo when the efforts changed after the copy, and keeps the race plan', async () => {
  await addEfforts(sourceId, 1, 2);
  const copied = await copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand()));
  const [edited] = (await analysis({ raceId })).references;
  await updateReference({
    raceId,
    expectedRevision: copied.revision,
    idempotencyKey: randomUUID(),
    id: edited!.id,
    title: 'Renamed',
    durationSeconds: 17000,
    terrain: 4,
  });
  const before = await snapshot();
  const undoRequest = {
    raceId,
    expectedRevision: copied.revision,
    idempotencyKey: randomUUID(),
    referenceIds: copied.referenceIds,
    changeId: copied.changeId,
  };
  await expect(undoCopyFromRace(undoRequest)).rejects.toMatchObject({ code: 'undo_conflict' });
  expect(await snapshot()).toEqual(before);
  expect((await racePlanOf(raceId))?.nutrition.targets.carbohydrateGramsPerHour).toBe(70);
});

it('refuses the undo when one of the copied efforts was removed, even at the same revision', async () => {
  await addEfforts(sourceId, 1, 2);
  const copied = await copyFromRace(await copyRequest());
  await connection()`delete from race_analysis.reference_efforts where id=${copied.referenceIds[0]!}`;
  const before = await snapshot();
  await expect(
    undoCopyFromRace({
      raceId,
      expectedRevision: copied.revision,
      idempotencyKey: randomUUID(),
      referenceIds: copied.referenceIds,
      changeId: null,
    }),
  ).rejects.toMatchObject({ code: 'undo_conflict' });
  expect(await snapshot()).toEqual(before);
});

it('does not take the efforts of another race when an undo names their ids', async () => {
  await addEfforts(sourceId, 1, 1);
  const copied = await copyFromRace(await copyRequest());
  const before = await snapshot();
  await expect(
    undoCopyFromRace({
      raceId: thirdRaceId,
      expectedRevision: 0,
      idempotencyKey: randomUUID(),
      referenceIds: copied.referenceIds,
      changeId: null,
    }),
  ).rejects.toMatchObject({ code: 'undo_conflict' });
  expect(await snapshot()).toEqual(before);
});

it('refuses a race plan command that belongs to another race, with no effort copied', async () => {
  await addEfforts(sourceId, 1, 1);
  const before = await snapshot();
  await expect(
    copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand(thirdRaceId))),
  ).rejects.toMatchObject({ code: 'invalid_copy' });
  expect(await snapshot()).toEqual(before);
});

it('writes no effort when the race plan command fails', async () => {
  await addEfforts(sourceId, 1, 1);
  await mutate({ idempotencyKey: randomUUID(), commands: [foodPlanCommand()] });
  const before = await snapshot();
  await expect(
    copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand())),
  ).rejects.toMatchObject({ code: 'RACE_PLAN_EXISTS' });
  expect(await snapshot()).toEqual(before);
});

it('keeps the copied efforts and their files when the source race is deleted or loses its own efforts', async () => {
  await addEfforts(sourceId, 1, 2);
  const copied = await copyFromRace(await copyRequest());
  const assetsBefore = await assetCount();
  const [sourceEffort] = (await analysis({ raceId: sourceId })).references;
  await removeReference({
    raceId: sourceId,
    expectedRevision: await revisionOf(sourceId),
    idempotencyKey: randomUUID(),
    id: sourceEffort!.id,
  });
  await connection()`update training.records set deleted=true where id=${sourceId}`;

  const loaded = await analysis({ raceId });
  expect(loaded.references.map((reference) => reference.id).sort()).toEqual(
    [...copied.referenceIds].sort(),
  );
  expect(loaded.references.every((reference) => reference.distanceMeters > 0)).toBe(true);
  expect(await assetCount()).toBe(assetsBefore);
});

it('removing a copied effort from one race leaves the same file in the other', async () => {
  await addEfforts(sourceId, 1, 2);
  await copyFromRace(await copyRequest());
  const [copiedEffort] = (await analysis({ raceId })).references;
  await removeReference({
    raceId,
    expectedRevision: await revisionOf(raceId),
    idempotencyKey: randomUUID(),
    id: copiedEffort!.id,
  });
  expect((await analysis({ raceId: sourceId })).references).toHaveLength(2);
  expect((await analysis({ raceId })).references).toHaveLength(1);
});

it('copies in a chain without storing a file twice, and each race keeps editing its own row', async () => {
  await addEfforts(sourceId, 1, 2);
  const assetsBefore = await assetCount();
  await copyFromRace(await copyRequest(raceId, sourceId));
  await copyFromRace(await copyRequest(thirdRaceId, raceId));
  expect(await assetCount()).toBe(assetsBefore);
  const [effortOfThird] = (await analysis({ raceId: thirdRaceId })).references;
  await updateReference({
    raceId: thirdRaceId,
    expectedRevision: await revisionOf(thirdRaceId),
    idempotencyKey: randomUUID(),
    id: effortOfThird!.id,
    title: 'Edited in the third race',
    durationSeconds: 20000,
    terrain: 5,
  });
  expect((await analysis({ raceId })).references.map((reference) => reference.title)).toEqual([
    'Effort 1',
    'Effort 2',
  ]);
});

it('counts what each other race can give, leaving out the race itself and the files already in it', async () => {
  await addEfforts(sourceId, 1, 3);
  await addEfforts(thirdRaceId, 3, 2);
  await addEffort(raceId, 1);

  expect(await readPastEffortsToCopy({ raceId })).toEqual({
    pastEffortsInRace: 1,
    sources: expect.arrayContaining([
      { raceId: sourceId, toCopy: 2, skipped: 1 },
      { raceId: thirdRaceId, toCopy: 2, skipped: 0 },
    ]),
  });
  expect((await readPastEffortsToCopy({ raceId })).sources).toHaveLength(2);
  expect(await readPastEffortsToCopy({ raceId: sourceId })).toMatchObject({ pastEffortsInRace: 3 });
  await expect(readPastEffortsToCopy({ raceId: randomUUID() })).rejects.toMatchObject({
    code: 'race_missing',
  });
});

it('reads nothing to copy when no race has an effort', async () => {
  expect(await readPastEffortsToCopy({ raceId })).toEqual({ pastEffortsInRace: 0, sources: [] });
});

it('splits the efforts of a source by file, counting the same file twice once', () => {
  const effort = (sha256: string) => ({
    asset_id: randomUUID(),
    title: sha256,
    duration_seconds: null,
    duration_source: 'missing',
    terrain: 3,
    sha256,
  });
  const { effortsToCopy, skipped } = pickEffortsToCopy(
    [effort('a'), effort('a'), effort('b'), effort('c')],
    ['c'],
  );
  expect(effortsToCopy.map((row) => row.sha256)).toEqual(['a', 'b']);
  expect(skipped).toBe(2);
});

it('is reachable by the owner only', async () => {
  await addEfforts(sourceId, 1, 1);
  const before = await snapshot();
  const request = await copyRequest();
  await expect(plugin.operations['copy-from-race'](request, { actor: 'agent' })).rejects.toThrow(
    /owner/,
  );
  await expect(
    plugin.operations['past-efforts-to-copy']({ raceId }, { actor: 'agent' }),
  ).rejects.toThrow(/owner/);
  await expect(
    plugin.operations['copy-from-race-undo'](
      {
        raceId,
        expectedRevision: 0,
        idempotencyKey: randomUUID(),
        referenceIds: [randomUUID()],
        changeId: null,
      },
      { actor: 'agent' },
    ),
  ).rejects.toThrow(/owner/);
  expect(await snapshot()).toEqual(before);
});

it('refuses unknown fields and a command that is not a race plan write', async () => {
  await addEfforts(sourceId, 1, 1);
  const request = await copyRequest();
  await expect(copyFromRace({ ...request, extra: true })).rejects.toThrow();
  await expect(
    copyFromRace({
      ...request,
      command: { action: 'event.delete', id: sourceId, expectedRevision: 1 },
    }),
  ).rejects.toThrow();
  expect(await effortRows(raceId)).toHaveLength(0);
});

it('undoes a copy that created the race plan even after the plan change was undone alone', async () => {
  await addEfforts(sourceId, 1, 1);
  const copied = await copyFromRace(await copyRequest(raceId, sourceId, foodPlanCommand()));
  await undoChange({ id: copied.changeId!, idempotencyKey: randomUUID() });
  const before = await snapshot();
  await expect(
    undoCopyFromRace({
      raceId,
      expectedRevision: copied.revision,
      idempotencyKey: randomUUID(),
      referenceIds: copied.referenceIds,
      changeId: copied.changeId,
    }),
  ).rejects.toMatchObject({ code: 'undo_unavailable' });
  expect(await snapshot()).toEqual(before);
});
