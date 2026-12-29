import { changeWorkoutDates } from '../../plugins/agent-bridge/connections';
import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import {
  agentProposalCommandsSchema,
  storedAgentProposalCommandsSchema,
  proposalSubmissionSchema,
  libraryFileSchema,
} from '@athlete-panel/contracts';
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
  libraryForToken,
  libraryDownloadForToken,
  contextForToken,
  applyProposal,
  preflightProposal,
  rejectProposal,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { POST } from '../../apps/web/app/api/agent/[operation]/route';
import { loadWorkspace } from '../../instance/services';

vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-06-01',
}));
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
const grant = (files: { id: string; revision: number }[] | 'all' = 'all') =>
  pairAgent({ label: 'File test', files, workoutDates: { from: date, to: date } });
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
it('refuses Plan attachments, guessed IDs, bad content, absent uploads and unrelated targets', async () => {
  const { token: plan } = await pairAgent({ role: 'Plan' });
  await expect(submitProposal(plan, await draft(plan), [gif])).rejects.toMatchObject({
    code: 'forbidden',
  });
  const { token } = await grant([refOf(await upload('selected.gif'))]);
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
  const { token } = await grant();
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

it('requires both workout days to review, apply and undo a log file', async () => {
  const performedDate = date;
  const scheduledDate = '2026-05-31';
  const scheduled = {
    ...create,
    values: { ...create.values, schedule: { kind: 'independent', date: scheduledDate } },
  };
  const log = complete;
  await mutate({ ...key(), commands: [scheduled, log] });
  const before = (await loadWorkspace()).workouts[0]!;
  const restricted = await grant();
  await expect(
    preflightProposal(
      restricted.token,
      {
        ...(await draft(restricted.token)),
        commands: [{ ...log, expectedRevision: before.revision }],
        attachments: [{ ...target, usage: 'log', exerciseId, upload: gif.name }],
      },
      [gif],
    ),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  const { token } = await pairAgent({ workoutDates: { from: scheduledDate, to: performedDate } });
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
  const { token } = await grant();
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
      code: 'out_of_scope',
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
  const { token } = await grant();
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

it('invalidates staged previews and downloads after an approval edit', async () => {
  const { token, grant: access } = await grant();
  const input = await draft(token);
  const { id, digest } = await submitProposal(token, input, [gif]);
  const review = await reviewProposal({ id, digest });
  const file = review.attachments![0].file.id;
  await changeWorkoutDates({
    id: access.id,
    previous: { from: date, to: date },
    dates: { from: null, to: null },
  });
  for (const preview of [true, false])
    await expect(stagedDownload(preview)(file, owner)).rejects.toMatchObject({ code: 'not_found' });
  await expect(applyProposal({ id, digest, ...key() })).rejects.toMatchObject({
    code: 'invalid_grant',
  });
  expect(await connection()`select id from training.files`).toHaveLength(0);
});

it.each(['reject', 'revoke', 'expire', 'replace'])(
  'clears pending originals on %s',
  async (reason) => {
    const { token, grant: access } = await grant();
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

const refOf = ({ id, revision }: { id: string; revision: number }) => ({ id, revision });
const update = {
  action: 'workout.update',
  id: workoutId,
  expectedRevision: 1,
  values: { title: create.values.title },
};
async function currentReview({ id, digest }: { id: string; digest: string }) {
  const review = await reviewProposal({ id, digest });
  expect(review.conflicts).toEqual([]);
  return {
    review,
    apply: { id, digest, ...key(), reviewedContextDigest: review.currentContextDigest },
  };
}

it('limits managed links to selected files and dates, including another use on an undated plan', async () => {
  const primary = await upload('original.gif'),
    next = await upload('new.gif'),
    secret = await upload('private.gif');
  const planId = randomUUID(),
    other = randomUUID();
  const link = { ...target, exerciseId, fileId: primary.id };
  await mutate({
    ...key(),
    commands: [
      create,
      { action: 'plan.create', values: { id: planId, title: 'Private plan', startDate: null } },
      {
        ...create,
        values: { ...create.values, id: other, schedule: { kind: 'plan', planId, day: 1 } },
      },
    ],
    fileEdits: [
      { ...link, remove: false },
      { ...link, workoutId: other, remove: false },
      { ...target, fileId: secret.id, remove: false },
    ],
  });
  const full = await grant();
  const wholePage = await libraryForToken(full.token, { includeLinks: true });
  expect(wholePage.links).toContainEqual(link);
  expect(JSON.stringify(wholePage)).not.toContain(other);
  expect(JSON.stringify(wholePage)).not.toContain('Private plan');
  const shared = [primary, next].map(refOf);
  const swap = { ...link, fileId: next.id, replacesFileId: primary.id };
  const { token } = await grant(shared);
  const context = await contextForToken(token);
  expect(context.sharedWorkoutFileLinks).toEqual([link]);
  expect(JSON.stringify(context)).not.toContain(secret.id);
  const request = { ...(await draft(token)), commands: [update], attachments: [swap] };
  await expect(
    submitProposal(token, { ...request, attachments: [{ ...swap, replacesFileId: secret.id }] }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    submitProposal(token, { ...request, deleteUnusedFileIds: [primary.id] }),
  ).rejects.toMatchObject({ code: 'file_in_use' });
  const { review, apply } = await currentReview(await submitProposal(token, request));
  expect(review.attachments).toMatchObject([
    { previous: primary, file: next, exerciseName: 'Squat', usage: 'preparation' },
  ]);
  const result = await applyProposal({ ...apply, confirmedWorkoutFiles: true });
  expect(await ops['file-uses']({ id: primary.id }, owner)).toMatchObject([{ workoutId: other }]);
  expect(await ops['file-uses']({ id: next.id }, owner)).toMatchObject([{ workoutId, exerciseId }]);
  expect(await files()).toHaveLength(2);
  await undoChange({ id: result.id, ...key() });
  expect(await ops['file-uses']({ id: primary.id }, owner)).toHaveLength(2);
});

it('keeps the original through failed and rejected PDF swaps and allows skipping permanent deletion', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const document = { name: 'guide.pdf', bytes: Buffer.from(await pdf.save()) };
  const old = await upload('original.gif');
  await mutate({
    ...key(),
    commands: [create],
    fileEdits: [{ ...target, fileId: old.id, remove: false }],
  });
  const { token } = await grant([refOf(old)]);
  const input = {
    ...(await draft(token)),
    commands: [update],
    attachments: [{ ...target, upload: document.name, replacesFileId: old.id }],
    deleteUnusedFileIds: [old.id],
  };
  await expect(
    submitProposal(token, input, [{ ...document, bytes: Buffer.from('bad') }]),
  ).rejects.toMatchObject({ code: 'invalid_file' });
  const rejected = await submitProposal(token, input, [document]);
  await rejectProposal({ id: rejected.id });
  expect(await files()).toMatchObject([{ file: old }]);
  const { review, apply } = await currentReview(
    await submitProposal(token, { ...input, ...key() }, [document]),
  );
  expect(review.fileDeletes).toEqual([{ ...old, remainingUses: 0 }]);
  expect(review.attachments).toMatchObject([{ previous: old, file: { name: document.name } }]);
  await expect(applyProposal({ ...apply, confirmedFileDeletes: [old.id] })).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  await applyProposal({ ...apply, confirmedWorkoutFiles: true });
  expect(await files()).toMatchObject([{ file: { name: document.name } }]);
  expect((await downloadFile(false)(old.id, owner)).bytes).toEqual(gif.bytes);
});

it('detaches an exercise log and explicitly deletes only the selected unused original', async () => {
  const old = await upload('report.gif');
  const link = { ...target, fileId: old.id, usage: 'log', exerciseId };
  await mutate({ ...key(), commands: [create, complete], fileEdits: [{ ...link, remove: false }] });
  const { token } = await grant([refOf(old)]);
  const expectedRevision = (await loadWorkspace()).workouts[0]!.revision;
  const input = {
    ...(await draft(token)),
    commands: [{ ...complete, expectedRevision }],
    attachments: [{ ...link, remove: true }],
    deleteUnusedFileIds: [old.id],
  };
  const { review, apply } = await currentReview(await submitProposal(token, input));
  expect(review.attachments).toMatchObject([
    { remove: true, exerciseName: 'Squat', usage: 'log', file: old },
  ]);
  const result = await applyProposal({
    ...apply,
    confirmedWorkoutFiles: true,
    confirmedFileDeletes: [old.id],
  });
  expect(await files()).toEqual([]);
  await expect(downloadFile(false)(old.id, owner)).rejects.toMatchObject({ code: 'not_found' });
  await expect(undoChange({ ...key(), id: result.id })).rejects.toMatchObject({
    code: 'undo_unavailable',
  });
});

it('requires explicit selection for cleanup alone and rejects new uses after review', async () => {
  const old = await upload('unused.gif'),
    other = await upload('keep.gif');
  const { token } = await grant([old, other].map(refOf));
  const request = {
    ...(await draft(token)),
    commands: [],
    attachments: undefined,
    deleteUnusedFileIds: [old.id],
  };
  const { apply } = await currentReview(await submitProposal(token, request));
  for (const confirmedFileDeletes of [undefined, [other.id]]) {
    await expect(applyProposal({ ...apply, confirmedFileDeletes })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
  }
  await mutate({
    ...key(),
    commands: [create],
    fileEdits: [{ ...target, fileId: old.id, remove: false }],
  });
  await expect(applyProposal({ ...apply, confirmedFileDeletes: [old.id] })).rejects.toMatchObject({
    code: 'file_in_use',
  });
  expect((await downloadFile(false)(old.id, owner)).bytes).toEqual(gif.bytes);
  expect(await files()).toMatchObject([{ file: old }]);
  const clean = await currentReview(
    await submitProposal(token, {
      ...request,
      ...key(),
      contextDigest: (await contextForToken(token)).contextDigest,
      deleteUnusedFileIds: [other.id],
    }),
  );
  await applyProposal({ ...clean.apply, confirmedFileDeletes: [other.id] });
  await expect(downloadFile(false)(other.id, owner)).rejects.toMatchObject({ code: 'not_found' });
  expect(await files()).toMatchObject([{ file: old }]);
});

it.each(['workout', 'plan'])(
  'rejects cleanup before approval when a duplicated %s inherits preparation files',
  async (kind) => {
    const file = await upload('copy.gif');
    const planId = randomUUID();
    const link = { ...target, exerciseId, fileId: file.id };
    const source =
      kind === 'plan'
        ? [
            { action: 'plan.create', values: { id: planId, title: 'Source', startDate: date } },
            { ...create, values: { ...create.values, schedule: { kind: 'plan', planId, day: 1 } } },
          ]
        : [create];
    await mutate({ ...key(), commands: source, fileEdits: [{ ...link, remove: false }] });
    const { token } = await grant([refOf(file)]);
    const duplicate =
      kind === 'plan'
        ? {
            action: 'plan.duplicate',
            id: planId,
            expectedRevision: 1,
            values: { title: 'Copy', startDate: date },
          }
        : {
            action: 'workout.duplicate',
            id: workoutId,
            expectedRevision: 1,
            values: { schedule: { kind: 'independent', date } },
          };
    const request = {
      ...(await draft(token)),
      commands: [duplicate, update],
      attachments: [{ ...link, remove: true }],
    };
    const cleanup = { ...request, deleteUnusedFileIds: [file.id] };
    await expect(preflightProposal(token, cleanup)).rejects.toMatchObject({ code: 'file_in_use' });
    await expect(submitProposal(token, cleanup)).rejects.toMatchObject({ code: 'file_in_use' });
    const { apply } = await currentReview(await submitProposal(token, { ...request, ...key() }));
    await applyProposal({ ...apply, confirmedWorkoutFiles: true });
    const uses = await ops['file-uses']({ id: file.id }, owner);
    expect(uses).toMatchObject([
      { workoutId: expect.not.stringMatching(workoutId), exerciseId, usage: 'preparation' },
    ]);
    expect((await downloadFile(false)(file.id, owner)).bytes).toEqual(gif.bytes);
  },
);

it('identifies a retained log file by its removed exercise without disclosing its label to the agent', async () => {
  const file = await upload('report.gif');
  const log = { ...target, usage: 'log', fileId: file.id };
  const link = { ...log, exerciseId };
  await mutate({
    ...key(),
    commands: [create, complete],
    fileEdits: [
      { ...link, remove: false },
      { ...log, remove: false },
    ],
  });
  const revision = async () => (await loadWorkspace()).workouts[0]!.revision;
  await mutate({
    ...key(),
    commands: [
      {
        ...update,
        expectedRevision: await revision(),
        values: { exercises: [{ id: randomUUID(), name: 'Bench press' }] },
      },
    ],
  });
  const { token } = await grant([refOf(file)]);
  const context = await contextForToken(token);
  expect(context.sharedWorkoutFileLinks).toContainEqual(link);
  const input = {
    ...(await draft(token)),
    commands: [{ ...complete, expectedRevision: await revision() }],
    attachments: [{ ...link, remove: true }],
  };
  const { review, apply } = await currentReview(await submitProposal(token, input));
  expect(review.attachments).toMatchObject([
    { remove: true, exerciseName: 'Squat', exerciseNumber: null, exerciseId, file },
  ]);
  await applyProposal({ ...apply, confirmedWorkoutFiles: true });
  expect(await files()).toMatchObject([{ file, usage: 'log', exerciseId: null }]);
});

it('allows an empty command list only with explicit proposal cleanup', () => {
  const input = { ...key(), commands: [], summary: 'Cleanup', contextDigest: 'a'.repeat(64) };
  expect(agentProposalCommandsSchema.safeParse([]).success).toBe(false);
  expect(storedAgentProposalCommandsSchema.safeParse([]).success).toBe(false);
  expect(proposalSubmissionSchema.safeParse(input).success).toBe(false);
  expect(proposalSubmissionSchema.safeParse({ ...input, deleteUnusedFileIds: [] }).success).toBe(
    false,
  );
  expect(
    proposalSubmissionSchema.safeParse({ ...input, deleteUnusedFileIds: [randomUUID()] }).success,
  ).toBe(true);
});

function libraryRequest(token: string, operation: string, body: unknown) {
  return POST(
    new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ operation }) },
  );
}
it('searches and downloads active originals on demand only with a live, explicit library grant', async () => {
  const existing = await upload('Squat.gif');
  for (const access of [
    await pairAgent({ role: 'Plan' }),
    await pairAgent({ role: 'Analyse' }),
    await grant([refOf(existing)]),
  ]) {
    expect((await libraryRequest(access.token, 'file-library', {})).status).toBe(403);
    expect((await libraryRequest(access.token, 'file-download', refOf(existing))).status).toBe(403);
  }
  const { token, grant: access } = await grant();
  expect(
    (
      await libraryRequest(token, 'manage-file', {
        ...refOf(existing),
        action: 'delete',
        confirm: true,
      })
    ).status,
  ).toBe(403);
  expect((await libraryRequest(token, 'file-library', { archived: true })).status).toBe(400);
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Buffer.from(await pdf.save());
  const guide = libraryFileSchema.parse(
    await libraryUpload.handle({ name: 'training.pdf', bytes }, key(), owner),
  );
  const page = await libraryForToken(token, { format: 'pdf', search: 'TRAIN' });
  expect(page.items).toMatchObject([{ ...guide, unused: true }]);
  expect(page.nextOffset).toBeNull();
  const context = await contextForToken(token);
  expect(context.scope.workoutFiles).toMatchObject({ library: true });
  expect(JSON.stringify(context)).not.toContain(guide.id);
  const response = await libraryRequest(token, 'file-download', refOf(guide));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('content-disposition')).toBe('attachment');
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(response.headers.get('x-file-sha256')).toBe(page.items[0]!.sha256);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect((await libraryDownloadForToken(token, refOf(existing))).bytes).toEqual(gif.bytes);
  await ops['manage-file'](
    { ...key(), ...refOf(existing), action: 'archive', confirm: false },
    owner,
  );
  expect((await libraryForToken(token, { format: 'images' })).items).toEqual([]);
  expect(
    (await libraryRequest(token, 'file-download', { id: existing.id, revision: 2 })).status,
  ).toBe(409);
  await revokeGrant({ id: access.id });
  for (const op of ['file-library', 'file-download'])
    expect((await libraryRequest(token, op, refOf(guide))).status).toBe(401);
});
it('pages beyond the selected-file limit and reports duplicate unused originals', async () => {
  const { token } = await grant();
  for (let i = 0; i < 25; i++) await upload('stretch-' + i + '.gif');
  const first = await libraryForToken(token, { format: 'gif' });
  expect(first.nextOffset).toBe(24);
  expect(first.items).toHaveLength(24);
  const last = await libraryForToken(token, { offset: first.nextOffset });
  expect(last.nextOffset).toBeNull();
  expect(new Set([...first.items, ...last.items].map((f) => f.id)).size).toBe(25);
  const file = last.items[0]!;
  expect(file.sha256).toBe(first.items[0]!.sha256);
  expect(file.unused).toBe(true);
  expect(first).not.toHaveProperty('links');
  expect((await libraryForToken(token, { includeLinks: true })).links).toEqual([]);
});
it('pins whole-library replacements and protects separate per-file deletion through owner review', async () => {
  const { token } = await grant();
  const old = await upload('original.gif'),
    next = await upload('replacement.gif');
  await mutate({
    ...key(),
    commands: [create],
    fileEdits: [{ ...target, fileId: old.id, remove: false }],
  });
  const page = await libraryForToken(token, { includeLinks: true });
  expect(page.links).toEqual([{ ...target, fileId: old.id }]);
  expect(page.items.find((f) => f.id === old.id)?.unused).toBe(false);
  const input = {
    ...(await draft(token)),
    commands: [update],
    attachments: [{ ...target, fileId: next.id, replacesFileId: old.id }],
    libraryRevisions: [old, next].map(refOf),
    deleteUnusedFileIds: [old.id],
  };
  for (const libraryRevisions of [
    undefined,
    [refOf(old)],
    [refOf(old), { id: next.id, revision: 2 }],
  ]) {
    await expect(preflightProposal(token, { ...input, libraryRevisions })).rejects.toMatchObject({
      code: libraryRevisions?.length === 2 ? 'unavailable_file' : 'invalid_file_revisions',
    });
  }
  const { review, apply } = await currentReview(await submitProposal(token, input));
  expect(review.attachments).toMatchObject([{ file: next, previous: old }]);
  expect(review.fileDeletes).toEqual([{ ...old, remainingUses: 0 }]);
  await expect(applyProposal({ ...apply, confirmedFileDeletes: [old.id] })).rejects.toMatchObject({
    code: 'confirmation_required',
  });
  expect(await files()).toMatchObject([{ file: old }]);
  await applyProposal({ ...apply, confirmedWorkoutFiles: true });
  expect(await files()).toMatchObject([{ file: next }]);
  expect((await libraryDownloadForToken(token, refOf(old))).bytes).toEqual(gif.bytes);
  const clean = await currentReview(
    await submitProposal(token, {
      ...(await draft(token)),
      commands: [],
      attachments: undefined,
      libraryRevisions: [refOf(old)],
      deleteUnusedFileIds: [old.id],
    }),
  );
  for (const confirmedFileDeletes of [undefined, [next.id]])
    await expect(applyProposal({ ...clean.apply, confirmedFileDeletes })).rejects.toMatchObject({
      code: 'confirmation_required',
    });
  await applyProposal({ ...clean.apply, confirmedFileDeletes: [old.id] });
  await expect(libraryDownloadForToken(token, refOf(old))).rejects.toMatchObject({
    code: 'unavailable_file',
  });
});
it.each(['archive', 'expire', 'revoke'])(
  'blocks stale library reads and owner application after %s',
  async (reason) => {
    const { token, grant: access } = await grant();
    const original = await upload('keep.gif');
    const proposal = await submitProposal(token, {
      ...(await draft(token)),
      commands: [],
      attachments: undefined,
      deleteUnusedFileIds: [original.id],
      libraryRevisions: [refOf(original)],
    });
    const { apply } = await currentReview(proposal);
    if (reason === 'archive') {
      await ops['manage-file'](
        { ...key(), ...refOf(original), action: 'archive', confirm: false },
        owner,
      );
      await ops['manage-file'](
        { ...key(), id: original.id, revision: 2, action: 'restore', confirm: false },
        owner,
      );
    } else if (reason === 'expire') {
      await connection()`update host.grants set expires_at=now()-interval '1 minute' where id=${access.id}`;
    } else await revokeGrant({ id: access.id });
    const code = reason === 'archive' ? 'unavailable_file' : 'invalid_grant';
    await expect(libraryDownloadForToken(token, refOf(original))).rejects.toMatchObject({ code });
    expect(
      (await reviewProposal({ id: proposal.id, digest: proposal.digest })).conflicts[0]?.code,
    ).toBe(code);
    await expect(
      applyProposal({ ...apply, confirmedFileDeletes: [original.id] }),
    ).rejects.toMatchObject({ code });
    expect((await downloadFile(false)(original.id, owner)).bytes).toEqual(gif.bytes);
  },
);
