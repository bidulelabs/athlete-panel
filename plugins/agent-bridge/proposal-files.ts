import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  strengthExerciseId,
  workoutFileLimit,
  type PlanningScope,
  type ProposalFiles,
  type ProposalReview,
  type Workout,
  type EntityChange,
  type proposedAttachmentSchema,
} from '@athlete-panel/contracts';
import { readTransaction, type Transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { inspectFile, selectedFiles, saveOriginal } from '../training/public/server';
import { unexpired } from './revisions';

export type ProposalUpload = { name: string; bytes: Buffer };
type InspectedUpload = ProposalUpload & { digest: string } & Awaited<
    ReturnType<typeof inspectFile>
  >;
type Selection = NonNullable<PlanningScope['workoutFiles']>;
type Draft = z.infer<typeof proposedAttachmentSchema>;
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function requireFileAccess(scope: PlanningScope | null) {
  assert(
    !isPublicDemo() && scope?.workoutFiles && scope.logOnly !== 'workout.logStrengthLoads',
    'forbidden',
    'Approve file proposals on a private planning or workout logging connection.',
    403,
  );
  return scope.workoutFiles;
}

export async function validateSelection(tx: Transaction, scope: PlanningScope | null) {
  if (!scope?.workoutFiles) return;
  const { shared } = requireFileAccess(scope);
  assert(
    (await selectedFiles(tx, shared)).length === shared.length,
    'unavailable_file',
    'Choose active files from the library again.',
    409,
  );
}

export async function inspectUploads(uploads: ProposalUpload[], drafts: Draft[] | undefined) {
  assert(
    uploads.length <= 10 && uploads.reduce((sum, u) => sum + u.bytes.length, 0) <= workoutFileLimit,
    'too_large',
    'Send at most 10 files totalling 20 MiB.',
    413,
  );
  const fingerprints = uploads.map(({ name, bytes }) => ({ name, digest: checksum(bytes) }));
  const inspected: InspectedUpload[] = [];
  try {
    for (const [index, { name, bytes }] of uploads.entries()) {
      assert(
        drafts?.some((d) => 'upload' in d && d.upload === name) &&
          !inspected.some((u) => u.name === name),
        'invalid_upload',
        'Each upload must have a distinct filename and a matching target.',
      );
      const decoded = await inspectFile(name, bytes);
      inspected.push({ ...fingerprints[index]!, bytes, ...decoded });
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // A retry with different bytes must still fail the idempotency check first.
    return { fingerprints, inspected: error };
  }
  return { fingerprints, inspected };
}
export type UploadInspection = Awaited<ReturnType<typeof inspectUploads>>;

async function sharedForLinks(tx: Transaction, access: Selection, ids: string[]) {
  const refs = access.shared.filter((f) => ids.includes(f.id));
  assert(
    ids.every((id) => refs.some((f) => f.id === id)),
    'forbidden',
    'Use only files shared with this connection.',
    403,
  );
  const shared = await selectedFiles(tx, refs);
  assert(
    shared.length === refs.length,
    'unavailable_file',
    'A shared file changed or is no longer available.',
    409,
  );
  return shared;
}

export async function prepareFiles(
  tx: Transaction,
  scope: PlanningScope,
  grantId: string,
  drafts: Draft[] | undefined,
  uploads: UploadInspection['inspected'],
) {
  if (uploads instanceof AppError) throw uploads;
  if (!drafts && !uploads.length) return;
  const access = requireFileAccess(scope);
  assert(drafts, 'invalid_upload', 'Specify a workout target for every file.');
  await sharedForLinks(
    tx,
    access,
    drafts.flatMap((d) => ('fileId' in d ? [d.fileId] : [])),
  );
  if (uploads.length) await checkPendingBudget(tx, grantId, uploads);
  const files: ProposalFiles = { links: [], uploads: [] };
  const staged = [];
  for (const { name, bytes, type, thumbnail, digest } of uploads) {
    const file = { id: randomUUID(), name, type, size: bytes.length, digest };
    files.uploads.push(file);
    staged.push({ id: file.id, type, original: bytes, thumbnail });
  }
  for (const draft of drafts) {
    const { workoutId, exerciseId, usage } = draft;
    const fileId =
      'fileId' in draft ? draft.fileId : files.uploads.find((f) => f.name === draft.upload)?.id;
    assert(fileId, 'invalid_upload', 'Include each referenced upload with the proposal.');
    assert(
      usage !== 'log' || scope.allowWorkoutLogs,
      'forbidden',
      'Workout logging permission is required.',
      403,
    );
    assert(
      !files.links.some(
        (l) =>
          l.workoutId === workoutId &&
          l.exerciseId === exerciseId &&
          l.usage === usage &&
          l.fileId === fileId,
      ),
      'duplicate_attachment',
      'Attach a file once per target.',
    );
    files.links.push({ workoutId, exerciseId, usage, fileId });
  }
  return { files, staged };
}

export function fileEdits(files?: ProposalFiles) {
  return files?.links.map((link) => ({ ...link, remove: false })) ?? [];
}

async function checkPendingBudget(tx: Transaction, grantId: string, uploads: ProposalUpload[]) {
  const [usage] = await tx`select coalesce(sum(octet_length(f.original)),0) as size
    from agent_bridge.proposal_files f join host.proposals p on p.id=f.proposal_id
    where p.grant_id=${grantId} and p.status='pending' and ${unexpired(tx, true, true)}`;
  const size = uploads.reduce((sum, f) => sum + f.bytes.length, Number(usage!.size));
  assert(
    size <= 5 * workoutFileLimit,
    'file_budget',
    'Review pending file proposals before uploading more.',
    413,
  );
}

export async function stageFiles(
  tx: Transaction,
  proposalId: string,
  staged: NonNullable<Awaited<ReturnType<typeof prepareFiles>>>['staged'],
) {
  for (const file of staged)
    await tx`insert into agent_bridge.proposal_files(id,proposal_id,original,thumbnail,media_type)
       values(${file.id},${proposalId},${file.original},${file.thumbnail},${file.type})`;
}

export async function reviewFiles(
  tx: Transaction,
  proposalId: string,
  scope: PlanningScope,
  files: ProposalFiles,
  changes: EntityChange[],
): Promise<NonNullable<ProposalReview['attachments']>> {
  const access = requireFileAccess(scope);
  const uploadIds = files.uploads.map((f) => f.id);
  const shared = await sharedForLinks(
    tx,
    access,
    files.links.map((l) => l.fileId).filter((id) => !uploadIds.includes(id)),
  );
  const rows =
    await tx`select id,media_type,octet_length(original) as size from agent_bridge.proposal_files where proposal_id=${proposalId}`;
  assert(
    files.uploads.every((f) =>
      rows.some((r) => r.id === f.id && r.size === f.size && r.media_type === f.type),
    ),
    'unavailable_file',
    'A proposed upload is missing. Request a new proposal.',
    409,
  );
  return files.links.map(({ fileId, ...target }) => {
    const change = changes.find((c) => c.entity === 'workout' && c.id === target.workoutId);
    assert(change?.after, 'invalid_target', 'The proposed workout is unavailable.', 409);
    const workout = change.after as Workout;
    const workoutDate =
      target.usage === 'log'
        ? (workout.completion?.performedDate ?? null)
        : (change.afterEffectiveDate ?? null);
    const index =
      workout.exercises?.findIndex((e, i) => strengthExerciseId(e, i) === target.exerciseId) ?? -1;
    const exercise = workout.exercises?.[index];
    const upload = files.uploads.find((u) => u.id === fileId);
    const file = upload
      ? {
          id: fileId,
          name: upload.name,
          type: upload.type,
          size: upload.size,
          archived: false,
          revision: 1,
        }
      : shared.find((f) => f.id === fileId)!;
    return {
      ...target,
      file,
      workoutTitle: workout.title,
      workoutDate,
      exerciseNumber: index < 0 ? null : index + 1,
      exerciseName: exercise?.name ?? null,
      source: upload ? 'upload' : 'library',
    };
  });
}

export async function acceptUploads(
  tx: Transaction,
  proposalId: string,
  files: ProposalFiles | undefined,
  confirmed: boolean,
) {
  if (!files) return;
  assert(
    confirmed,
    'confirmation_required',
    'Review and confirm the workout files before applying.',
    400,
  );
  for (const file of files.uploads) {
    const [row] = await tx<
      { original: Buffer; thumbnail: Buffer | null }[]
    >`delete from agent_bridge.proposal_files
      where proposal_id=${proposalId} and id=${file.id} returning original,thumbnail`;
    assert(
      row && checksum(row.original) === file.digest,
      'digest_mismatch',
      'The proposed file changed.',
      409,
    );
    await saveOriginal(tx, file, row.original, row.thumbnail);
  }
}

export function stagedDownload(preview: boolean) {
  return async (input: string, context: OperationContext) => {
    assert(!isPublicDemo() && context.actor === 'owner', 'forbidden', 'Private review only.', 403);
    const id = z.uuid().parse(input);
    return readTransaction(async (tx) => {
      const [row] = await tx<
        { bytes: Buffer; type: string }[]
      >`select ${preview ? tx`f.thumbnail` : tx`f.original`} as bytes,f.media_type as type
       from agent_bridge.proposal_files f join host.proposals p on p.id=f.proposal_id
       join host.grants g on g.id=p.grant_id
       where f.id=${id} and p.status='pending' and not g.revoked and ${unexpired(tx, false, true)}`;
      assert(row?.bytes, 'not_found', 'Proposed file unavailable.', 404);
      return { bytes: row.bytes, type: preview ? 'image/webp' : row.type };
    });
  };
}

export async function clearInactiveFiles(tx: Transaction) {
  await tx`delete from agent_bridge.proposal_files f using host.proposals p,host.grants g
    where f.proposal_id=p.id and p.grant_id=g.id
    and (p.status<>'pending' or g.revoked or not (${unexpired(tx, true, true)}))`;
}
