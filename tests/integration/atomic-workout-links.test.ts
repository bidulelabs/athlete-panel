import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { libraryFileSchema, type WorkspaceState } from '@athlete-panel/contracts';
import { persistAndAudit } from '../../instance/commit';
import { loadWorkspace, repositories } from '../../instance/services';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { libraryOperations, libraryUpload } from '../../plugins/training/file-library';
import {
  idempotent,
  mutate,
  previewOwnerWorkoutLinks,
  undoChange,
} from '../../plugins/training/public/server';
import { weeklySummary } from '../../plugins/training/public/shared';
import { atomicWorkoutLinks } from '../fixtures/atomic-workout-links';
import { matchWeek } from '../fixtures/garmin-matches';
import { isolatedDatabaseUrl } from '../support/test-database';

const db = isolatedDatabaseUrl();
const owner = { actor: 'owner' } as const;
const { state, steady, recovery, river, town, jog, commands, link } = atomicWorkoutLinks();
const key = () => ({ idempotencyKey: randomUUID() });
const nextWeek = '2026-10-12';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = db;
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate training.workout_files,training.file_history,training.files,training.records,athlete.records,activity_records.records,host.changes,host.idempotency`;
  await transaction(async (tx) => {
    await repositories.activity.saveMany('activity', state.activities, tx);
    const partial = {
      ...steady,
      revision: steady.revision - 1,
      exercises: [{ id: 'slot-1', name: 'Calf raise' }],
      notes: 'Private session note',
      completion: {
        ...steady.completion!,
        strengthSets: { 'slot-1': { exerciseName: 'Calf raise', reps: [10, 9] } },
        strengthLoads: { 'slot-1': { exerciseName: 'Calf raise', weightKg: 12 } },
      },
    };
    await repositories.workout.saveMany(
      'workout',
      state.workouts.map((w) => (w.id === steady.id ? partial : w)),
      tx,
    );
  });
  await attachFiles();
});

// Exercise the real domain transaction, audit, idempotency and Undo without
// depending on the separate Agent Bridge selection and authorization workflow.
async function save(idempotencyKey: string, actions = [link]) {
  return transaction((tx) =>
    idempotent(tx, idempotencyKey, { commands, actions }, async () => {
      const current = await loadWorkspace(tx);
      const { changes } = previewOwnerWorkoutLinks(current, actions, commands);
      return persistAndAudit(
        tx,
        changes,
        'Correct the run, link the recording and shorten recovery',
        'agent',
      );
    }),
  );
}
const audits = () =>
  connection()`select id, actor, changes, undo_id from host.changes where actor='agent'`;
const workout = (data: WorkspaceState, id: string) => data.workouts.find((w) => w.id === id)!;

async function attachFiles() {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } })
    .png()
    .toBuffer();
  const file = libraryFileSchema.parse(
    await libraryUpload.handle({ name: 'route.png', bytes }, key(), owner),
  );
  await mutate({
    ...key(),
    commands: [
      {
        action: 'workout.update',
        id: steady.id,
        expectedRevision: steady.revision - 1,
        values: { title: steady.title },
      },
      {
        action: 'workout.complete',
        id: steady.id,
        expectedRevision: steady.revision - 1,
        values: {
          status: 'partial',
          performedDate: steady.completion!.performedDate,
          reason: steady.completion!.reason,
        },
      },
    ],
    fileEdits: ['preparation', 'log'].map((usage) => ({
      fileId: file.id,
      workoutId: steady.id,
      exerciseId: null,
      remove: false,
      usage,
    })),
  });
}

it('commits two workouts as one audit and restores the entire private manual result and both weeks', async () => {
  const files = () =>
    libraryOperations['workout-files']({ workoutIds: [steady.id], preparationOnly: false }, owner);
  const attachments = await files();
  expect(attachments).toHaveLength(2);
  const before = await loadWorkspace();
  const original = workout(before, steady.id);
  const first = weeklySummary(before, matchWeek);
  const next = weeklySummary(before, nextWeek);
  expect(first.actual.durationSeconds.value).toBe(244 * 60);
  expect(next.planned.durationSeconds.value).toBe(45 * 60);
  const preview = previewOwnerWorkoutLinks(before, [link], commands);
  expect(await loadWorkspace()).toEqual(before);
  expect(await audits()).toHaveLength(0);
  const retry = randomUUID();
  const id = await save(retry);
  expect(await save(retry)).toBe(id);
  const entries = await audits();
  expect(entries).toHaveLength(1);
  const [entry] = entries;
  expect(entry).toMatchObject({ id, changes: preview.changes, undo_id: null });
  expect(entry.changes).toHaveLength(2);
  const saved = await loadWorkspace();
  expect(saved.activities).toEqual(before.activities);
  expect(workout(saved, recovery.id)).toEqual({ ...recovery, revision: 2, durationSeconds: 1800 });
  const linked = workout(saved, steady.id);
  const { elevationGainMeters, ...manual } = original.completion!;
  expect(elevationGainMeters).toBe(25);
  expect(linked).toEqual({
    ...original,
    revision: steady.revision + 1,
    sportSubgroup: null,
    completion: {
      ...manual,
      source: 'garmin',
      activityId: river.id,
      linkMethod: 'manual',
      durationSeconds: 2520,
      distanceMeters: river.distanceMeters,
    },
  });
  const week = weeklySummary(saved, matchWeek);
  expect(week.actual.durationSeconds.value).toBe(204 * 60);
  expect(week.planned).toEqual(first.planned);
  for (const run of [town, river])
    expect(week.recordedSessions.filter((s) => s.id === run.id)).toHaveLength(1);
  expect(week.recordedSessions.some((s) => s.id === steady.id)).toBe(false);
  expect(weeklySummary(saved, nextWeek).planned.durationSeconds.value).toBe(30 * 60);
  expect(await files()).toEqual(attachments);

  const request = { id, ...key() };
  const undo = await undoChange(request);
  expect(undo.changes).toHaveLength(2);
  expect(await undoChange(request)).toEqual(undo);
  expect(await audits()).toMatchObject([{ id, undo_id: undo.id }]);
  const restored = await loadWorkspace();
  for (const w of before.workouts)
    expect(workout(restored, w.id)).toEqual(
      [steady.id, recovery.id].includes(w.id) ? { ...w, revision: w.revision + 2 } : w,
    );
  expect(restored.activities).toEqual(before.activities);
  expect(weeklySummary(restored, matchWeek)).toEqual(first);
  expect(weeklySummary(restored, nextWeek)).toEqual(next);
  expect(await files()).toEqual(attachments);
});

it.each(['partial result', 'recovery prescription'])(
  'blocks whole-batch Undo after a later edit to the %s',
  async (edit) => {
    const id = await save(randomUUID());
    await mutate({
      ...key(),
      commands: [
        edit === 'partial result'
          ? {
              action: 'workout.complete',
              id: steady.id,
              expectedRevision: steady.revision + 1,
              values: {
                status: 'partial',
                performedDate: river.localDate,
                reason: steady.completion!.reason,
                rpe: 6,
              },
            }
          : {
              action: 'workout.update',
              id: recovery.id,
              expectedRevision: recovery.revision + 1,
              values: { durationSeconds: 1500 },
            },
      ],
    });
    const current = await loadWorkspace();
    await expect(undoChange({ id, ...key() })).rejects.toMatchObject({
      code: 'undo_conflict',
      status: 409,
    });
    expect(await loadWorkspace()).toEqual(current);
    expect(await audits()).toMatchObject([{ id, undo_id: null }]);
  },
);

it('saves and undoes both explicit edits after skipping every recording', async () => {
  const before = await loadWorkspace();
  const original = workout(before, steady.id);
  const id = await save(randomUUID(), []);
  const saved = await loadWorkspace();
  expect(workout(saved, steady.id)).toEqual({
    ...original,
    revision: steady.revision + 1,
    sportSubgroup: null,
  });
  expect(weeklySummary(saved, matchWeek).actual).toEqual(weeklySummary(before, matchWeek).actual);
  expect(workout(saved, recovery.id).durationSeconds).toBe(1800);
  await undoChange({ id, ...key() });
  const restored = await loadWorkspace();
  expect(workout(restored, steady.id)).toEqual({ ...original, revision: steady.revision + 2 });
  expect(workout(restored, recovery.id)).toEqual({ ...recovery, revision: recovery.revision + 2 });
});

it.each(['claimed', 'revised', 'recovery edited'])(
  'refuses a stale selection without saving any of the edits after the recording or plan changes (%s)',
  async (change) => {
    const initial = await loadWorkspace();
    expect(previewOwnerWorkoutLinks(initial, [link], commands).changes).toHaveLength(2);
    if (change === 'revised')
      await transaction((tx) =>
        repositories.activity.saveMany(
          'activity',
          [{ ...river, revision: river.revision + 1, durationSeconds: 2500 }],
          tx,
        ),
      );
    else
      await mutate({
        ...key(),
        commands: [
          change === 'claimed'
            ? {
                action: 'workout.link',
                id: jog.id,
                expectedRevision: jog.revision,
                activityId: river.id,
              }
            : {
                action: 'workout.update',
                id: recovery.id,
                expectedRevision: recovery.revision,
                values: { durationSeconds: 2100 },
              },
        ],
      });
    const current = await loadWorkspace();
    const code =
      change === 'claimed'
        ? 'ALREADY_LINKED'
        : change === 'revised'
          ? 'INVALID_LINK'
          : 'STALE_REVISION';
    await expect(save(randomUUID())).rejects.toMatchObject({ code });
    expect(await loadWorkspace()).toEqual(current);
    expect(await audits()).toHaveLength(0);
  },
);
