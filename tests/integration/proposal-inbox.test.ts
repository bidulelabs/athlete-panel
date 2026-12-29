import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { isolatedDatabaseUrl } from '../support/test-database';
import {
  applyProposal,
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
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records,activity_records.records`;
});
afterAll(closeDatabase);
async function planner() {
  const { token, grant } = await pairAgent({ label: 'Sample', workoutDates: range });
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
  await expect(a.submit('Duplicate', [old.id, old.id])).rejects.toMatchObject({
    issues: [{ path: ['replaces'], code: 'custom', message: 'List each predecessor once.' }],
  });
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
it('allows 20 direct parents and 100 total predecessors, refusing the next of each', async () => {
  const a = await planner();
  const parents = [];
  for (let i = 0; i < 21; i++) parents.push((await a.submit('Parent ' + i)).id);
  await expect(a.submit('Too many parents', parents)).rejects.toMatchObject({
    issues: [{ path: ['replaces'], code: 'too_big', maximum: 20 }],
  });
  let latest = await a.submit('Combined', parents.slice(0, 20));
  for (let i = 21; i <= 100; i++) latest = await a.submit('Revision ' + i, [latest.id]);
  expect((await proposalDetails(latest)).predecessors).toHaveLength(100);
  await expect(a.submit('One too many', [latest.id])).rejects.toMatchObject({
    code: 'revision_limit',
    status: 409,
  });
  expect((await inboxPage({ section: 'pending' })).items[0]?.id).toBe(latest.id);
});

it('validates bulk rejection before writing and accepts exactly 100 distinct targets', async () => {
  const a = await planner();
  const first = await a.submit('First');
  const sql = connection();
  const copies = await sql<{ id: string }[]>`
    insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest)
    select gen_random_uuid(),grant_id,'pending',summary,commands,changes,context,digest
    from host.proposals cross join generate_series(1,100) where id=${first.id} returning id`;
  const ids = copies.map(({ id }) => id);
  const mixed = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  for (const [targets, issue] of [
    [[], { code: 'too_small', minimum: 1 }],
    [[first.id, ...ids], { code: 'too_big', maximum: 100 }],
    [[first.id, first.id], { code: 'custom' }],
    [[mixed, mixed.toUpperCase()], { code: 'custom' }],
  ] as const) {
    await expect(rejectProposals(reject(...targets))).rejects.toMatchObject({
      issues: [{ path: ['ids'], ...issue }],
    });
  }
  await expect(rejectProposals({ ...reject(), ids: [first.id, null] })).rejects.toMatchObject({
    issues: [{ path: ['ids', 1], code: 'invalid_type' }],
  });
  expect((await inboxPage({ section: 'past' })).items).toHaveLength(0);
  const batch = reject(...ids);
  expect(await rejectProposals(batch)).toEqual({ ok: true });
  expect(await rejectProposals(batch)).toEqual({ ok: true });
  expect((await inboxPage({ section: 'pending' })).items.map((p) => p.id)).toEqual([first.id]);
  expect(
    await sql`select count(*)::int as count from host.proposals
    where status='rejected' and decided_at is not null`,
  ).toMatchObject([{ count: 100 }]);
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

for (const first of ['apply', 'reject']) {
  it(
    'serializes applying a replacement against rejecting both drafts, first to ' + first,
    async () => {
      const a = await planner();
      const original = await a.submit('Original');
      const replacement = await a.submit('Replacement', [original.id]);
      const unrelated = await a.submit('Unrelated');
      const applyOne = () => applyProposal(apply(replacement));
      const rejectBoth = () => rejectProposals(reject(original.id, replacement.id));
      const applying = first === 'apply';
      const [start, follow] = applying ? [applyOne, rejectBoth] : [rejectBoth, applyOne];
      // Queue both operations behind the domain lock in a known order. Neither
      // writer may lock a proposal row while the other holds the domain lock.
      let results!: Promise<PromiseSettledResult<unknown>[]>;
      await transaction(async (tx) => {
        const waitForWriters = (count: number) =>
          vi.waitFor(
            async () => {
              const [locks] = await tx`select count(*)::int as waiting from pg_locks
            where locktype='advisory' and not granted and pg_backend_pid()=any(pg_blocking_pids(pid))`;
              expect(locks.waiting).toBe(count);
            },
            { timeout: 3000, interval: 10 },
          );
        const winner = start();
        await waitForWriters(1);
        results = Promise.allSettled([winner, follow()]);
        await waitForWriters(2);
      });
      expect(await results).toMatchObject([
        { status: 'fulfilled' },
        {
          status: 'rejected',
          reason: { status: 409, code: applying ? 'proposal_changed' : 'proposal_unavailable' },
        },
      ]);
      expect((await proposalDetails(original)).status).toBe(applying ? 'superseded' : 'rejected');
      expect((await proposalDetails(replacement)).status).toBe(applying ? 'applied' : 'rejected');
      expect((await proposalDetails(unrelated)).status).toBe('pending');
      expect((await readWorkspaceResponse(range)).changes).toHaveLength(applying ? 1 : 0);
    },
  );
}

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

it('keeps legacy reject a no-op for missing, expired, applied and superseded proposals', async () => {
  const a = await planner();
  const expired = await a.submit('Expired');
  await connection()`update host.proposals set created_at=now()-interval '8 days' where id=${expired.id}`;
  const original = await a.submit('Original');
  const replacement = await a.submit('Replacement', [original.id]);
  await applyProposal(apply(replacement));
  const missing = { id: randomUUID() };
  expect(await rejectProposal(missing)).toEqual({ ok: true });
  await expect(proposalDetails(missing)).rejects.toMatchObject({ code: 'not_found' });
  for (const item of [expired, original, replacement]) {
    const before = await proposalDetails(item);
    expect(await rejectProposal(item)).toEqual({ ok: true });
    expect(await proposalDetails(item)).toEqual(before);
  }
  for (const item of [missing, expired, original, replacement]) {
    await expect(rejectProposals(reject(item.id))).rejects.toMatchObject({
      code: 'proposal_changed',
      status: 409,
    });
  }
});

// Keep the athlete's calendar independent of the database clock used for pairing.
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-12-01',
}));

it('uses the earlier credential deadline without manufacturing a decision or a rejection', async () => {
  const a = await planner();
  const draft = await a.submit('Short connection');
  const sql = connection();
  const [deadline] =
    await sql`update host.grants set expires_at=now()+interval '10 minutes' where id=${a.grant.id} returning expires_at`;
  const page = await readWorkspaceResponse(range);
  expect(page.proposalInbox?.nextExpiry).toBe(deadline!.expires_at.toISOString());
  expect(page.proposals[0]?.expiresAt).toBe(page.proposalInbox?.nextExpiry);
  await sql`update host.grants set revoked=true where id=${a.grant.id}`;
  expect((await readWorkspaceResponse(range)).proposalInbox).toMatchObject({
    nextExpiry: null,
    expired: 1,
  });
  expect((await inboxPage({ section: 'expired' })).items).toMatchObject([
    { id: draft.id, connectionEnded: true },
  ]);
  await rejectProposal({ id: draft.id });
  expect(await sql`select status,decided_at from host.proposals where id=${draft.id}`).toEqual([
    { status: 'pending', decided_at: null },
  ]);
});

it('requires a current connection binding even for an otherwise valid proposal', async () => {
  const a = await planner();
  const old = await a.submit('Unbound');
  await connection()`delete from agent_bridge.proposal_access where proposal_id=${old.id}`;
  expect((await reviewProposal(review(old))).applicability).toBe('conflict');
  await expect(applyProposal(apply(old))).rejects.toMatchObject({ code: 'invalid_grant' });
  await expect(a.submit('Fresh', [old.id])).rejects.toMatchObject({ code: 'invalid_predecessor' });
});
