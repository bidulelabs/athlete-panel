import { pairAgent } from '../support/agent-pair';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';
import { approveConnection, previewRole } from '../../plugins/agent-bridge/role-approval';
import { savedRole } from '../fixtures/agent-roles';
import { resolveProposalAccess } from '../../plugins/agent-bridge/role-policy';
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
  reviewProposal,
  rejectProposal,
  rejectProposals,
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
  it.each([undefined, '0', '99'])(
    'requires a matching client before enrollment for protocol %s',
    async (protocol) => {
      const response = await POST(
        new Request('http://localhost/api/agent/connect', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(protocol && { 'X-Athlete-Panel-Protocol': protocol }),
          },
          body: JSON.stringify({ label: 'Standalone client' }),
        }),
        { params: Promise.resolve({ operation: 'connect' }) },
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        error: {
          code: 'agent_update_required',
          message: expect.stringContaining('/agent-setup/start.md'),
        },
      });
      expect(await connection()`select id from agent_bridge.connections`).toHaveLength(0);
      expect(await connection()`select id from host.grants`).toHaveLength(0);
    },
  );
  it('only hands current Full coaching access to compatible clients', async () => {
    const { token, grant } = await pairAgent();
    const read = (operation: 'connect' | 'access', current: boolean) =>
      GET(
        new Request('http://localhost/api/agent/' + operation, {
          headers: {
            Authorization: 'Bearer ' + token,
            ...(current && { 'X-Athlete-Panel-Protocol': '1' }),
          },
        }),
        { params: Promise.resolve({ operation }) },
      );
    for (const operation of ['connect', 'access'] as const) {
      const legacy = await read(operation, false);
      expect(legacy.status).toBe(409);
      expect(await legacy.json()).toEqual({
        error: { code: 'agent_update_required', message: expect.any(String) },
      });
    }
    // The handoff has a one-second polling interval.
    await connection()`update agent_bridge.connections set last_polled_at=null where grant_id=${grant.id}`;
    for (const operation of ['connect', 'access'] as const) {
      const response = await read(operation, true);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        grant: {
          id: grant.id,
          history: {
            activityComparisons: {
              heartRateReadings: true,
              gpsCoordinates: true,
              recordings: 'all',
            },
          },
        },
      });
    }
  });
  it.each([
    { requestedLog: { action: 'workout.complete', performedDate: '2026-10-12' } },
    { requestedLog: { action: 'workout.logStrengthLoads', performedDate: '2026-10-12' } },
    { role: 'Log workout' },
    { kind: 'switch' },
    { logOnly: 'workout.complete' },
    { includeNotes: true },
  ])(
    'rejects retired or injected enrollment options %j before creating a pairing',
    async (options) => {
      const response = await POST(
        new Request('http://localhost/api/agent/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Athlete-Panel-Protocol': '1' },
          body: JSON.stringify({ label: 'Synthetic terminal', ...options }),
        }),
        { params: Promise.resolve({ operation: 'connect' }) },
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'validation' } });
      expect(await connection()`select id from agent_bridge.connections`).toHaveLength(0);
      expect(await connection()`select id from host.grants`).toHaveLength(0);
    },
  );
  async function approval({ id, code }: { id: string; code: string }, expiresInHours = 168) {
    const { reviewedAt } = await inspectConnection({ id });
    const choice = {
      kind: 'pair',
      id,
      terms: 1,
      label: 'Approved agent',
      role: 'Full coaching',
      reviewedAt,
      weekStartsOn: 1,
      expiresInHours,
    };
    const { review } = await previewRole(choice);
    return { choice, code, review };
  }
  const approve = async (request: { id: string; code: string }, hours?: number) =>
    approveConnection(await approval(request, hours));

  const summary = async (id: string) =>
    (await readSnapshot((tx) => readAgentWorkspaceLists(tx))).grants.find((g) => g.id === id)!;
  async function listed(id: string) {
    const row = await summary(id);
    if (!('role' in row)) throw new Error('Expected an active connection.');
    return row;
  }

  it('renews a verified grant exactly once without changing the saved scope or handoff', async () => {
    const pairing = await start();
    const approved = (await approve(pairing)).grant!;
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
    const sameName = (await approve(second)).grant!;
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
    const { id } = (await approve(pairing, 720)).grant!;
    const { contextDigest } = await contextForToken(pairing.token);
    const proposal = await submitProposal(pairing.token, {
      contextDigest,
      summary: 'Keep the original deadline',
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'plan.create', values: { title: 'Pending plan', startDate: todayInTimeZone() } },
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

  it('uses the exact preview expiry and preserves the owner’s latest boundaries', async () => {
    const sql = connection();
    const pairing = await start();
    const { reviewedAt } = await inspectConnection({ id: pairing.id });
    const day = todayInTimeZone();
    const previous = { from: null, to: null };
    const input = {
      kind: 'pair',
      id: pairing.id,
      terms: 1,
      label: 'Private coaching',
      role: 'Full coaching',
      weekStartsOn: 1,
      expiresInHours: 720,
    };
    await expect(
      previewRole({ ...input, reviewedAt: new Date(Date.now() + 3600000).toISOString() }),
    ).rejects.toMatchObject({ code: 'stale_grant' });
    const choice = { ...input, reviewedAt };
    const { review } = await previewRole(choice);
    const grant = (await approveConnection({ choice, code: pairing.code, review })).grant!;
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
      version: 2,
      id,
      expiresAt: current.expiresAt,
      history: grant.history,
      planning: { ...grant.planning, workoutDates: dates },
    });
  });

  it.each(['expired', 'revoked', 'cancelled', 'wrong identity', 'demo'])(
    'blocks renewal for %s credentials',
    async (state) => {
      const sql = connection();
      const pairing = await start();
      const { id } = (await approve(pairing)).grant!;
      const { review } = (await listed(id)).renewal!;
      if (state === 'expired') await sql`update host.grants set expires_at=now() where id=${id}`;
      if (state === 'revoked') await revokeGrant({ id });
      if (state === 'cancelled') await cancelConnection(pairing.token);
      if (state === 'wrong identity')
        await sql`update agent_bridge.connections set token_hash='different' where grant_id=${id}`;
      if (state === 'demo')
        await sql`update agent_bridge.connections set approval=approval || '{"demoSessionHash":"other"}' where grant_id=${id}`;
      const row = await summary(id);
      expect(row).not.toHaveProperty('renewal');
      if (['expired', 'revoked', 'cancelled'].includes(state)) {
        expect(Object.keys(row).sort()).toEqual(['expiresAt', 'id', 'label', 'revoked']);
      }
      await expect(renewConnection({ id, review })).rejects.toMatchObject({
        code: 'invalid_grant',
      });
    },
  );

  it('keeps active grants visible and pages pending proposals and both archives across tied timestamps', async () => {
    const sql = connection();
    const scope = { from: '2026-10-01', to: '2026-10-31' };
    // Both lists have 51 current items and 105 newer archived items, all tied within each group.
    await sql`with grants as (
      insert into host.grants(id, token_hash, label, scope, expires_at, revoked, created_at)
      select gen_random_uuid(), gen_random_uuid()::text, n::text,
        case when n<=51 then ${sql.json(savedRole('Plan'))}::jsonb else '{"version":913}'::jsonb end,
        case when n > 51 and n % 2 = 0 then now() else now() + interval '1 day' end,
        n > 51 and n % 2 = 1, case when n <= 51 then now() - interval '1 hour' else now() end
      from generate_series(1,156) n returning id, label, created_at
    ) insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest, created_at)
      select gen_random_uuid(), id, case when label::int <= 51 then 'pending' else 'rejected' end,
        label, '[]', '[]', '{}', 'synthetic', created_at from grants`;
    const { accessDigest } = await readSnapshot((tx) =>
      resolveProposalAccess(tx, savedRole('Plan')),
    );
    await sql`insert into agent_bridge.proposal_access(proposal_id,revision,expires_at)
      select id,${accessDigest},created_at+interval '7 days' from host.proposals where status='pending'`;
    const workspace = await readWorkspaceResponse(scope);
    const active = workspace.grants.filter((g) => 'role' in g);
    expect(active).toHaveLength(51);
    const pending = workspace.proposals.filter((p) => p.status === 'pending');
    expect(pending).toHaveLength(50);
    expect(workspace.pendingProposalsPage).toEqual({
      remaining: 1,
      nextBefore: pending.at(-1)!.id,
    });
    const archives = workspace.agentArchives;
    const archivedGrants = workspace.grants.filter((g) => !('role' in g));
    for (const grant of archivedGrants)
      expect(Object.keys(grant).sort()).toEqual(['expiresAt', 'id', 'label', 'revoked']);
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
    const expectedPending =
      await sql`select id from host.proposals where status = 'pending' order by created_at desc, id desc`;
    const before = workspace.pendingProposalsPage.nextBefore;
    await sql`update host.proposals set status = 'rejected' where id = ${before!}`;
    const lastPending = await pendingProposalsPage({ before });
    expect(lastPending).toMatchObject({ remaining: 0, nextBefore: null });
    expect([...pending, ...lastPending.items].map((row) => row.id)).toEqual(
      expectedPending.map((row) => row.id),
    );
    const expiring = active[0]!;
    await sql`update host.grants set expires_at = now() where id = ${expiring.id}`;
    const afterExpiry = await inactiveGrantsPage({ before: expectedGrants.at(-1)!.id });
    expect(afterExpiry.items.map((g) => g.id)).toEqual([expiring.id]);
    expect(afterExpiry.remaining).toBe(0);
  });

  it('reads grants and proposals from the same snapshot as the rest of the workspace', async () => {
    const scope = { from: '2026-10-01', to: '2026-10-31' };
    await readSnapshot(async (tx) => {
      const initial = await readAgentWorkspaceLists(tx);
      expect(initial).toMatchObject({ grants: [], proposals: [] });

      const { token } = await pairAgent({ label: 'Concurrent grant' });
      const { contextDigest } = await contextForToken(token);
      await submitProposal(token, {
        summary: 'Concurrent proposal',
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'plan.create',
            values: { title: 'Concurrent plan', startDate: todayInTimeZone() },
          },
        ],
      });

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

  it.each([1, 4, 24, 168, 720] as const)(
    'persists the selected %i-hour term for a reviewed pairing',
    async (hours) => {
      const input = await approval(await start(), hours);
      const approved = await approveConnection(input);
      const stored = await connection()<
        { id: string; expires_at: Date }[]
      >`select id, expires_at from host.grants`;
      const expiresAt = Date.parse(input.choice.reviewedAt!) + hours * 3600000;
      expect(stored).toEqual([{ id: approved.grant!.id, expires_at: new Date(expiresAt) }]);
      expect(Date.parse(approved.grant!.expiresAt)).toBe(expiresAt);
    },
  );

  it('rejects invalid limits, expiry and forged connection identifiers without issuing grants', async () => {
    const input = await approval(await start());
    for (const patch of [{ to: '2027-12-31' }, { expiresInHours: 721 }, { id: randomUUID() }]) {
      await expect(
        approveConnection({ ...input, choice: { ...input.choice, ...patch } }),
      ).rejects.toThrow();
    }
    expect(await connection()`select * from host.grants`).toHaveLength(0);
  });

  it('keeps a declined request unusable and reports denial to its originating terminal', async () => {
    const request = await start();
    const input = await approval(request, 24);
    await denyConnection({ id: request.id });
    expect(await pollConnection(request.token)).toMatchObject({ status: 'denied', grant: null });
    await expect(approveConnection(input)).rejects.toMatchObject({
      code: 'connection_unavailable',
    });
    await cancelConnection(request.token);
    expect(await inspectConnection({ id: request.id })).toMatchObject({ status: 'denied' });
    expect(await connection()`select * from host.grants`).toHaveLength(0);
  });

  it('expires abandoned requests and retains the separate expiration of approved grants', async () => {
    const request = await start();
    const input = await approval(request, 24);
    await connection()`update agent_bridge.connections set expires_at=now()-interval '1 second' where id=${request.id}`;
    expect(await pollConnection(request.token)).toMatchObject({ status: 'expired' });
    await expect(approveConnection(input)).rejects.toMatchObject({
      code: 'connection_expired',
    });
    const next = await start(),
      approved = await approve(next);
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
    const input = await approval(request, 24);
    const approved = await approveConnection(input);
    const sql = connection();
    await sql`update agent_bridge.connections set created_at=now()-interval '1 day 1 minute', expires_at=now()-interval '1 second' where id=${request.id}`;
    await start(); // A subsequent enrollment cleans up old requests.
    const receipt = await inspectConnection({ id: request.id });
    expect(receipt).toMatchObject({ status: 'approved', grant: approved.grant });
    expect(JSON.stringify(receipt)).not.toContain(request.token);
    expect(await pollConnection(request.token)).toMatchObject({ status: 'expired', grant: null });
    await expect(approveConnection(input)).rejects.toMatchObject({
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
    const approved = await approve(request, 1);
    const { contextDigest } = await contextForToken(request.token);
    const draft = {
      contextDigest,
      summary: 'Pending plan',
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'plan.create', values: { title: 'Pending plan', startDate: todayInTimeZone() } },
      ],
    };
    const proposal = await submitProposal(request.token, draft);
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
    const fresh = await approve(next);
    expect(fresh.grant!.label).toBe(approved.grant!.label);
    expect(fresh.grant!.id).not.toBe(approved.grant!.id);
    expect((await reviewProposal(review)).applicability).not.toBe('ready');

    expect(await cancelConnection(request.token)).toEqual({ ok: true });
    expect(await cancelConnection(request.token)).toEqual({ ok: true });
    expect((await reviewProposal(review)).applicability).toBe('revoked');
    await expect(applyProposal({ ...review, idempotencyKey: randomUUID() })).rejects.toMatchObject({
      status: 403,
      code: 'invalid_grant',
    });
    expect((await inspectConnection({ id: next.id })).status).toBe('approved');
    const retry = { ...draft, contextDigest: (await contextForToken(next.token)).contextDigest };
    await expect(submitProposal(next.token, retry)).rejects.toMatchObject({
      code: 'idempotency_conflict',
    });
    await expect(
      submitProposal(next.token, {
        ...retry,
        idempotencyKey: randomUUID(),
        replaces: [proposal.id],
      }),
    ).rejects.toMatchObject({ code: 'invalid_predecessor' });
    const lists = await readSnapshot((tx) => readAgentWorkspaceLists(tx));
    expect(lists.proposals).toEqual([]);
    expect(lists.proposalInbox).toMatchObject({ expired: 1, nextExpiry: null });
    await rejectProposal({ id: proposal.id });
    await expect(
      rejectProposals({ ids: [proposal.id], idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'proposal_changed' });
    expect(await sql`select status, grant_id,decided_at from host.proposals`).toEqual([
      { status: 'pending', grant_id: approved.grant!.id, decided_at: null },
    ]);
  });

  it('cancellation cannot leave an unsaved approved grant active', async () => {
    const request = await start();
    const input = await approval(request, 24);
    await approveConnection(input);
    await cancelConnection(request.token);
    await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await pollConnection(request.token)).toMatchObject({ status: 'cancelled' });
    await expect(approveConnection(input)).rejects.toMatchObject({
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
