import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { isolatedDatabaseUrl } from '../support/test-database';
import {
  applyProposal,
  createGrant,
  contextForToken,
  proposalDetails,
  rejectProposals,
  rejectProposal,
  reviewProposal,
  preflightProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { inboxPage } from '../../plugins/agent-bridge/workspace-lists';

const range = { from: '2026-12-01', to: '2026-12-31' };
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
});
afterAll(closeDatabase);
async function planner() {
  const { token, grant } = await createGrant({ label: 'Sample', ...range });
  const { contextDigest } = await contextForToken(token);
  const body = (summary: string, replaces?: string[]) => ({
    idempotencyKey: randomUUID(),
    contextDigest,
    summary,
    ...(replaces ? { replaces, title: summary } : {}),
    commands: [{ action: 'plan.create', values: { title: summary, startDate: '2026-12-13' } }],
  });
  return {
    token,
    grant,
    body,
    submit: (name: string, parents?: string[]) => submitProposal(token, body(name, parents)),
  };
}
const review = ({ id, digest }: { id: string; digest: string }) => ({ id, digest });
const apply = (p: { id: string; digest: string }) => ({
  ...review(p),
  idempotencyKey: randomUUID(),
});
const reject = (...ids: string[]) => ({ ids, idempotencyKey: randomUUID() });
it('binds a same-grant revision chain, preserves independent drafts, and never revives predecessors on undo', async () => {
  const a = await planner();
  const first = await a.submit('First'),
    second = await a.submit('Second', [first.id]),
    other = await a.submit('Independent');
  const input = a.body('Third', [second.id]);
  const third = await submitProposal(a.token, input);
  expect(await submitProposal(a.token, input)).toEqual(third);
  await expect(submitProposal(a.token, { ...input, replaces: [first.id] })).rejects.toMatchObject({
    code: 'idempotency_conflict',
  });
  expect(await proposalDetails(first)).not.toHaveProperty('title');
  expect(await proposalDetails(third)).toMatchObject({
    title: 'Third',
    predecessors: [first.id, second.id].sort(),
  });
  const request = apply(third);
  const result = await applyProposal(request);
  expect(await applyProposal(request)).toEqual(result);
  expect(await submitProposal(a.token, input)).toEqual(third);
  expect((await inboxPage({ section: 'superseded' })).items.map((p) => p.id)).toEqual([
    second.id,
    first.id,
  ]);
  expect(await proposalDetails(first)).toMatchObject({
    status: 'superseded',
    supersededBy: third.id,
  });
  await expect(applyProposal(apply(second))).rejects.toMatchObject({
    code: 'proposal_unavailable',
  });
  expect((await inboxPage({ section: 'pending' })).items.map((p) => p.id)).toEqual([other.id]);
  await undoChange({ id: result.id, idempotencyKey: randomUUID() });
  expect((await proposalDetails(third)).undoneAt).toBeTruthy();
  expect((await proposalDetails(first)).status).toBe('superseded');
});
it('rejects foreign, duplicate, missing and decided links and detects altered ancestry before writing', async () => {
  const a = await planner(),
    b = await planner(),
    old = await a.submit('Old');
  await expect(preflightProposal(b.token, b.body('Other', [old.id]))).rejects.toMatchObject({
    code: 'invalid_predecessor',
  });
  await expect(b.submit('Other', [old.id])).rejects.toMatchObject({ code: 'invalid_predecessor' });
  await expect(a.submit('Duplicate', [old.id, old.id])).rejects.toThrow();
  await expect(a.submit('Missing', [randomUUID()])).rejects.toMatchObject({
    code: 'invalid_predecessor',
  });
  const next = await a.submit('Replacement', [old.id]);
  await expect(
    connection()`update host.proposals set predecessors=array[id] where id=${next.id}`,
  ).rejects.toThrow();
  await connection()`update host.proposals set replaces='{}',predecessors='{}' where id=${next.id}`;
  await expect(reviewProposal(review(next))).rejects.toMatchObject({ code: 'digest_mismatch' });
  await rejectProposals(reject(old.id));
  await expect(a.submit('Closed', [old.id])).rejects.toMatchObject({ code: 'invalid_predecessor' });
  expect((await readWorkspaceResponse(range)).changes).toEqual([]);
});
it('expires all seven without a worker and still pages and searches mixed states by exact cursor', async () => {
  const a = await planner();
  const old = await a.submit('Archived');
  await connection()`update host.proposals set created_at=now()-interval '168 hours' where id=${old.id}`;
  const copies = async (
    n: number,
    days: number,
  ) => connection()`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,created_at)
 select gen_random_uuid(),grant_id,'pending','Archive '||i,commands,changes,context,digest,now()-${days} * interval '24 hours' from host.proposals cross join generate_series(1,${n}::int)i where id=${old.id}`;
  await copies(6, 8);
  expect(await readWorkspaceResponse(range)).toMatchObject({
    proposals: [],
    pendingProposalsPage: { remaining: 0 },
    proposalInbox: { expired: 7, nextExpiry: null },
  });
  expect((await inboxPage({ section: 'expired' })).items).toHaveLength(7);
  expect((await proposalDetails(old)).status).toBe('expired');
  await expect(applyProposal(apply(old))).rejects.toMatchObject({ code: 'proposal_expired' });
  await expect(a.submit('Invalid', [old.id])).rejects.toMatchObject({
    code: 'invalid_predecessor',
  });
  await copies(100, 8);
  await copies(110, 1);
  const fresh = await a.submit('Fresh');
  await expect(rejectProposals(reject(fresh.id, old.id))).rejects.toMatchObject({
    code: 'proposal_changed',
  });
  for (const [section, count] of [
    ['pending', 110],
    ['expired', 107],
  ] as const) {
    const ids = new Set<string>();
    let before: string | undefined;
    do {
      const page = await inboxPage({ section, before, search: 'ARCHIVE' });
      for (const item of page.items) {
        expect(item.status).toBe(section);
        ids.add(item.id);
      }
      expect(page.remaining + ids.size).toBe(count);
      before = page.nextBefore ?? undefined;
    } while (before);
    expect(ids.size).toBe(count);
  }
  expect((await readWorkspaceResponse(range)).pendingProposalsPage.remaining).toBe(61);
});
it('rejects ten atomically, retries the same decision, and serializes apply against reject', async () => {
  const a = await planner();
  const ids = [];
  for (let i = 0; i < 10; i++) ids.push((await a.submit('Draft ' + i)).id);
  const extra = await a.submit('Unrelated');
  const request = reject(...ids);
  await rejectProposals(request);
  expect(await rejectProposals(request)).toEqual({ ok: true });
  await expect(rejectProposals({ ...request, ids: [extra.id] })).rejects.toMatchObject({
    code: 'idempotency_conflict',
  });
  await expect(rejectProposals(reject(extra.id, ids[1]!))).rejects.toMatchObject({
    code: 'proposal_changed',
  });
  expect((await proposalDetails(extra)).status).toBe('pending');
  expect((await inboxPage({ section: 'past' })).items).toHaveLength(10);
  const race = await Promise.allSettled([
    applyProposal(apply(extra)),
    rejectProposals(reject(extra.id)),
  ]);
  expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const saved = await proposalDetails(extra);
  expect((await readWorkspaceResponse(range)).changes.length).toBe(
    saved.status === 'applied' ? 1 : 0,
  );
});

