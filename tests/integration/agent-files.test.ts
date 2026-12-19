import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { libraryFileSchema } from '@athlete-panel/contracts';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import {
  libraryOperations as ops,
  libraryUpload,
  downloadFile,
} from '../../plugins/training/file-library';
import { mutate } from '../../plugins/training/service';
import { stagedDownload } from '../../plugins/agent-bridge/proposal-files';
import { forgetExpiredReads } from '../../plugins/agent-bridge/planning-reads';
import {
  contextForToken,
  createGrant,
  applyProposal,
  preflightProposal,
  rejectProposal,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { loadWorkspace } from '../../instance/services';

const owner = { actor: 'owner' } as const;
const key = () => ({ idempotencyKey: randomUUID() });
const date = '2026-06-01';
const workoutId = randomUUID();
const exerciseId = randomUUID();
const create = {
  action: 'workout.create',
  values: {
    id: workoutId,
    title: 'Strength',
    sport: 'fitness_equipment',
    sportSubgroup: 'strength_training',
    schedule: { kind: 'independent', date },
    exercises: [
      { id: exerciseId, name: 'Squat' },
      { id: randomUUID(), name: 'Squat' },
    ],
  },
};
const complete = {
  action: 'workout.complete',
  id: workoutId,
  expectedRevision: 1,
  values: { status: 'completed', performedDate: date },
};
const target = { workoutId, exerciseId: null, usage: 'preparation' };
const gif = {
  name: 'squat.gif',
  bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
};
const upload = async (name: string) =>
  libraryFileSchema.parse(await libraryUpload.handle({ ...gif, name }, key(), owner));
const files = () =>
  ops['workout-files']({ workoutIds: [workoutId], preparationOnly: false }, owner);
const grant = (shared?: { id: string; revision: number }[]) =>
  createGrant({
    label: 'File test',
    version: 2,
    history: null,
    planning: {
      from: date,
      to: date,
      allowWorkoutLogs: true,
      ...(shared ? { workoutFiles: { shared } } : {}),
    },
  });
async function draft(token: string) {
  return {
    commands: [create],
    summary: 'Squat mobility',
    ...key(),
    contextDigest: (await contextForToken(token)).contextDigest,
    attachments: [{ ...target, upload: gif.name }],
  };
}
const url = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
});
afterAll(closeDatabase);
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,training.workout_files,training.file_history,training.files,training.records,host.changes,host.idempotency,athlete.records,activity_records.records`;
});
it('previews a new PDF, reuses a selected image and applies workout and exercise links only after confirmation', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const document = { name: 'circuit.pdf', bytes: Buffer.from(await pdf.save()) };
  const shared = await upload('stretch.gif');
  const other = await upload('private.gif');
  const { token } = await grant([{ id: shared.id, revision: shared.revision }]);
  const context = await contextForToken(token);
  expect(context.sharedWorkoutFiles).toEqual([shared]);
  expect(JSON.stringify(context)).not.toContain(other.id);
  expect(JSON.stringify(context)).not.toContain(other.name);
  const input = {
    ...(await draft(token)),
    commands: [create, complete],
    attachments: [
      { ...target, upload: document.name },
      { ...target, exerciseId, fileId: shared.id },
      { ...target, usage: 'log', exerciseId, upload: gif.name },
      { ...target, usage: 'log', upload: gif.name },
    ],
  };
  const uploads = [document, gif];
  await preflightProposal(token, input, uploads);
  expect(await connection()`select id from agent_bridge.proposal_files`).toHaveLength(0);
  const proposal = await submitProposal(token, input, uploads);
  expect(await submitProposal(token, input, uploads)).toEqual(proposal);
  await expect(
    submitProposal(token, input, [document, { ...gif, bytes: Buffer.from('changed') }]),
  ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  const ref = { id: proposal.id, digest: proposal.digest };
  const review = await reviewProposal(ref);
  expect(review.applicability).toBe('ready');
  expect(review.attachments).toHaveLength(4);
  const id = review.attachments![0].file.id;
  expect((await stagedDownload(false)(id, owner)).bytes).toEqual(document.bytes);
  await expect(downloadFile(false)(id, owner)).rejects.toMatchObject({ code: 'not_found' });
  expect(await files()).toEqual([]);
  expect((await loadWorkspace()).workouts).toHaveLength(0);
  const apply = { ...ref, reviewedContextDigest: review.currentContextDigest, ...key() };
  await expect(applyProposal(apply)).rejects.toMatchObject({ code: 'confirmation_required' });
  const change = await applyProposal({ ...apply, confirmedWorkoutFiles: true });
  expect((await applyProposal({ ...apply, confirmedWorkoutFiles: true })).id).toBe(change.id);
  expect((await downloadFile(false)(id, owner)).bytes).toEqual(document.bytes);
  expect(await files()).toHaveLength(4);
  expect((await files()).filter((a) => a.exerciseId === exerciseId)).toHaveLength(2);
  expect(await connection()`select id from agent_bridge.proposal_files`).toHaveLength(0);
  expect(await connection()`select id from training.files`).toHaveLength(4);
  await undoChange({ id: change.id, ...key() });
  expect(await files()).toHaveLength(0);
  expect((await downloadFile(false)(id, owner)).bytes).toEqual(document.bytes);
});
it('refuses old grants, guessed IDs, bad content, absent uploads and unrelated targets', async () => {
  const { token: legacy } = await grant();
  await expect(submitProposal(legacy, await draft(legacy), [gif])).rejects.toMatchObject({
    code: 'forbidden',
  });
  const { token } = await grant([]);
  const input = await draft(token);
  const other = await upload('private.gif');
  await expect(
    submitProposal(token, { ...input, attachments: [{ ...target, fileId: other.id }] }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submitProposal(token, input, [{ ...gif, bytes: Buffer.from('corrupt') }]),
  ).rejects.toMatchObject({ code: 'invalid_file' });
  await expect(submitProposal(token, input)).rejects.toMatchObject({ code: 'invalid_upload' });
  for (const patch of [
    { workoutId: randomUUID() },
    { usage: 'log' },
    { exerciseId: randomUUID() },
  ]) {
    await expect(
      preflightProposal(token, { ...input, attachments: [{ ...input.attachments[0], ...patch }] }, [
        gif,
      ]),
    ).rejects.toMatchObject({ code: 'invalid_target' });
  }
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
it('blocks archived or restored shares and refuses to import the rest of the proposal', async () => {
  const file = await upload('shared.gif');
  const { token } = await grant([{ id: file.id, revision: file.revision }]);
  const input = await draft(token);
  const { id, digest } = await submitProposal(
    token,
    { ...input, attachments: [...input.attachments, { ...target, fileId: file.id }] },
    [gif],
  );
  const review = await reviewProposal({ id, digest });
  for (const [i, action] of ['archive', 'restore'].entries()) {
    await ops['manage-file'](
      { action, id: file.id, revision: i + 1, confirm: false, ...key() },
      owner,
    );
    expect((await contextForToken(token)).sharedWorkoutFiles).toEqual([]);
    expect((await reviewProposal({ id, digest })).applicability).toBe('conflict');
    await expect(
      applyProposal({
        id,
        digest,
        ...key(),
        confirmedWorkoutFiles: true,
        reviewedContextDigest: review.currentContextDigest,
      }),
    ).rejects.toMatchObject({ code: 'unavailable_file' });
  }
  expect((await loadWorkspace()).workouts).toHaveLength(0);
  expect(await connection()`select id from training.files`).toHaveLength(1);
});
it('applies an attachment-only update with a revision and undoes it without losing the original', async () => {
  await mutate({ ...key(), commands: [create] });
  const { token } = await grant([]);
  const input = await draft(token);
  const update = {
    action: 'workout.update',
    id: workoutId,
    expectedRevision: 1,
    values: { title: create.values.title },
  };
  const { id, digest } = await submitProposal(token, { ...input, commands: [update] }, [gif]);
  const review = await reviewProposal({ id, digest });
  expect(review.attachments?.[0]).toMatchObject({
    workoutTitle: 'Strength',
    workoutDate: date,
    exerciseNumber: null,
  });
  const change = await applyProposal({
    id,
    digest,
    ...key(),
    confirmedWorkoutFiles: true,
    reviewedContextDigest: review.currentContextDigest,
  });
  expect((await loadWorkspace()).workouts[0]?.revision).toBe(2);
  expect(await files()).toHaveLength(1);
  await undoChange({ id: change.id, ...key() });
  expect(await files()).toHaveLength(0);
  expect(await connection()`select id from training.files`).toHaveLength(1);
});

it('reviews, applies and undoes a log file with access only to the performed day', async () => {
  const performedDate = '2026-06-02';
  const log = { ...complete, values: { ...complete.values, performedDate } };
  await mutate({ ...key(), commands: [create, log] });
  const before = (await loadWorkspace()).workouts[0]!;
  const { token } = await createGrant({
    label: 'Performed day only',
    version: 2,
    history: null,
    planning: {
      from: performedDate,
      to: performedDate,
      logOnly: 'workout.complete',
      includeNotes: false,
      allowStrengthLogs: true,
      allowWorkoutLogs: true,
      workoutFiles: { shared: [] },
    },
  });
  const input = {
    ...(await draft(token)),
    commands: [{ ...log, expectedRevision: before.revision }],
    attachments: [{ ...target, usage: 'log', exerciseId, upload: gif.name }],
  };
  await expect(preflightProposal(token, input, [gif])).resolves.toMatchObject({
    status: 'checked',
  });
  const { id, digest } = await submitProposal(token, input, [gif]);
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  expect(review.attachments?.[0]).toMatchObject({ workoutDate: performedDate, exerciseId });
  const change = await applyProposal({
    id,
    digest,
    ...key(),
    confirmedWorkoutFiles: true,
    reviewedContextDigest: review.currentContextDigest,
  });
  expect(change.changes).toMatchObject([
    { beforeEffectiveDate: performedDate, afterEffectiveDate: performedDate },
  ]);
  expect(await files()).toMatchObject([{ usage: 'log', exerciseId }]);
  await undoChange({ id: change.id, ...key() });
  expect(await files()).toHaveLength(0);
  expect((await loadWorkspace()).workouts[0]).toMatchObject({
    schedule: before.schedule,
    completion: before.completion,
  });
});

it('keeps mixed file edits on a completed workout restricted to the owner and scheduled day', async () => {
  const scheduled = {
    ...create,
    values: { ...create.values, schedule: { kind: 'independent', date: '2026-05-31' } },
  };
  await mutate({ ...key(), commands: [scheduled, complete] });
  const { token } = await grant([]);
  const input = await draft(token);
  const update = {
    action: 'workout.update',
    id: workoutId,
    expectedRevision: 1,
    values: { title: create.values.title },
  };
  const logFile = { ...target, usage: 'log', upload: gif.name };
  for (const proposal of [
    { ...input, commands: [update] },
    { ...input, commands: [update, complete], attachments: [logFile, ...input.attachments] },
  ]) {
    await expect(preflightProposal(token, proposal, [gif])).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  }
  const file = await upload('shared.gif');
  const edit = { ...target, fileId: file.id, remove: false };
  const saved = await mutate({
    ...key(),
    commands: [update, complete],
    fileEdits: [{ ...edit, usage: 'log' }, edit],
  });
  expect(saved.changes).toMatchObject([
    {
      beforeEffectiveDate: scheduled.values.schedule.date,
      afterEffectiveDate: scheduled.values.schedule.date,
    },
  ]);
});

it('rolls back all edits if staged bytes differ from the reviewed upload', async () => {
  const { token } = await grant([]);
  const { id, digest } = await submitProposal(token, await draft(token), [gif]);
  const review = await reviewProposal({ id, digest });
  await connection()`update agent_bridge.proposal_files set original=${Buffer.alloc(gif.bytes.length)} where proposal_id=${id}`;
  await expect(
    applyProposal({
      id,
      digest,
      ...key(),
      confirmedWorkoutFiles: true,
      reviewedContextDigest: review.currentContextDigest,
    }),
  ).rejects.toMatchObject({ code: 'digest_mismatch' });
  expect((await loadWorkspace()).workouts).toHaveLength(0);
  expect(await connection()`select id from training.files`).toHaveLength(0);
  expect(await connection()`select id from agent_bridge.proposal_files`).toHaveLength(1);
});

it.each(['reject', 'revoke', 'expire', 'replace'])(
  'clears pending originals on %s',
  async (reason) => {
    const { token, grant: access } = await grant([]);
    const input = await draft(token);
    const { id, digest } = await submitProposal(token, input, [gif]);
    const review = await reviewProposal({ id, digest });
    const fileId = review.attachments![0].file.id;
    expect((await stagedDownload(true)(fileId, owner)).type).toBe('image/webp');
    if (reason === 'reject') await rejectProposal({ id });
    if (reason === 'revoke') await revokeGrant({ id: access.id });
    if (reason === 'expire') {
      await connection()`update host.proposals set created_at=now()-interval '8 days' where id=${id}`;
      await forgetExpiredReads();
    }
    if (reason === 'replace') {
      const replacement = await submitProposal(token, {
        ...input,
        ...key(),
        attachments: undefined,
        replaces: [id],
        title: 'Without files',
      });
      await applyProposal({ id: replacement.id, digest: replacement.digest, ...key() });
    }
    await expect(stagedDownload(false)(fileId, owner)).rejects.toMatchObject({ code: 'not_found' });
    expect(await connection()`select id from agent_bridge.proposal_files`).toHaveLength(0);
    expect(await connection()`select id from training.files`).toHaveLength(0);
  },
);
