import { createHash, randomUUID } from 'node:crypto';
import {
  raceAnalysisSchema,
  raceSelectionSchema,
  courseWaypointsSchema,
  raceSettingsInputSchema,
  raceReferenceUpdateSchema,
  raceReferenceRemoveSchema,
  raceUploadInputSchema,
  raceReviewStartSchema,
  raceMutationResultSchema,
  referenceLimit,
} from '@athlete-panel/contracts';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import type { UploadedFile } from '../../packages/plugin-sdk/src';
import { applyOwnerCommands, findRaceEvent } from '../training/public/server';
import { parseTrack } from './parse';
import { analyzeTrack } from './geometry';
import { sectionEndsProblem, sectionsFromEnds } from './section-layout';
import { estimateCourse, referenceTimeProblem } from './estimate';
import { readCourse, readAsset, readReferences, parseKeptFile } from './repository';
import { waypointsOnRoute } from './course-waypoints';
import { freezeReviewPacing } from './review-pacing';

export async function requireRace(raceId: string, tx: Transaction) {
  const race = await findRaceEvent(raceId, tx);
  assert(
    race,
    'race_missing',
    'This race is no longer available. Select an existing race from your calendar.',
    404,
  );
  return race;
}
async function currentForWrite(raceId: string, expectedRevision: number, tx: Transaction) {
  const race = await requireRace(raceId, tx);
  const current = await readCourse(raceId, tx, race.raceType ?? null);
  assert(
    current.revision === expectedRevision,
    'STALE_REVISION',
    'The course or references changed. Reload saved data and review your draft before saving.',
    409,
  );
  return current;
}
type CourseWriteInput = { raceId: string; expectedRevision: number; idempotencyKey: string };
type CurrentCourse = Awaited<ReturnType<typeof readCourse>>;
export function writeCourse<Result>(
  operation: string,
  input: CourseWriteInput,
  write: (current: CurrentCourse, tx: Transaction) => Promise<Result>,
  extraIdempotencyFields: object = {},
) {
  return transaction((tx) =>
    idempotent(
      tx,
      input.idempotencyKey,
      { operation: `race-analysis.${operation}`, ...input, ...extraIdempotencyFields },
      async () => write(await currentForWrite(input.raceId, input.expectedRevision, tx), tx),
    ),
  );
}
export async function bumpCourseRevision(raceId: string, current: CurrentCourse, tx: Transaction) {
  const revision = current.revision + 1;
  await tx`insert into race_analysis.courses(race_id,revision,asset_id,terrain,section_terrain,sections)
    values(${raceId},${revision},${current.assetId},${current.terrain},${tx.json(current.sectionTerrain)},${tx.json(current.sections)})
    on conflict(race_id) do update set revision=excluded.revision,updated_at=now()`;
  return { revision };
}
export async function analysis(body: unknown) {
  const { raceId } = raceSelectionSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', (tx) =>
    analysisInTransaction(raceId, tx),
  );
}
export async function analysisInTransaction(raceId: string, tx: Transaction) {
  const race = await requireRace(raceId, tx),
    current = await readCourse(raceId, tx, race.raceType ?? null);
  const course = current.assetId ? await readAsset(current.assetId, tx) : null;
  const references = await readReferences(raceId, tx);
  const sections = course ? sectionsFromEnds(course.analysis.points, current.sections) : [];
  return raceAnalysisSchema.parse({
    race,
    revision: current.revision,
    course,
    terrain: current.terrain,
    sectionTerrain: current.sectionTerrain,
    sections,
    ...estimateCourse(
      course && { ...course.analysis, sections },
      current.terrain,
      current.sectionTerrain,
      references,
    ),
  });
}
export async function courseWaypoints(body: unknown) {
  const { raceId } = raceSelectionSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', async (tx) => {
    await requireRace(raceId, tx);
    const { assetId } = await readCourse(raceId, tx, null);
    return courseWaypointsSchema.parse({
      waypoints: assetId ? waypointsOnRoute(await parseKeptFile(assetId, 'course', tx)) : [],
    });
  });
}
export async function upload(file: UploadedFile, body: unknown) {
  const input = raceUploadInputSchema.parse(body);
  const parsed = parseTrack(file, input.purpose),
    track = analyzeTrack(parsed);
  if (input.purpose === 'reference') {
    const problem = referenceTimeProblem(
      track.distanceMeters,
      input.durationSeconds ?? track.movingSeconds ?? null,
    );
    assert(!problem, 'invalid_reference_time', problem ?? 'Check the moving time.');
  }
  const fingerprint = createHash('sha256').update(file.bytes).digest('hex');
  return writeCourse(
    'upload',
    input,
    async (current, tx) => {
      if (input.purpose === 'reference') {
        const [count] =
          await tx`select count(*)::int as count from race_analysis.reference_efforts where race_id=${input.raceId}`;
        assert(
          Number(count?.count ?? 0) < referenceLimit,
          'reference_limit',
          'Keep at most 20 reference efforts per race. Remove an unused reference first.',
        );
        const duplicate =
          await tx`select a.id from race_analysis.assets a join race_analysis.reference_efforts r on r.asset_id=a.id where r.race_id=${input.raceId} and a.sha256=${fingerprint}`;
        assert(
          !duplicate.length,
          'duplicate_reference',
          'This reference file is already included. Edit its moving time or terrain instead.',
        );
      }
      const assetId = await storeAsset(
        { raceId: input.raceId, file, format: parsed.format, fingerprint, track },
        tx,
      );
      const revision = current.revision + 1;
      const replacesCourse = input.purpose === 'course';
      const sectionEnds = replacesCourse
        ? track.sections.map(({ toMeters }) => ({ id: randomUUID(), toMeters }))
        : current.sections;
      await tx`insert into race_analysis.courses(race_id,revision,asset_id,terrain,section_terrain,sections)
      values(${input.raceId},${revision},${replacesCourse ? assetId : current.assetId},${current.terrain},${tx.json(replacesCourse ? {} : current.sectionTerrain)},${tx.json(sectionEnds)})
      on conflict(race_id) do update set revision=excluded.revision,asset_id=excluded.asset_id,section_terrain=excluded.section_terrain,sections=excluded.sections,updated_at=now()`;
      if (input.purpose === 'reference')
        await addReference(input, assetId, track.movingSeconds ?? null, tx);
      return raceMutationResultSchema.parse({ revision, assetId });
    },
    { filename: file.name, fingerprint },
  );
}
export async function storeAsset(
  asset: {
    raceId: string;
    file: UploadedFile;
    format: string;
    fingerprint: string;
    track: ReturnType<typeof analyzeTrack>;
  },
  tx: Transaction,
  assetId: string = randomUUID(),
) {
  const [usage] =
    await tx`select coalesce(sum(octet_length(source)),0) as bytes from race_analysis.assets`;
  assert(
    Number(usage?.bytes ?? 0) + asset.file.bytes.byteLength <= 512 * 1024 * 1024,
    'storage_limit',
    'Race-file storage has reached 512 MiB. Ask the instance operator to review retained files before importing more.',
  );
  await tx`insert into race_analysis.assets(id,race_id,filename,format,source,sha256,analysis) values(${assetId},${asset.raceId},${asset.file.name},${asset.format},${Buffer.from(asset.file.bytes)},${asset.fingerprint},${tx.json(asset.track)})`;
  return assetId;
}
export async function addReference(
  reference: {
    id?: string;
    raceId: string;
    title: string;
    durationSeconds: number | null;
    terrain: number;
  },
  assetId: string,
  fileSeconds: number | null,
  tx: Transaction,
) {
  const seconds = reference.durationSeconds ?? fileSeconds;
  const source =
    reference.durationSeconds !== null ? 'owner' : fileSeconds !== null ? 'file' : 'missing';
  await tx`insert into race_analysis.reference_efforts(id,race_id,asset_id,title,duration_seconds,duration_source,terrain)
    values(${reference.id ?? randomUUID()},${reference.raceId},${assetId},${reference.title},${seconds},${source},${reference.terrain})`;
}
export async function settings(body: unknown) {
  const input = raceSettingsInputSchema.parse(body);
  return writeCourse('settings', input, async (current, tx) => {
    assert(current.assetId, 'course_missing', 'Upload a course before setting its terrain.');
    const asset = await readAsset(current.assetId, tx);
    const endsProblem = sectionEndsProblem(input.sections, asset!.analysis.distanceMeters);
    assert(!endsProblem, 'invalid_sections', endsProblem ?? 'Check the sections.');
    assert(
      Object.keys(input.sectionTerrain).every((id) =>
        input.sections.some((section) => section.id === id),
      ),
      'invalid_sections',
      'The sections changed. Reload the course before saving.',
    );
    const revision = current.revision + 1;
    await tx`update race_analysis.courses set terrain=${input.terrain},section_terrain=${tx.json(input.sectionTerrain)},sections=${tx.json(input.sections)},revision=${revision},updated_at=now() where race_id=${input.raceId}`;
    return { revision };
  });
}
export async function updateReference(body: unknown) {
  const input = raceReferenceUpdateSchema.parse(body);
  return writeCourse('reference-update', input, async (current, tx) => {
    const reference = (await readReferences(input.raceId, tx)).find((ref) => ref.id === input.id);
    assert(reference, 'reference_missing', 'This reference is no longer available.', 404);
    const problem = referenceTimeProblem(reference.distanceMeters, input.durationSeconds);
    assert(!problem, 'invalid_reference_time', problem ?? 'Check the moving time.');
    const rows =
      await tx`update race_analysis.reference_efforts set title=${input.title},duration_seconds=${input.durationSeconds},duration_source=${input.durationSeconds === null ? 'missing' : 'owner'},terrain=${input.terrain} where id=${input.id} and race_id=${input.raceId} returning id`;
    assert(rows.length, 'reference_missing', 'This reference is no longer available.', 404);
    return bumpCourseRevision(input.raceId, current, tx);
  });
}
export async function removeReference(body: unknown) {
  const input = raceReferenceRemoveSchema.parse(body);
  return writeCourse('reference-remove', input, async (current, tx) => {
    const rows =
      await tx`delete from race_analysis.reference_efforts where id=${input.id} and race_id=${input.raceId} returning id`;
    assert(rows.length, 'reference_missing', 'This reference is no longer available.', 404);
    return bumpCourseRevision(input.raceId, current, tx);
  });
}
export async function startReview(body: unknown) {
  const input = raceReviewStartSchema.parse(body);
  return transaction((tx) =>
    idempotent(
      tx,
      input.idempotencyKey,
      { operation: 'race-analysis.review-start', ...input },
      async () => {
        await currentForWrite(input.command.values.eventId, input.expectedRevision, tx);
        // The review's id is settled here, before the command is applied, because the frozen
        // plan is stored under it. Training generates one when the client names none, and
        // that id never comes back out of `applyOwnerCommands`; freezing without it used to
        // write null into a column that refuses it, rolling the whole start back.
        const reviewId = input.command.values.id ?? randomUUID();
        const command = {
          ...input.command,
          values: { ...input.command.values, id: reviewId },
        };
        const saved = await applyOwnerCommands(tx, [command]);
        // One freeze, one moment: the pacing plan is captured in the transaction that
        // creates the review, so the power axis of the review can never be rewritten by a
        // later edit of the setup, the objective, the course or the forecast.
        await freezeReviewPacing(input.command.values.eventId, reviewId, tx);
        return saved;
      },
    ),
  );
}