it('rejects stray ancestry and never propagates a corrupted link into a new digest', async () => {
  const a = await planner();
  const original = await a.submit('Original');
  const other = await a.submit('Independent');
  const replacement = await a.submit('Revision', [original.id]);
  const sql = connection();
  await expect(
    sql`update host.proposals set predecessors=array[${other.id}::uuid] where id=${original.id}`,
  ).rejects.toThrow();
  await sql`update host.proposals set predecessors=array_append(predecessors,${other.id}::uuid) where id=${replacement.id}`;
  await expect(applyProposal(apply(replacement))).rejects.toMatchObject({
    code: 'digest_mismatch',
  });
  await expect(a.submit('Child', [replacement.id])).rejects.toMatchObject({
    code: 'digest_mismatch',
  });
  expect((await inboxPage({ section: 'pending' })).items).toHaveLength(3);
  expect((await proposalDetails(other)).status).toBe('pending');
});
it('keeps the original individual rejection idempotent without changing the audit time', async () => {
  const a = await planner();
  const item = await a.submit('Old client');
  expect(await rejectProposal(item)).toEqual({ ok: true });
  const saved = await proposalDetails(item);
  expect(saved.status).toBe('rejected');
  expect(saved.decidedAt).toBeTruthy();
  expect(await rejectProposal(item)).toEqual({ ok: true });
  expect(await proposalDetails(item)).toEqual(saved);
});
