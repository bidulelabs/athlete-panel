import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { libraryFileSchema, workoutFileLimit } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recentChanges, changeDetails } from '../../plugins/training/history-read';
import { mutate, undoChange } from '../../plugins/training/service';
import {
  downloadFile,
  inspectFile,
  libraryOperations as ops,
  libraryUpload,
} from '../../plugins/training/file-library';

const url = isolatedDatabaseUrl();
const owner = { actor: 'owner' } as const;
const key = () => ({ idempotencyKey: randomUUID() });
const upload = async (name: string, bytes: Uint8Array, metadata = key()) =>
  libraryFileSchema.parse(await libraryUpload.handle({ name, bytes }, metadata, owner));
const original = downloadFile(false);
const image = () => sharp({ create: { width: 12, height: 10, channels: 3, background: 'blue' } });
const read = (...workoutIds: string[]) =>
  ops['workout-files']({ workoutIds, preparationOnly: false }, owner);
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
  await connection()`truncate training.workout_files,training.file_history,training.files,training.records,athlete.records,activity_records.records,host.changes,host.idempotency`;
});
afterAll(closeDatabase);
it('round trips original bytes, limits previews to still WebP and keeps imports private', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  for (const [ext, bytes] of [
    ['pdf', await pdf.save()],
    ['gif', await image().gif().toBuffer()],
    ['jpg', await image().jpeg().toBuffer()],
    ['webp', await image().webp().toBuffer()],
    ['png', await image().png().toBuffer()],
  ] as const) {
    const data = key();
    const file = await upload('circuit.' + ext, bytes, data);
    expect(await upload(file.name, bytes, data)).toEqual(file);
    expect((await original(file.id, owner)).bytes).toEqual(Buffer.from(bytes));
    await expect(original(file.id, { actor: 'agent' })).rejects.toMatchObject({ status: 403 });
    if (ext !== 'pdf') expect((await downloadFile(true)(file.id, owner)).type).toBe('image/webp');
  }
  const source = await pdf.save();
  const boundary = Buffer.alloc(workoutFileLimit, 32);
  // PDF comments can legally pad a file. Keep the EOF marker in the final 2 KiB.
  boundary.set(source.subarray(0, source.length - 5));
  boundary.set(Buffer.from('%%EOF'), workoutFileLimit - 5);
  expect((await inspectFile('at-limit.pdf', boundary)).type).toBe('application/pdf');
  for (const [name, bytes] of [
    ['fake.jpg', await image().png().toBuffer()],
    ['empty.gif', Buffer.alloc(0)],
    ['truncated.jpg', (await image().jpeg().toBuffer()).subarray(0, 100)],
    ['large.png', Buffer.alloc(workoutFileLimit + 1)],
    ['broken.pdf', Buffer.from('%PDF-1.6 %%EOF')],
  ] as const)
    await expect(inspectFile(name, bytes)).rejects.toMatchObject({ code: 'invalid_file' });
});
it('keeps homonymous exercises distinct across copies, removal, reset, undo, archive and purge', async () => {
  const file = await upload('squat.png', await image().png().toBuffer());
  const photo = await upload('log.jpg', await image().jpeg().toBuffer());
  const workoutId = randomUUID(),
    planId = randomUUID(),
    date = '2026-01-05';
  const row = { name: 'Squat' };
  const prep = {
    workoutId,
    exerciseId: 'slot-2',
    usage: 'preparation',
    fileId: file.id,
    remove: false,
  };
  const log = { ...prep, usage: 'log', fileId: photo.id };
  const command = (action: string, expectedRevision: number, values?: unknown) => ({
    action,
    id: workoutId,
    expectedRevision,
    ...(values ? { values } : {}),
  });
  const save = (commands: unknown[], fileEdits: unknown[] = []) =>
    mutate({ ...key(), commands, fileEdits });
  const undo = (id: string | null) => undoChange({ id, ...key() });
  await save(
    [
      { action: 'plan.create', values: { id: planId, title: 'Strength', startDate: date } },
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Circuit',
          sport: 'fitness_equipment',
          schedule: { kind: 'plan', planId, day: 1 },
          exercises: [row, row],
        },
      },
    ],
    [prep, prep],
  );
  expect(await read(workoutId)).toHaveLength(1);
  await save([command('workout.complete', 1, { status: 'completed', performedDate: date })], [log]);
  await save([
    command('workout.update', 2, {
      exercises: [
        { ...row, id: 'slot-2' },
        { ...row, id: 'slot-1' },
      ],
    }),
  ]);
  expect(await read(workoutId)).toHaveLength(2);
  for (const copy of [
    command('workout.duplicate', 3, { schedule: { kind: 'independent', date: '2026-01-15' } }),
    {
      action: 'plan.duplicate',
      id: planId,
      expectedRevision: 1,
      values: { title: 'Again', startDate: '2026-02-02' },
    },
  ]) {
    const result = await save([copy]);
    const id = result.changes.find((c) => c.entity === 'workout')!.id;
    expect(await read(id)).toMatchObject([
      { exerciseId: 'slot-2', usage: 'preparation', file: { id: file.id } },
    ]);
    await undo(result.id);
    expect(await read(id)).toHaveLength(0);
  }
  const manage = (action: string, revision: number, confirm = false) =>
    ops['manage-file']({ id: file.id, action, revision, confirm, ...key() }, owner);
  await manage('archive', 1);
  await expect(manage('delete', 2, true)).rejects.toMatchObject({ code: 'file_in_use' });
  expect(
    (
      await ops['file-library'](
        { archived: false, format: 'images', search: 'squat', offset: 0 },
        owner,
      )
    ).items,
  ).toHaveLength(0);
  await manage('restore', 2);
  const removed = await save([
    command('workout.update', 3, { exercises: [{ ...row, id: 'slot-1' }] }),
  ]);
  expect(await read(workoutId)).toMatchObject([
    { usage: 'log', exerciseName: 'Squat', file: { id: photo.id } },
  ]);
  await expect(
    save([command('workout.update', 4, { exercises: [{ id: 'slot-2', name: 'Replacement' }] })]),
  ).rejects.toMatchObject({ code: 'invalid_target' });
  const cleared = await save([command('workout.clearCompletion', 4)]);
  expect(await read(workoutId)).toHaveLength(0);
  expect((await original(photo.id, owner)).type).toBe('image/jpeg');
  await undo(cleared.id);
  expect(await read(workoutId)).toHaveLength(1);
  await expect(manage('delete', 3)).rejects.toMatchObject({ code: 'confirmation_required' });
  await manage('delete', 3, true);
  await expect(original(file.id, owner)).rejects.toMatchObject({ status: 404 });
  await expect(undo(removed.id)).rejects.toMatchObject({ code: 'undo_conflict' });
});
it('revises attachment-only edits, rejects stale writes and rolls back an undo of a purged original', async () => {
  const id = randomUUID();
  const file = await upload('stretch.png', await image().png().toBuffer());
  const link = {
    workoutId: id,
    usage: 'preparation',
    exerciseId: null,
    fileId: file.id,
    remove: false,
  };
  const edit = (expectedRevision: number, remove = false) =>
    mutate({
      ...key(),
      commands: [{ action: 'workout.update', id, expectedRevision, values: { title: 'Stretch' } }],
      fileEdits: [{ ...link, remove }],
    });
  await mutate({
    ...key(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Stretch',
          sport: 'fitness_equipment',
          schedule: { kind: 'independent', date: '2026-03-01' },
        },
      },
    ],
  });
  await edit(1);
  await expect(edit(1, true)).rejects.toMatchObject({ code: 'STALE_REVISION' });
  const result = await edit(2, true);
  expect((await recentChanges()).find((c) => c.id === result.id)).toMatchObject({
    affectedCount: 1,
    title: 'Updated Stretch',
  });
  expect((await changeDetails({ id: result.id })).workoutFileChanges).toEqual([id]);
  await ops['manage-file'](
    { id: file.id, action: 'delete', revision: 1, confirm: true, ...key() },
    owner,
  );
  await expect(undoChange({ ...key(), id: result.id })).rejects.toThrow('permanently deleted');
  expect(await read(id)).toHaveLength(0);
});
