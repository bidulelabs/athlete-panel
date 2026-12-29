import { currentProposal, resolveProposalAccess } from './role-policy';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  strengthExerciseId,
  workoutFileLimit,
  type PlanningScope,
  type HistoryScope,
  type LibraryRevision,
  type ProposalFiles,
  type FileEdit,
  type WorkspaceState,
  includesAgentDate,
  type ProposalReview,
  type Workout,
  type EntityChange,
  type proposedAttachmentSchema,
} from '@athlete-panel/contracts';
import { readTransaction, type Transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { effectiveDate, workoutInWindow } from '../training/public/shared';
import {
  inspectFile,
  selectedFiles,
  selectedFileLinks,
  inheritedFileUses,
  saveOriginal,
} from '../training/public/server';
import { loadWorkspace } from '../../instance/services';
import { pendingAvailable } from './revisions';
import { sharedWorkoutSources } from './proposal-validation';

export type ProposalUpload = { name: string; bytes: Buffer };
type InspectedUpload = ProposalUpload & { digest: string } & Awaited<
    ReturnType<typeof inspectFile>
  >;
type Selection = NonNullable<PlanningScope['workoutFiles']>;
type Draft = z.infer<typeof proposedAttachmentSchema>;
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function requireFileAccess(scope: PlanningScope | null) {
  assert(
    !isPublicDemo() && scope?.workoutFiles,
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

async function sharedForLinks(
  tx: Transaction,
  access: Selection,
  ids: string[],
  revisions?: LibraryRevision[],
) {
  const needed = new Set(ids);
  assert(
    access.library
      ? (revisions?.length ?? 0) === needed.size &&
          (revisions ?? []).every((ref) => needed.has(ref.id))
      : !revisions,
    'invalid_file_revisions',
    'For whole library access, include one libraryRevisions entry for each existing file being used.',
    400,
  );
  const refs = access.library ? (revisions ?? []) : access.shared.filter((f) => needed.has(f.id));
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

type LinkSources = Pick<WorkspaceState, 'workouts' | 'plans'>;
export async function sharedFileContext(tx: Transaction, scope: PlanningScope, state: LinkSources) {
  if (!scope.workoutFiles) return {};
  const sharedWorkoutFiles = await selectedFiles(tx, scope.workoutFiles.shared);
  if (!scope.workoutFiles.manage) return { sharedWorkoutFiles };
  const sharedWorkoutFileLinks = await permittedFileLinks(
    tx,
    sharedWorkoutFiles.map((f) => f.id),
    scope,
    { state },
  );
  return { sharedWorkoutFiles, sharedWorkoutFileLinks };
}

export async function permittedFileLinks(
  tx: Transaction,
  ids: string[],
  scope: PlanningScope,
  source: { state: LinkSources } | { history: HistoryScope | null },
) {
  const links = await selectedFileLinks(tx, ids);
  if (!links.length) return [];
  let visible: LinkSources;
  if ('state' in source) visible = source.state;
  else {
    const state = await loadWorkspace(tx, undefined, {
      records: 'linked',
      trainingSelection: { workout: links.map((link) => link.workoutId), rehearsal: [] },
    });
    visible = scope.workoutDates
      ? {
          plans: state.plans,
          workouts: sharedWorkoutSources(state, scope, source.history).workouts,
        }
      : state;
  }
  // The stored log label belongs to the owner review, not the agent's planning read.
  return visibleLinks(links, scope, visible).map(({ fileId, workoutId, exerciseId, usage }) => ({
    fileId,
    workoutId,
    exerciseId,
    usage,
  }));
}

function visibleLinks(links: Omit<FileEdit, 'remove'>[], scope: PlanningScope, state: LinkSources) {
  const workouts = new Map(state.workouts.map((w) => [w.id, w]));
  return links.filter((link) => {
    const w = workouts.get(link.workoutId);
    if (!w) return false;
    if (scope.workoutDates && !workoutInWindow(w, state.plans, scope.workoutDates)) return false;
    return link.usage === 'log'
      ? scope.allowWorkoutLogs &&
          includesAgentDate(scope.workoutDates ?? scope, w.completion?.performedDate)
      : includesAgentDate(scope.workoutDates ?? scope, effectiveDate(w, state.plans));
  });
}

type FileSimulation = { changes: EntityChange[]; workoutCopies: ReadonlyMap<string, string> };
export async function prepareFiles(
  tx: Transaction,
  scope: PlanningScope,
  grantId: string,
  before: WorkspaceState,
  simulation: FileSimulation,
  drafts: Draft[] | undefined,
  uploads: UploadInspection['inspected'],
  deleteUnusedFileIds?: string[],
  libraryRevisions?: LibraryRevision[],
) {
  if (uploads instanceof AppError) throw uploads;
  if (!drafts && !uploads.length && !deleteUnusedFileIds && !libraryRevisions) return;
  requireFileAccess(scope);
  if (uploads.length) await checkPendingBudget(tx, grantId, uploads);
  const files: ProposalFiles = {
    links: [],
    uploads: [],
    ...(deleteUnusedFileIds ? { deleteUnusedFileIds } : {}),
    ...(libraryRevisions ? { libraryRevisions } : {}),
  };
  const staged = [];
  for (const { name, bytes, type, thumbnail, digest } of uploads) {
    const file = { id: randomUUID(), name, type, size: bytes.length, digest };
    files.uploads.push(file);
    staged.push({ id: file.id, type, original: bytes, thumbnail });
  }
  for (const draft of drafts ?? []) {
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
    files.links.push({
      workoutId,
      exerciseId,
      usage,
      fileId,
      ...('remove' in draft ? { remove: draft.remove } : {}),
      ...('replacesFileId' in draft && draft.replacesFileId
        ? { replacesFileId: draft.replacesFileId }
        : {}),
    });
  }
  await validateFiles(tx, scope, files, before, simulation);
  return { files, staged };
}

export function fileEdits(files?: ProposalFiles): FileEdit[] {
  return (
    files?.links.flatMap(({ replacesFileId, remove, ...link }) => [
      ...(replacesFileId ? [{ ...link, fileId: replacesFileId, remove: true }] : []),
      { ...link, remove: !!remove },
    ]) ?? []
  );
}
function linkKey({ fileId, workoutId, exerciseId, usage }: Omit<FileEdit, 'remove'>) {
  return JSON.stringify([fileId, workoutId, exerciseId, usage]);
}

async function validateFiles(
  tx: Transaction,
  scope: PlanningScope,
  files: ProposalFiles,
  before: WorkspaceState,
  simulation: FileSimulation,
) {
  const access = requireFileAccess(scope);
  const edits = fileEdits(files);
  const removals = new Set(edits.filter((e) => e.remove).map(linkKey));
  const cleanup = files.deleteUnusedFileIds ?? [];
  assert(
    access.manage || (!removals.size && !cleanup.length),
    'forbidden',
    'Approve file management first.',
    403,
  );
  assert(
    new Set(edits.map(linkKey)).size === edits.length,
    'duplicate_attachment',
    'Choose each file once per target.',
  );
  const shared = await sharedForLinks(
    tx,
    access,
    [
      ...cleanup,
      ...edits.map((e) => e.fileId).filter((id) => !files.uploads.some((u) => u.id === id)),
    ],
    files.libraryRevisions,
  );
  if (!removals.size && !cleanup.length) return { shared };
  const links = await selectedFileLinks(
    tx,
    shared.map((f) => f.id),
  );
  const existing = new Set(visibleLinks(links, scope, before).map(linkKey));
  assert(
    [...removals].every((key) => existing.has(key)),
    'unavailable_file',
    'The selected attachment changed. Check its location.',
    409,
  );
  const inherited = inheritedFileUses(links, simulation.changes, simulation.workoutCopies);
  const fileDeletes = shared
    .filter((f) => cleanup.includes(f.id))
    .map((f) => {
      const remainingUses =
        (inherited.get(f.id) ?? 0) +
        links.filter((l) => l.fileId === f.id && !removals.has(linkKey(l))).length +
        edits.filter((e) => e.fileId === f.id && !e.remove).length;
      assert(
        !remainingUses,
        'file_in_use',
        'This file is still used. Propose the attachment changes without deletion.',
        409,
      );
      return { ...f, remainingUses };
    });
  const names = new Map(
    links.filter((l) => removals.has(linkKey(l))).map((l) => [linkKey(l), l.exerciseName]),
  );
  return { shared, fileDeletes, names };
}

async function checkPendingBudget(tx: Transaction, grantId: string, uploads: ProposalUpload[]) {
  const [usage] = await tx`select coalesce(sum(octet_length(f.original)),0) as size
    from agent_bridge.proposal_files f join host.proposals p on p.id=f.proposal_id
    where p.grant_id=${grantId} and p.status='pending' and ${pendingAvailable(tx, true, true)}`;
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
  simulation: FileSimulation,
  before: WorkspaceState,
): Promise<Pick<ProposalReview, 'attachments' | 'fileDeletes'>> {
  const { changes } = simulation;
  const { shared, fileDeletes, names } = await validateFiles(tx, scope, files, before, simulation);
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
  const attachments: ProposalReview['attachments'] = files.links.map(
    ({ fileId, replacesFileId, ...target }) => {
      const change = changes.find((c) => c.entity === 'workout' && c.id === target.workoutId);
      assert(change?.after, 'invalid_target', 'The proposed workout is unavailable.', 409);
      const workout = change.after as Workout;
      const workoutDate =
        target.usage === 'log'
          ? (workout.completion?.performedDate ?? null)
          : (change.afterEffectiveDate ?? null);
      const index =
        workout.exercises?.findIndex((e, i) => strengthExerciseId(e, i) === target.exerciseId) ??
        -1;
      const exercise = workout.exercises?.[index];
      const savedName =
        target.remove && target.exerciseId ? names?.get(linkKey({ ...target, fileId })) : null;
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
        ...(replacesFileId ? { previous: shared.find((f) => f.id === replacesFileId)! } : {}),
        file,
        workoutTitle: workout.title,
        workoutDate,
        exerciseNumber: index < 0 ? null : index + 1,
        exerciseName: savedName ?? exercise?.name ?? null,
        source: upload ? 'upload' : 'library',
      };
    },
  );
  return { attachments, ...(fileDeletes?.length ? { fileDeletes } : {}) };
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
        { bytes: Buffer; type: string; proposalId: string; scope: unknown }[]
      >`select ${preview ? tx`f.thumbnail` : tx`f.original`} as bytes,f.media_type as type,p.id as "proposalId",g.scope
       from agent_bridge.proposal_files f join host.proposals p on p.id=f.proposal_id
       join host.grants g on g.id=p.grant_id
       where f.id=${id} and p.status='pending' and not g.revoked and ${pendingAvailable(tx, false, true)}`;
      assert(row?.bytes, 'not_found', 'Proposed file unavailable.', 404);
      const { accessDigest } = await resolveProposalAccess(tx, row.scope);
      assert(
        await currentProposal(tx, row.proposalId, accessDigest),
        'not_found',
        'Proposed file unavailable.',
        404,
      );
      return { bytes: row.bytes, type: preview ? 'image/webp' : row.type };
    });
  };
}

export async function clearInactiveFiles(tx: Transaction) {
  await tx`delete from agent_bridge.proposal_files f using host.proposals p,host.grants g
    where f.proposal_id=p.id and p.grant_id=g.id
    and (p.status<>'pending' or g.revoked or not (${pendingAvailable(tx, true, true)}))`;
}
