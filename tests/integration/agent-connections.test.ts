import { approveConnection } from '../support/legacy-connection';
import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, connection, readSnapshot } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import {
  accessForToken,
  changeWorkoutDates,
  cancelConnection,
  denyConnection,
  inspectConnection,
  pollConnection,
  startConnection,
} from '../../plugins/agent-bridge/connections';
import {
  applyProposal,
  contextForToken,
  createGrant,
  reviewProposal,
  revokeGrant,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { todayInTimeZone } from '../../plugins/training/public/shared';
import { renewConnection } from '../../plugins/agent-bridge/renewal';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import {
  inactiveGrantsPage,
  pastProposalsPage,
  pendingProposalsPage,
  readAgentWorkspaceLists,
} from '../../plugins/agent-bridge/workspace-lists';

const suppliedUrl = isolatedDatabaseUrl();

describe('browser-approved agent connections', () => {
  beforeAll(async () => {
    await closeDatabase();
    process.env.DATABASE_URL = suppliedUrl;
    await migrate();
  });
  beforeEach(async () => {
    await connection()`truncate agent_bridge.connections, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals, agent_bridge.planning_reads,host.grants, host.request_budgets`;
    await connection()`delete from host.settings where key='maintenance'`;
  });
  afterAll(async () => {
    // The throttle test spends the whole enrollment budget in this shared test fixture.
    await connection()`delete from host.request_budgets where namespace='agent-enrollment'`;
    await closeDatabase();
  });
  const start = () => startConnection({ label: 'Synthetic terminal' });
  it.each([
    [
      'impossible date',
      { action: 'workout.complete', performedDate: '2026-02-30' },
      ['requestedLog', 'performedDate'],
    ],
    [
      'unknown action',
      { action: 'workout.delete', performedDate: '2026-12-02' },
      ['requestedLog', 'action'],
    ],
    [
      'unexpected key',
      { action: 'workout.complete', performedDate: '2026-12-02', extra: true },
      ['requestedLog'],
    ],
  ] as const)(
    'rejects a connection hint with an %s before creating a pairing',
    async (_, requestedLog, path) => {
      const { POST } = await import('../../apps/web/app/api/agent/[operation]/route');
      const response = await POST(
        new Request('http://localhost/api/agent/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: 'Synthetic terminal', requestedLog }),
        }),
        { params: Promise.resolve({ operation: 'connect' }) },
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'validation', details: [expect.objectContaining({ path })] },
      });
      expect(await connection()`select id from agent_bridge.connections`).toHaveLength(0);
      expect(await connection()`select id from host.grants`).toHaveLength(0);
    },
  );
  const approval = (request: { id: string; code: string }) => ({
    id: request.id,
    code: request.code,
    label: 'Approved agent',
    from: '2026-10-01',
    to: '2026-10-31',
    includeNotes: false,
  });

  const listed = async (id: string) =>
    (await readSnapshot((tx) => readAgentWorkspaceLists(tx))).grants.find((g) => g.id === id)!;

  it('renews an older verified grant exactly once without changing the saved scope or handoff', async () => {
    const pairing = await start();
    const approved = (await approveConnection(approval(pairing))).grant!;
    const id = approved.id;
    const sql = connection();
    await sql`update agent_bridge.connections set created_at=now()-interval '2 days', expires_at=now()-interval '1 second' where id=${pairing.id}`;
    await start();
    const prior = await listed(id);
    expect(prior.renewal?.hours).toEqual(168);
    const review = prior.renewal!.review;
    expect(JSON.stringify(prior)).not.toContain('token');
    const expiresAt = new Date(Date.parse(prior.expiresAt) + 168 * 3600000).toISOString();
    expect(prior.renewal!.expiresAt).toBe(expiresAt);
    const second = await start();
    const sameName = (await approveConnection(approval(second))).grant!;
    await expect(renewConnection({ id: sameName.id, review })).rejects.toMatchObject({
      code: 'stale_grant',
    });
    for (const extra of [
      { includeNotes: true },
      { expiresInHours: 720 },
      { scope: { version: 2 } },
    ])
      await expect(renewConnection({ id, review, ...extra })).rejects.toThrow();
    const result = await Promise.allSettled([
      renewConnection({ id, review }),
      renewConnection({ id, review }),
    ]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect((await listed(id)).renewal).toBeNull();
    expect((await accessForToken(pairing.token)).grant).toEqual({ ...approved, expiresAt });
    expect((await inspectConnection({ id: pairing.id })).grant).toEqual({ ...approved, expiresAt });
    expect(await pollConnection(pairing.token)).toMatchObject({ status: 'expired', grant: null });
    expect((await listed(sameName.id)).expiresAt).toBe(sameName.expiresAt);
    await revokeGrant({ id });
    await expect(accessForToken(pairing.token)).rejects.toMatchObject({ code: 'invalid_grant' });
    await expect(renewConnection({ id, review })).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('does not reopen a proposal after the independent seven-day deadline', async () => {
    const pairing = await start();
    const scope = approval(pairing);
    const { id } = (await approveConnection({ ...scope, expiresInHours: 720 })).grant!;
    const { contextDigest } = await contextForToken(pairing.token);
    const proposal = await submitProposal(pairing.token, {
      contextDigest,
      summary: 'Keep the original deadline',
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'plan.create', values: { title: 'Pending plan', startDate: scope.from } },
      ],
    });
    await connection()`update host.proposals set created_at=now()-interval '7 days 1 minute' where id=${proposal.id}`;
    const { review } = (await listed(id)).renewal!;
    await renewConnection({ id, review });
    const lists = await readSnapshot((tx) => readAgentWorkspaceLists(tx));
    expect(lists.proposalInbox.expired).toBe(1);
    expect(lists.proposals).toHaveLength(0);
    expect(lists.proposalInbox.nextExpiry).toBeNull();
  });

  it('uses the exact preview expiry and preserves omitted rights, explicit exclusions and the owner’s latest dates', async () => {
    const sql = connection();
    const pairing = await start();
    const { reviewedAt } = await inspectConnection({ id: pairing.id });
    const day = todayInTimeZone();
    const previous = { from: null, to: null };
    const input = {
      id: pairing.id,
      code: pairing.code,
      label: 'Private coaching',
      version: 2,
      expiresInHours: 720,
      history: {
        from: null,
        to: day,
        weekStartsOn: 1,
        includeNotes: false,
        categories: ['training'],
      },
      planning: { from: day, to: null, includeNotes: false, workoutDates: previous },
    };
    await expect(
      approveConnection({ ...input, reviewedAt: new Date(Date.now() + 3600000).toISOString() }),
    ).rejects.toMatchObject({ code: 'invalid_scope' });
    const grant = (await approveConnection({ ...input, reviewedAt })).grant!;
    expect(grant.expiresAt).toEqual(
      new Date(Date.parse(reviewedAt!) + 720 * 3600000).toISOString(),
    );
    const id = grant.id;
    const old = (await listed(id)).renewal!;
    const dates = { from: day, to: day };
    await changeWorkoutDates({ id, previous, dates });
    await expect(renewConnection({ id, review: old.review })).rejects.toMatchObject({
      code: 'stale_grant',
    });
    const current = (await listed(id)).renewal!;
    const stored = async () => sql`select token_hash, scope from host.grants where id=${id}`;
    const before = await stored();
    await renewConnection({ id, review: current.review });
    expect(await stored()).toEqual(before);
    const renewed = (await accessForToken(pairing.token)).grant;
    expect(renewed).toMatchObject({
      id,
      expiresAt: current.expiresAt,
      history: input.history,
      planning: { ...input.planning, workoutDates: dates },
    });
    expect(renewed).not.toHaveProperty('planning.workoutFiles');
    expect(renewed).not.toHaveProperty('planning.allowWorkoutActivityLinks');
    expect(renewed).not.toHaveProperty('planning.allowWorkoutSportCorrections');
    expect(renewed).not.toHaveProperty('history.raceMatching');
  });

  it.each(['expired', 'revoked', 'cancelled', 'wrong identity', 'demo'])(
    'blocks renewal for %s credentials',
    async (state) => {
      const sql = connection();
      const pairing = await start();
      const { id } = (await approveConnection(approval(pairing))).grant!;
      const { review } = (await listed(id)).renewal!;
      if (state === 'expired') await sql`update host.grants set expires_at=now() where id=${id}`;
      if (state === 'revoked') await revokeGrant({ id });
      if (state === 'cancelled') await cancelConnection(pairing.token);
      if (state === 'wrong identity')
        await sql`update agent_bridge.connections set token_hash='different' where grant_id=${id}`;
      if (state === 'demo')
        await sql`update agent_bridge.connections set approval=approval || '{"demoSessionHash":"other"}' where grant_id=${id}`;
      expect((await listed(id)).renewal).toBeUndefined();
      await expect(renewConnection({ id, review })).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      const unpaired = await createGrant({
        label: 'Approved agent',
        from: '2026-10-01',
        to: '2026-10-31',
      });
      expect((await listed(unpaired.grant.id)).renewal).toBeUndefined();
      await expect(renewConnection({ id: unpaired.grant.id, review })).rejects.toMatchObject({
        code: 'invalid_grant',
      });
    },
  );

  it('keeps active grants visible and pages pending proposals and both archives across tied timestamps', async () => {
    const sql = connection();
    const scope = { from: '2026-10-01', to: '2026-10-31', includeNotes: false };
    // Both lists have 51 current items and 105 newer archived items, all tied within each group.
    await sql`with grants as (
      insert into host.grants(id, token_hash, label, scope, expires_at, revoked, created_at)
      select gen_random_uuid(), gen_random_uuid()::text, n::text, ${sql.json(scope)},
        case when n > 51 and n % 2 = 0 then now() else now() + interval '1 day' end,
        n > 51 and n % 2 = 1, case when n <= 51 then now() - interval '1 hour' else now() end
      from generate_series(1,156) n returning id, label, created_at
    ) insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest, created_at)
      select gen_random_uuid(), id, case when label::int <= 51 then 'pending' else 'rejected' end,
        label, '[]', '[]', '{}', 'synthetic', created_at from grants`;
    const workspace = await readWorkspaceResponse(scope);
    const active = workspace.grants.filter(
      (g) => !g.revoked && Date.parse(g.expiresAt) > Date.now(),
    );
    expect(active).toHaveLength(51);
    const pending = workspace.proposals.filter((p) => p.status === 'pending');
    expect(pending).toHaveLength(50);
    expect(workspace.pendingProposalsPage).toEqual({
      remaining: 1,
      nextBefore: pending.at(-1)!.id,
    });
    const archives = workspace.agentArchives;
    const archivedGrants = workspace.grants.filter(
      (g) => g.revoked || Date.parse(g.expiresAt) <= Date.now(),
    );
    const past = workspace.proposals.filter((p) => p.status !== 'pending');
    const expectedGrants =
      await sql`select id from host.grants where revoked or expires_at <= now() order by created_at desc, id desc`;
    const expectedProposals =
      await sql`select id from host.proposals where status <> 'pending' order by created_at desc, id desc`;
    for (const [first, page, fetchPage, expected] of [
      [archivedGrants, archives.inactiveGrants, inactiveGrantsPage, expectedGrants],
      [past, archives.pastProposals, pastProposalsPage, expectedProposals],
    ] as const) {
      expect(first).toHaveLength(50);
      expect(page.remaining).toBe(55);
      const second = await fetchPage({ before: page.nextBefore });
      expect(second.items).toHaveLength(50);
      expect(second.remaining).toBe(5);
      const last = await fetchPage({ before: second.nextBefore });
      expect(last).toMatchObject({ remaining: 0, nextBefore: null });
      expect([...first, ...second.items, ...last.items].map(({ id }) => id)).toEqual(
        expected.map(({ id }) => id),
      );
    }
    const expiring = active[0]!;
    await sql`update host.grants set expires_at = now() where id = ${expiring.id}`;
    const afterExpiry = await inactiveGrantsPage({ before: expectedGrants.at(-1)!.id });
    expect(afterExpiry.items.map((g) => g.id)).toEqual([expiring.id]);
    expect(afterExpiry.remaining).toBe(0);
    const expectedPending =
      await sql`select id from host.proposals where status = 'pending' order by created_at desc, id desc`;
    const before = workspace.pendingProposalsPage.nextBefore;
    await sql`update host.proposals set status = 'rejected' where id = ${before!}`;
    const lastPending = await pendingProposalsPage({ before });
    expect(lastPending).toMatchObject({ remaining: 0, nextBefore: null });
    expect([...pending, ...lastPending.items].map((row) => row.id)).toEqual(
      expectedPending.map((row) => row.id),
    );
  });

  it('reads grants and proposals from the same snapshot as the rest of the workspace', async () => {
    const scope = { from: '2026-10-01', to: '2026-10-31', includeNotes: false };
    await readSnapshot(async (tx) => {
      const initial = await readAgentWorkspaceLists(tx);
      expect(initial).toMatchObject({ grants: [], proposals: [] });

      const { grant } = await createGrant({ ...scope, label: 'Concurrent grant' });
      await connection()`insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest)
        values (${randomUUID()}, ${grant.id}, 'pending', 'Concurrent proposal', '[]', '[]', '{}', 'synthetic')`;

      expect(await readAgentWorkspaceLists(tx)).toEqual(initial);
    });
    const refreshed = await readWorkspaceResponse(scope);
    expect(refreshed.grants.map((grant) => grant.label)).toEqual(['Concurrent grant']);
    expect(refreshed.proposals.map((proposal) => proposal.summary)).toEqual([
      'Concurrent proposal',
    ]);
  });

  it('issues no authority before owner approval and never exposes the secret in browser data/storage', async () => {
    const request = await start();
    await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await connection()`select * from host.grants`).toHaveLength(0);
    expect(
      JSON.stringify(await connection()`select * from agent_bridge.connections`),
    ).not.toContain(request.token);
    const inspection = await inspectConnection({ id: request.id });
    expect(inspection).toMatchObject({ status: 'pending', grant: null });
    expect(JSON.stringify(inspection)).not.toContain(request.code);
    expect(JSON.stringify(inspection)).not.toContain(request.token);
    expect(JSON.stringify(inspection)).not.toContain('token_hash');
    await expect(pollConnection('A'.repeat(43))).rejects.toMatchObject({ status: 401 });
  });

  it('atomically approves once, polls successfully, and reuses the ordinary scoped grant permissions', async () => {
    const request = await start();
    const results = await Promise.all([
      approveConnection(approval(request)),
      approveConnection(approval(request)),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0].status).toBe('approved');
    expect(await connection()`select * from host.grants`).toHaveLength(1);
    expect(await pollConnection(request.token)).toEqual(results[0]);
    expect((await contextForToken(request.token)).scope).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      includeNotes: false,
    });
    await expect(
      approveConnection({ ...approval(request), includeNotes: true }),
    ).rejects.toMatchObject({ code: 'connection_conflict' });
    await revokeGrant({ id: results[0].grant!.id });
    await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it.each([
    { duration: 'the seven-day default', expiry: {}, hours: 168 },
    { duration: 'the exact 30-day maximum', expiry: { expiresInHours: 720 }, hours: 720 },
  ])('persists $duration for direct grants and browser approvals', async ({ expiry, hours }) => {
    const { id, code } = await start();
    const input = {
      label: 'Synthetic coach',
      version: 2,
      history: null,
      planning: { from: '2026-10-01', to: '2026-10-31' },
      ...expiry,
    };
    const startedAt = Date.now();
    const direct = await createGrant(input);
    const approved = await approveConnection({ ...input, id, code });
    const finishedAt = Date.now();
    const stored = await connection()<
      { id: string; expires_at: Date }[]
    >`select id, expires_at from host.grants`;
    expect(stored).toHaveLength(2);
    for (const grant of [direct.grant, approved.grant!]) {
      const expiresAt = Date.parse(grant.expiresAt);
      expect(stored.find((row) => row.id === grant.id)?.expires_at.getTime()).toBe(expiresAt);
      expect(expiresAt).toBeGreaterThanOrEqual(startedAt + hours * 3_600_000);
      expect(expiresAt).toBeLessThanOrEqual(finishedAt + hours * 3_600_000);
    }
  });

  it('rejects mismatched codes, invalid scope or expiry, and forged connection identifiers without issuing grants', async () => {
    const request = await start();
    await expect(
      approveConnection({
        ...approval(request),
        code: request.code === '0000-0000' ? '1111-1111' : '0000-0000',
      }),
    ).rejects.toMatchObject({ code: 'code_mismatch' });
    await expect(approveConnection({ ...approval(request), to: '2027-12-31' })).rejects.toThrow();
    await expect(
      approveConnection({ ...approval(request), expiresInHours: 721 }),
    ).rejects.toThrow();
    await expect(
      approveConnection({ ...approval(request), id: randomUUID() }),
    ).rejects.toMatchObject({ code: 'connection_expired' });
    expect(await connection()`select * from host.grants`).toHaveLength(0);
  });

  it('keeps a declined request unusable and reports denial to its originating terminal', async () => {
    const request = await start();
    await denyConnection({ id: request.id });
    expect(await pollConnection(request.token)).toMatchObject({ status: 'denied', grant: null });
    await expect(approveConnection(approval(request))).rejects.toMatchObject({
      code: 'connection_unavailable',
    });
    await cancelConnection(request.token);
    expect(await inspectConnection({ id: request.id })).toMatchObject({ status: 'denied' });
    expect(await connection()`select * from host.grants`).toHaveLength(0);
  });

  it('expires abandoned requests and retains the separate expiration of approved grants', async () => {
    const request = await start();
    await connection()`update agent_bridge.connections set expires_at=now()-interval '1 second' where id=${request.id}`;
    expect(await pollConnection(request.token)).toMatchObject({ status: 'expired' });
    await expect(approveConnection(approval(request))).rejects.toMatchObject({
      code: 'connection_expired',
    });
    const next = await start(),
      approved = await approveConnection(approval(next));
    await connection()`update host.grants set expires_at=now()-interval '1 second' where id=${approved.grant!.id}`;
    expect(await pollConnection(next.token)).toMatchObject({ status: 'expired' });
    expect(await inspectConnection({ id: next.id })).toMatchObject({
      status: 'expired',
      grant: null,
    });
    await expect(contextForToken(next.token)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('keeps the signed-in owner’s receipt for the active grant after the handoff closes', async () => {
    const request = await start();
    const approved = await approveConnection({ ...approval(request), expiresInHours: 24 });
    const sql = connection();
    await sql`update agent_bridge.connections set created_at=now()-interval '1 day 1 minute', expires_at=now()-interval '1 second' where id=${request.id}`;
    await start(); // A subsequent enrollment cleans up old requests.
    const receipt = await inspectConnection({ id: request.id });
    expect(receipt).toMatchObject({ status: 'approved', grant: approved.grant });
    expect(JSON.stringify(receipt)).not.toContain(request.token);
    expect(await pollConnection(request.token)).toMatchObject({ status: 'expired', grant: null });
    await expect(approveConnection(approval(request))).rejects.toMatchObject({
      code: 'connection_expired',
    });
    await revokeGrant({ id: approved.grant!.id });
    expect(await inspectConnection({ id: request.id })).toMatchObject({
      status: 'cancelled',
      grant: null,
    });
    await start();
    await expect(inspectConnection({ id: request.id })).rejects.toMatchObject({
      code: 'connection_missing',
    });
  });

  it('blocks pending proposals on disconnect even after enrollment prunes the expired pairing', async () => {
    const request = await start();
    const scope = approval(request);
    const approved = await approveConnection({ ...scope, expiresInHours: 1 });
    const { contextDigest } = await contextForToken(request.token);
    const proposal = await submitProposal(request.token, {
      contextDigest,
      summary: 'Pending plan',
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'plan.create', values: { title: 'Pending plan', startDate: scope.from } },
      ],
    });
    const review = { id: proposal.id, digest: proposal.digest };
    const sql = connection();
    await sql`
      update agent_bridge.connections
      set created_at = now() - interval '2 days', expires_at = now() - interval '47 hours 50 minutes'
      where id = ${request.id}`;
    const [grant] = await sql`
      update host.grants set expires_at = now() - interval '47 hours'
      where id = ${approved.grant!.id} returning revoked`;
    expect(grant.revoked).toBe(false);
    expect(await inspectConnection({ id: request.id })).toMatchObject({
      status: 'expired',
      grant: null,
    });

    const next = await start();
    await expect(inspectConnection({ id: request.id })).rejects.toMatchObject({
      code: 'connection_missing',
    });
    await approveConnection(approval(next));
    expect((await reviewProposal(review)).applicability).toBe('ready');

    expect(await cancelConnection(request.token)).toEqual({ ok: true });
    expect(await cancelConnection(request.token)).toEqual({ ok: true });
    expect((await reviewProposal(review)).applicability).toBe('revoked');
    await expect(applyProposal({ ...review, idempotencyKey: randomUUID() })).rejects.toMatchObject({
      status: 403,
      code: 'invalid_grant',
    });
    expect((await inspectConnection({ id: next.id })).status).toBe('approved');
  });

  it('cancellation cannot leave an unsaved approved grant active', async () => {
    const request = await start();
    await approveConnection(approval(request));
    await cancelConnection(request.token);
    await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await pollConnection(request.token)).toMatchObject({ status: 'cancelled' });
    await expect(approveConnection(approval(request))).rejects.toMatchObject({
      code: 'connection_unavailable',
    });
  });

  it('limits unauthenticated enrollment volume and asks excessively fast pollers to slow down', async () => {
    const request = await start();
    expect(await pollConnection(request.token)).toMatchObject({ status: 'pending' });
    expect(await pollConnection(request.token)).toEqual({ status: 'slow_down' });
    for (let i = 1; i < 5; i++) await start();
    await expect(start()).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
  });
});
