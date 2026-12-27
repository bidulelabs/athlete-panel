import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import sharp from 'sharp';
import { libraryFileSchema } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { libraryOperations, libraryUpload } from '../../plugins/training/file-library';
import { mutate, undoChange } from '../../plugins/training/service';
import { weeklySummary } from '../../plugins/training/summary';
import { recordedRuns } from '../fixtures/recorded-sport';
import { isolatedDatabaseUrl } from '../support/test-database';

const url = isolatedDatabaseUrl();
const owner = { actor: 'owner' } as const;
const key = () => ({ idempotencyKey: randomUUID() });
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate training.workout_files,training.file_history,training.files,training.records,athlete.records,activity_records.records,host.changes,host.idempotency`;
});
afterAll(closeDatabase);

it('saves and undoes both classifications together, retaining files and refusing to replace later results', async () => {
  const {
    activity,
    commands,
    link,
    manual,
    partial,
    pending,
    week,
    completedCorrection,
    partialCorrection,
  } = recordedRuns();
  await transaction((tx) => recordsRepository.saveMany('activity', [activity], tx));
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } })
    .png()
    .toBuffer();
  const file = libraryFileSchema.parse(
    await libraryUpload.handle({ name: 'route.png', bytes }, key(), owner),
  );
  const attachment = { fileId: file.id, exerciseId: null, remove: false };
  await mutate({
    ...key(),
    commands: [...commands, link],
    fileEdits: [
      { ...attachment, workoutId: manual, usage: 'log' },
      { ...attachment, workoutId: partial, usage: 'preparation' },
    ],
  });
  const readFiles = () =>
    libraryOperations['workout-files'](
      { workoutIds: [manual, partial], preparationOnly: false },
      owner,
    );
  const files = await readFiles();
  expect(files).toHaveLength(2);
  const before = await loadWorkspace();
  const totals = weeklySummary(before, week);

  await expect(
    mutate({
      ...key(),
      commands: [completedCorrection, { ...partialCorrection, expectedActivityRevision: 2 }],
    }),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await loadWorkspace()).toEqual(before);
  const request = { ...key(), commands: [completedCorrection, partialCorrection] };
  const saved = await mutate(request);
  expect(saved.changes).toHaveLength(2);
  expect(await mutate(request)).toEqual(saved);
  const after = await loadWorkspace();
  expect(after.activities).toEqual(before.activities);
  expect(weeklySummary(after, week).actual).toEqual(totals.actual);
  expect(weeklySummary(after, week).sportBreakdown).not.toEqual(totals.sportBreakdown);
  expect(await readFiles()).toEqual(files);

  await undoChange({ ...key(), id: saved.id });
  const undone = await loadWorkspace();
  expect(weeklySummary(undone, week)).toEqual(totals);
  expect(undone.activities).toEqual(before.activities);
  for (const w of before.workouts) {
    expect(undone.workouts.find((x) => x.id === w.id)).toEqual(
      w.id === pending ? w : { ...w, revision: 3 },
    );
  }
  expect(await readFiles()).toEqual(files);

  const again = await mutate({
    ...key(),
    commands: request.commands.map((c) => ({ ...c, expectedRevision: 3 })),
  });
  await mutate({
    ...key(),
    commands: [
      {
        action: 'workout.complete',
        id: manual,
        expectedRevision: 4,
        values: { status: 'completed', performedDate: week, rpe: 4 },
      },
    ],
  });
  const edited = await loadWorkspace();
  await expect(undoChange({ ...key(), id: again.id })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
  expect(await loadWorkspace()).toEqual(edited);
  expect(await readFiles()).toEqual(files);
});

it('undoes a correction and a new link as one change, restoring the manual partial result', async () => {
  const { activity, commands, link, partial, partialCorrection, week } = recordedRuns();
  const streetRun = { ...activity, sportSubgroup: 'street_running' };
  await transaction((tx) => recordsRepository.saveMany('activity', [streetRun], tx));
  await mutate({ ...key(), commands });
  const before = await loadWorkspace();
  const original = before.workouts.find((w) => w.id === partial)!;
  expect(original.completion).toMatchObject({ source: 'manual', durationSeconds: 2400 });
  const saved = await mutate({
    ...key(),
    commands: [link, { ...partialCorrection, expectedActivityRevision: null }],
  });
  expect(saved.changes).toHaveLength(1);
  const linked = await loadWorkspace();
  expect(weeklySummary(linked, week).actual.durationSeconds.value).toBe(5220);
  await undoChange({ ...key(), id: saved.id });
  const undone = await loadWorkspace();
  expect(undone.workouts.find((w) => w.id === partial)).toEqual({ ...original, revision: 3 });
  expect(undone.activities).toEqual(before.activities);
  expect(weeklySummary(undone, week)).toEqual(weeklySummary(before, week));
});
