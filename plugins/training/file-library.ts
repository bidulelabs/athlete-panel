import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import {
  fileOperations,
  fileUploadSchema,
  workoutFileLimit,
  libraryFileSchema,
  type LibraryFile,
  type AgentLibraryQuery,
  type LibraryRevision,
  type FileEdit,
} from '@athlete-panel/contracts';
import { transaction, readTransaction, type Transaction } from '../../packages/host/src/db';
import { idempotent } from '../../packages/host/src/idempotency';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { AppError, assert } from '../../packages/host/src/errors';
import type { UploadOperation, OperationContext } from '../../packages/plugin-sdk/src';

function owner(context: OperationContext) {
  assert(
    !isPublicDemo() && context.actor === 'owner',
    'forbidden',
    'This library is private.',
    403,
  );
}
const extensions: Record<string, LibraryFile['type']> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};
async function validatePdf(buffer: Buffer) {
  if (buffer.subarray(0, 5).toString() !== '%PDF-' || !buffer.subarray(-2048).includes('%%EOF'))
    throw Error();
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(buffer, {
    updateMetadata: false,
    throwOnInvalidObject: true,
  });
  if (!doc.getPageCount() || doc.getPageCount() > 1000) throw Error();
}
export async function inspectFile(name: string, bytes: Uint8Array) {
  const type = extensions[name.slice(name.lastIndexOf('.')).toLowerCase()];
  assert(
    type && bytes.length > 0 && bytes.length <= workoutFileLimit,
    'invalid_file',
    'Choose a PDF, JPEG, PNG, WebP or GIF up to 20 MiB.',
  );
  const buffer = Buffer.from(bytes);
  try {
    if (type === 'application/pdf') {
      await validatePdf(buffer);
      return { type, thumbnail: null };
    }
    const { default: sharp } = await import('sharp');
    const options = { limitInputPixels: 50_000_000, failOn: 'warning' as const };
    const image = sharp(buffer, options);
    const meta = await image.metadata();
    const frames = meta.pages ?? 1;
    if (
      type !== 'image/' + meta.format ||
      frames > 500 ||
      frames * meta.width * meta.height > 100_000_000 ||
      (frames > 1 && meta.format !== 'gif')
    )
      throw Error();
    if (frames > 1)
      await sharp(buffer, { ...options, limitInputPixels: 100_000_000, animated: true })
        .resize({ width: 8, height: 8, fit: 'inside', withoutEnlargement: true })
        .raw()
        .toBuffer();
    const thumbnail = await image
      .rotate()
      .resize({ width: 240, height: 180, fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    return { type, thumbnail };
  } catch {
    throw new AppError(
      'invalid_file',
      'Cannot read this file. Check its format, dimensions and page count. Protected PDFs are not supported.',
      400,
    );
  }
}
// The caller checks the library grant. Only active originals can leave Training.
export async function activeLibraryPage(
  tx: Transaction,
  { search, format, offset }: AgentLibraryQuery,
  manage: boolean,
) {
  const rows = await tx<(LibraryFile & { sha256: string; unused?: boolean })[]>`
    select id,name,media_type as type,size,archived,revision,digest as sha256
    ${manage ? tx`,not exists(select 1 from training.workout_files l where l.file_id=f.id) as unused` : tx``}
    from training.files f where not archived and strpos(lower(name),lower(${search}))>0
    ${formatFilter(tx, format)}
    order by created_at desc,id limit 25 offset ${offset}`;
  return { items: rows.slice(0, 24), nextOffset: rows.length > 24 ? offset + 24 : null };
}
function formatFilter(tx: Transaction, format: AgentLibraryQuery['format']) {
  return format === 'all'
    ? tx``
    : format === 'images'
      ? tx`and media_type like 'image/%'`
      : tx`and media_type=${format === 'pdf' ? 'application/pdf' : 'image/gif'}`;
}

export async function activeLibraryOriginal(tx: Transaction, { id, revision }: LibraryRevision) {
  const [file] = await tx<{ bytes: Buffer; type: LibraryFile['type']; digest: string }[]>`
    select original as bytes,media_type as type,digest from training.files
    where id=${id} and revision=${revision} and not archived`;
  assert(file, 'unavailable_file', 'File unavailable or changed. Search the library again.', 409);
  return file;
}

// Resolve only the exact revisions approved for selected access or pinned by a proposal.
export async function selectedFiles(tx: Transaction, refs: { id: string; revision: number }[]) {
  if (!refs.length) return [];
  const rows = await tx<LibraryFile[]>`select id,name,media_type as type,size,archived,revision
    from training.files where id=any(${refs.map((f) => f.id)}::uuid[]) and not archived`;
  return rows.filter((row) =>
    refs.some((ref) => ref.id === row.id && ref.revision === row.revision),
  );
}

// Callers limit returned targets to the grant. Cleanup must count even undated uses.
export async function selectedFileLinks(tx: Transaction, ids: string[]) {
  if (!ids.length) return [];
  return tx<
    (Omit<FileEdit, 'remove'> & { exerciseName: string | null })[]
  >`select file_id as "fileId", workout_id as "workoutId",exercise_id as "exerciseId",exercise_name as "exerciseName",usage
    from training.workout_files where file_id=any(${ids}::uuid[]) order by workout_id,exercise_id,usage,file_id`;
}

export async function deleteUnusedOriginal(
  tx: Transaction,
  { id, revision }: Pick<LibraryFile, 'id' | 'revision'>,
) {
  const [file] = await tx`select revision from training.files where id=${id} for update`;
  assert(
    file?.revision === revision,
    'stale_revision',
    'This file changed. Refresh your library.',
    409,
  );
  const uses = await tx`select 1 from training.workout_files where file_id=${id} limit 1`;
  assert(
    !uses.length,
    'file_in_use',
    'Detach this file from all workouts before deleting it.',
    409,
  );
  await tx`delete from training.files where id=${id}`;
}

export async function saveOriginal(
  tx: Transaction,
  file: { id: string; name: string; type: LibraryFile['type']; digest: string },
  original: Buffer,
  thumbnail: Buffer | null,
) {
  await tx`insert into training.files(id,name,media_type,size,digest,original,thumbnail)
  values(${file.id},${file.name},${file.type},${original.length},${file.digest},${original},${thumbnail})`;
}

export const libraryUpload: UploadOperation = {
  maxBytes: workoutFileLimit,
  async handle(file, metadata, context) {
    owner(context);
    const { idempotencyKey } = fileUploadSchema.parse(metadata);
    const { name, bytes } = file;
    const { type, thumbnail } = await inspectFile(name, bytes);
    const digest = createHash('sha256').update(bytes).digest('hex');
    return transaction(async (tx) => {
      const result = await idempotent(
        tx,
        idempotencyKey,
        { operation: 'file-upload', digest, name },
        async () => {
          const id = randomUUID();
          await saveOriginal(tx, { id, name, type, digest }, Buffer.from(bytes), thumbnail);
          return { id };
        },
      );
      const [row] =
        await tx`select id,name,media_type as type,size,archived,revision from training.files where id=${result.id}`;
      assert(row, 'not_found', 'This file has been deleted.', 404);
      return libraryFileSchema.parse(row);
    });
  },
};
export function downloadFile(preview: boolean) {
  return async (input: string, context: OperationContext) => {
    owner(context);
    const id = z.uuid().parse(input);
    return readTransaction(async (tx) => {
      const [file] = await tx<
        { bytes: Buffer; type: string }[]
      >`select ${tx(preview ? 'thumbnail' : 'original')} as bytes,media_type as type from training.files where id=${id}`;
      assert(file?.bytes, 'not_found', 'The file is unavailable.', 404);
      return { bytes: file.bytes, type: preview ? 'image/webp' : file.type };
    });
  };
}
export const libraryOperations = {
  'file-library': async (body: unknown, context: OperationContext) => {
    owner(context);
    const { archived, format, search, offset } = fileOperations['file-library'].input.parse(body);
    return readTransaction(async (tx) => {
      const rows =
        await tx`select id,name,media_type as type,size,archived,revision from training.files
 where archived=${archived} and strpos(lower(name),lower(${search}))>0
 ${formatFilter(tx, format)}
 order by created_at desc,id limit 25 offset ${offset}`;
      return { items: rows.slice(0, 24), more: rows.length > 24 };
    });
  },
  'file-uses': async (body: unknown, context: OperationContext) => {
    owner(context);
    const { id } = fileOperations['file-uses'].input.parse(body);
    return readTransaction(
      (tx) =>
        tx`select l.workout_id as "workoutId",l.exercise_id as "exerciseId",l.exercise_name as "exerciseName",l.usage,r.data->>'title' as title from training.workout_files l join training.records r on r.kind='workout' and r.id=l.workout_id where l.file_id=${id} order by title`,
    );
  },
  'manage-file': async (body: unknown, context: OperationContext) => {
    owner(context);
    const input = fileOperations['manage-file'].input.parse(body);
    const { id, revision, action, confirm, idempotencyKey } = input;
    return transaction((tx) =>
      idempotent(tx, idempotencyKey, { operation: 'manage-file', input }, async () => {
        if (action === 'delete') {
          assert(confirm, 'confirmation_required', 'Confirm permanent deletion.');
          await deleteUnusedOriginal(tx, input);
        } else {
          const updated =
            await tx`update training.files set archived=${action === 'archive'},revision=revision+1 where id=${id} and revision=${revision} returning id`;
          assert(updated.length, 'stale_revision', 'This file changed. Refresh your library.', 409);
        }
        return { ok: true };
      }),
    );
  },
  'workout-files': async (body: unknown, context: OperationContext) => {
    owner(context);
    const { workoutIds, preparationOnly } = fileOperations['workout-files'].input.parse(body);
    return readTransaction(
      (
        tx,
      ) => tx`select l.workout_id as "workoutId",l.exercise_id as "exerciseId",l.exercise_name as "exerciseName",l.usage,
 jsonb_build_object('id',f.id,'name',f.name,'size',f.size,'type',f.media_type,'archived',f.archived,'revision',f.revision) as file
 from training.workout_files l join training.files f on f.id=l.file_id where l.workout_id=any(${workoutIds}::text[]) ${preparationOnly ? tx`and l.usage='preparation'` : tx``} order by f.created_at,f.id`,
    );
  },
};
