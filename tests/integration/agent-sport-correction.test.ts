import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { loadWorkspace } from '../../instance/services';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  proposalDetails,
  rejectProposal,
  reviewProposal,
  revokeGrant,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import { mutate } from '../../plugins/training/service';
import { todayInTimeZone, weeklySummary } from '../../plugins/training/public/shared';
import { recordedRuns } from '../fixtures/recorded-sport';
import { isolatedDatabaseUrl } from '../support/test-database';

const db = isolatedDatabaseUrl();
const {
  activity,
  commands,
  manual,
  partial,
  pending,
  link,
  completedCorrection,
  partialCorrection,
  reason,
  week,
} = recordedRuns();
const corrections = [completedCorrection, partialCorrection];
const window = { from: week, to: '2026-10-18' };
const key = () => ({ idempotencyKey: randomUUID() });
const today = todayInTimeZone();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = db;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
  await transaction((tx) => recordsRepository.saveMany('activity', [activity], tx));
  await mutate({ ...key(), commands: [...commands, link] });
});
afterAll(closeDatabase);

async function access({
  permission = true,
  recordings = true,
  allowWorkoutLogs = false,
  includeNotes = false,
  dates = window,
} = {}) {
  const { token, grant } = await createGrant({
    label: 'Sport corrections',
    version: 2,
    planning: {
      from: today,
      to: null,
      workoutDates: dates,
      allowWorkoutLogs,
      includeNotes,
      ...(permission && { allowWorkoutSportCorrections: true }),
    },
    history: {
      from: null,
      to: today,
      categories: recordings ? ['training', 'activities'] : ['training'],
      includeNotes,
      weekStartsOn: 1,
    },
  });
  const read = await contextForToken(token, dates);
  const draft = (edits: unknown[] = corrections) => ({
    ...key(),
    commands: edits,
    summary: 'Both runs were on flat paths.',
    contextDigest: read.contextDigest,
  });
  return { token, grant, read, draft };
}
async function propose() {
  const { token, draft, grant } = await access();
  const { id, digest } = await submitProposal(token, draft());
  const review = await reviewProposal({ id, digest });
  expect(review.applicability).toBe('ready');
  return {
    grant,
    request: { id, digest, ...key(), reviewedContextDigest: review.currentContextDigest! },
  };
}
it('reviews one redacted batch and keeps the original results, weekly totals and links through Apply and Undo', async () => {
  const { token, read, draft } = await access();
  const before = await loadWorkspace();
  const totals = weeklySummary(before, week);
  const body = draft();
  const preview = await preflightProposal(token, body);
  const { id, digest } = await submitProposal(token, body);
  const details = await proposalDetails({ id });
  const review = await reviewProposal({ id, digest });
  expect(review.applicability).toBe('ready');
  expect(details.reviewActions?.map((a) => a.kind)).toEqual(['sportCorrection', 'sportCorrection']);
  const lists = await transaction((tx) => readAgentWorkspaceLists(tx));
  expect(lists.proposals.find((p) => p.id === id)?.affectedCount).toBe(2);
  const serialized = JSON.stringify({ read, preview, details, review });
  for (const hidden of [
    reason,
    'Keep it conversational.',
    'Back before lunch.',
    'Felt relaxed.',
    'as expected',
    'Steady',
  ])
    expect(serialized).not.toContain(hidden);
  const pair = details.changes.find((c) => c.id === partial);
  expect(pair).toMatchObject({
    before: {
      sportSubgroup: 'trail_running',
      completion: { status: 'partial', reason: '', rpe: 5 },
    },
    after: {
      sportSubgroup: null,
      completion: { status: 'partial', reason: '', durationSeconds: 2520, activityId: activity.id },
    },
  });
  for (const reviewedContextDigest of [undefined, read.contextDigest])
    await expect(
      applyProposal({ id, digest, ...key(), reviewedContextDigest }),
    ).rejects.toMatchObject({ code: 'stale_context' });
  expect(await loadWorkspace()).toEqual(before);
  const request = { id, digest, ...key(), reviewedContextDigest: review.currentContextDigest! };
  const result = await applyProposal(request);
  expect(await applyProposal(request)).toEqual(result);
  expect(result.changes).toHaveLength(2);
  const saved = await loadWorkspace();
  expect(saved.activities).toEqual(before.activities);
  for (const w of before.workouts)
    expect(saved.workouts.find((x) => x.id === w.id)).toEqual(
      w.id === pending ? w : { ...w, sportSubgroup: null, revision: 2 },
    );
  const after = weeklySummary(saved, week);
  expect(after.actual).toEqual(totals.actual);
  expect(after.sportBreakdown[1]).toMatchObject({
    sportSubgroup: 'trail_running',
    planned: { sessions: 0 },
    actual: { sessions: 1, durationSeconds: { value: 2520 } },
  });
  await undoChange({ id: result.id, ...key() });
  const restored = await loadWorkspace();
  expect(weeklySummary(restored, week)).toEqual(totals);
  expect(restored.activities).toEqual(before.activities);
  for (const w of before.workouts)
    expect(restored.workouts.find((x) => x.id === w.id)).toEqual(
      w.id === pending ? w : { ...w, revision: 3 },
    );
});
it('keeps a shared reason visible and rejects the whole proposal with an ordinary future edit', async () => {
  const { token, draft } = await access({ includeNotes: true });
  const before = await loadWorkspace();
  const { id, digest } = await submitProposal(
    token,
    draft([
      ...corrections,
      {
        action: 'workout.update',
        id: pending,
        expectedRevision: 1,
        values: { durationSeconds: 1800 },
      },
    ]),
  );
  const details = await proposalDetails({ id });
  expect(JSON.stringify(details)).toContain(reason);
  expect(details.reviewActions).toHaveLength(3);
  const review = await reviewProposal({ id, digest });
  expect(review.applicability).toBe('ready');
  await rejectProposal({ id });
  await expect(
    applyProposal({ id, digest, ...key(), reviewedContextDigest: review.currentContextDigest }),
  ).rejects.toMatchObject({ code: 'proposal_unavailable' });
  expect(await loadWorkspace()).toEqual(before);
});
it('denies absent permission, excluded dates, unshared recordings, incompatible sport and protected edits', async () => {
  const before = await loadWorkspace();
  for (const options of [
    { permission: false },
    { recordings: false },
    { dates: { ...window, from: '2026-10-06' } },
  ]) {
    const { token, draft } = await access(options);
    await expect(submitProposal(token, draft())).rejects.toMatchObject({ status: 403 });
  }
  const { token, draft } = await access();
  const invalid = draft([
    completedCorrection,
    { ...partialCorrection, values: { sport: 'cycling', sportSubgroup: null } },
  ]);
  await expect(preflightProposal(token, invalid)).rejects.toMatchObject({ code: 'INVALID_LINK' });
  await expect(submitProposal(token, invalid)).rejects.toMatchObject({ code: 'INVALID_LINK' });
  await expect(
    submitProposal(
      token,
      draft([{ ...partialCorrection, values: { ...partialCorrection.values, reason: 'changed' } }]),
    ),
  ).rejects.toThrow();
  expect(await loadWorkspace()).toEqual(before);
});
it('requires the recording revision from the authorized read even if the latest revision is supplied', async () => {
  const { token, draft } = await access();
  await transaction((tx) =>
    recordsRepository.saveMany('activity', [{ ...activity, revision: 2 }], tx),
  );
  const stale = draft([{ ...partialCorrection, expectedActivityRevision: 2 }]);
  // The shared evidence guard catches a changed source before the command validator.
  const before = await loadWorkspace();
  await expect(submitProposal(token, stale)).rejects.toMatchObject({
    code: 'stale_context',
    status: 409,
  });
  expect(await loadWorkspace()).toEqual(before);
  const refreshed = await contextForToken(token, window);
  await expect(
    preflightProposal(token, { ...stale, contextDigest: refreshed.contextDigest }),
  ).resolves.toBeDefined();
});
it('does not replace a result alongside a correction even with permission to log', async () => {
  const { token, draft } = await access({ allowWorkoutLogs: true });
  await expect(
    submitProposal(
      token,
      draft([
        completedCorrection,
        {
          action: 'workout.complete',
          id: manual,
          expectedRevision: 1,
          values: { status: 'completed', performedDate: week, rpe: 6 },
        },
      ]),
    ),
  ).rejects.toMatchObject({ code: 'forbidden' });
});
it.each(['revoked', 'expired', 'narrowed', 'withdrawn', 'workout', 'recording', 'tampered'])(
  'refuses the whole reviewed change after %s',
  async (kind) => {
    const { grant, request } = await propose();
    const sql = connection();
    if (kind === 'revoked') await revokeGrant({ id: grant.id });
    if (kind === 'expired')
      await sql`update host.grants set expires_at=now()-interval '1 minute' where id=${grant.id}`;
    if (kind === 'narrowed')
      await sql`update host.grants set scope=jsonb_set(scope,'{planning,workoutDates,from}','"2026-10-06"') where id=${grant.id}`;
    if (kind === 'withdrawn')
      await sql`update host.grants set scope=scope#-'{planning,allowWorkoutSportCorrections}' where id=${grant.id}`;
    if (kind === 'workout') await editEffort(1);
    if (kind === 'recording')
      await transaction((tx) =>
        recordsRepository.saveMany('activity', [{ ...activity, revision: 2 }], tx),
      );
    if (kind === 'tampered')
      await sql`update host.proposals set context=context#-'{reviewActions,1}' where id=${request.id}`;
    if (kind === 'tampered') await expect(proposalDetails({ id: request.id })).rejects.toThrow();
    const before = await loadWorkspace();
    await expect(applyProposal(request)).rejects.toThrow();
    expect(await loadWorkspace()).toEqual(before);
  },
);
const editEffort = (expectedRevision: number) =>
  mutate({
    ...key(),
    commands: [
      {
        action: 'workout.complete',
        id: manual,
        expectedRevision,
        values: { status: 'completed', performedDate: week, rpe: 6 },
      },
    ],
  });
it('protects a later owner edit when undoing the two corrections', async () => {
  const { request } = await propose();
  const saved = await applyProposal(request);
  await editEffort(2);
  const edited = await loadWorkspace();
  await expect(undoChange({ id: saved.id, ...key() })).rejects.toMatchObject({
    code: 'undo_conflict',
  });
  expect(await loadWorkspace()).toEqual(edited);
});
