import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot } from '../../packages/host/src/db';
import { digest, randomToken } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import { agentAccessStatusSchema } from '@athlete-panel/contracts';
import {
  accessForToken,
  changeWorkoutDates,
  startConnection,
  inspectConnection,
  pollConnection,
} from '../../plugins/agent-bridge/connections';
import { approveConnection, previewRole } from '../../plugins/agent-bridge/role-approval';
import { renewConnection } from '../../plugins/agent-bridge/renewal';
import {
  checkUploadAccess,
  applyProposal,
  contextForToken,
  reviewProposal,
  revokeGrant,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import { discoverForToken } from '../../plugins/agent-bridge/discovery';
import { readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import { readHistory } from '../../plugins/agent-bridge/history';
import { legacyAgentGrants, previousRole } from '../fixtures/legacy-agent-grants';
import { todayInTimeZone, addDays } from '../../plugins/training/public/shared';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';

const url = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.connections, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals, agent_bridge.planning_reads,host.grants, host.request_budgets,agent_bridge.proposal_access,agent_bridge.role_approvals`;
});
afterAll(closeDatabase);
const today = todayInTimeZone();
const plan = {
  action: 'plan.create',
  values: { title: 'Synthetic week', startDate: today },
};
const draft = (contextDigest: string) => ({
  commands: [plan],
  contextDigest,
  idempotencyKey: randomUUID(),
  summary: 'Plan one week',
});
it.each(Object.entries({ ...legacyAgentGrants, previousRole }))(
  'refuses a leftover %s credential even if its revoked flag is cleared',
  async (_, scope) => {
    const sql = connection(),
      token = randomToken();
    await sql`insert into host.grants(id,label,token_hash,scope,expires_at) values(${randomUUID()},'Obsolete',${digest(token)},${sql.json(scope)},now()+interval '1 hour')`;
    for (const operation of ['access', 'source-info', 'discover', 'context']) {
      const response = await GET(
        new Request('http://localhost/api/agent/' + operation, {
          headers: { authorization: 'Bearer ' + token },
        }),
        { params: Promise.resolve({ operation }) },
      );
      expect(response.status, operation).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid_grant' } });
    }
  },
);
it('serves owner receipts and live discovery from the same credential', async () => {
  const {
    grant: { id },
    token,
  } = await pairAgent();
  const [stored] = await connection()`select scope from host.grants where id=${id}`;
  expect(stored.scope).toMatchObject({ version: 4, terms: 1, role: 'Full coaching', demo: false });
  expect(stored.scope).not.toHaveProperty('planning');
  expect(stored.scope).not.toHaveProperty('history');
  const request = () =>
    GET(
      new Request('http://localhost/api/agent/discover', {
        headers: { authorization: 'Bearer ' + token },
      }),
      { params: Promise.resolve({ operation: 'discover' }) },
    );
  const result = await (await request()).json();
  expect(result).toMatchObject({ role: 'Full coaching', terms: 1, protocol: 1 });
  expect(result.commands).toContain('activity-samples');
  expect(result.commands).not.toContain('apply');
  const old = agentAccessStatusSchema.parse(await accessForToken(token));
  expect(old.grant).toMatchObject({
    version: 2,
    planning: { allowWorkoutLogs: true, allowStrengthLogs: true },
  });
  expect((await readSnapshot((tx) => readAgentWorkspaceLists(tx))).grants[0]).toMatchObject(
    old.grant,
  );
  await checkUploadAccess(token);
  await changeWorkoutDates({
    id,
    previous: { from: null, to: null },
    dates: { from: '2026-10-01', to: '2026-10-31' },
  });
  expect((await discoverForToken(token)).revision).not.toBe(result.revision);
  expect((await connection()`select scope from host.grants where id=${id}`)[0]?.scope).toEqual({
    ...stored.scope,
    decisionId: expect.any(String),
    workoutDates: { from: '2026-10-01', to: '2026-10-31' },
  });
  await changeWorkoutDates({
    id,
    previous: { from: '2026-10-01', to: '2026-10-31' },
    dates: { from: null, to: null },
  });
  expect((await discoverForToken(token)).revision).not.toBe(result.revision);
  expect(
    await connection()`select id from agent_bridge.role_approvals where grant_id=${id}`,
  ).toHaveLength(3);
  await revokeGrant({ id });
  expect((await request()).status).toBe(401);
});
it.each(['Plan', 'Analyse'] as const)(
  'rejects unauthorized and mixed %s writes before simulation',
  async (role) => {
    const { token } = await pairAgent({ role });
    const result = await discoverForToken(token);
    expect(result.commands.sort()).toEqual(['strength-history', 'weekly-review']);
    if (role === 'Analyse')
      await expect(contextForToken(token)).rejects.toMatchObject({ status: 403 });
    await expect(checkUploadAccess(token)).rejects.toMatchObject({ status: 403 });
    for (const operation of ['race-import', 'activity-samples', 'file-library', 'race-proposals']) {
      const request = new Request('http://localhost/api/agent/' + operation, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: '{}',
      });
      expect(
        (await POST(request, { params: Promise.resolve({ operation }) })).status,
        operation,
      ).toBe(403);
    }
    const log = {
      action: 'workout.complete',
      id: randomUUID(),
      expectedRevision: 1,
      values: { performedDate: '2026-10-31', status: 'completed', durationSeconds: 600 },
    };
    await expect(
      submitProposal(token, { ...draft('a'.repeat(64)), commands: [plan, log] }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    if (role === 'Analyse')
      await expect(submitProposal(token, draft('a'.repeat(64)))).rejects.toMatchObject({
        code: 'forbidden',
      });
    expect(await connection()`select * from host.proposals`).toHaveLength(0);
  },
);
it('invalidates planning, history, owner review and Apply when approved dates change', async () => {
  const dates = { from: today, to: addDays(today, 5) };
  const { token, grant } = await pairAgent({ workoutDates: dates });
  const { contextDigest } = await contextForToken(token);
  const { reviewToken } = await readHistory(token, 'discover');
  const proposal = await submitProposal(token, draft(contextDigest));
  const review = { id: proposal.id, digest: proposal.digest };
  expect((await reviewProposal(review)).applicability).toBe('ready');
  await changeWorkoutDates({ id: grant.id, previous: dates, dates: { from: null, to: null } });
  await expect(readHistory(token, 'context', { reviewToken })).rejects.toMatchObject({
    code: 'history_changed',
  });
  await expect(submitProposal(token, draft(contextDigest))).rejects.toMatchObject({
    code: 'stale_context',
  });
  expect((await reviewProposal(review)).applicability).toBe('conflict');
  await expect(applyProposal({ ...review, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'invalid_grant',
  });
});

it('refreshes rolling history at midnight while keeping a future workout proposal reviewable', async () => {
  const {
    token,
    grant: { id },
  } = await pairAgent();
  try {
    vi.setSystemTime(new Date(today + 'T12:00:00Z'));
    const { reviewToken } = await readHistory(token, 'discover');
    const { contextDigest } = await contextForToken(token);
    const proposal = await submitProposal(token, {
      ...draft(contextDigest),
      commands: [
        {
          action: 'workout.create',
          values: {
            title: 'Easy run',
            sport: 'running',
            durationSeconds: 1200,
            schedule: { kind: 'independent', date: addDays(today, 3) },
          },
        },
      ],
    });
    const review = { id: proposal.id, digest: proposal.digest };
    expect((await reviewProposal(review)).applicability).toBe('ready');
    vi.setSystemTime(new Date(addDays(today, 1) + 'T12:00:00Z'));
    await expect(readHistory(token, 'context', { reviewToken })).rejects.toMatchObject({
      code: 'history_changed',
    });
    expect((await reviewProposal(review)).applicability).toBe('ready');
    await changeWorkoutDates({
      id,
      previous: { from: null, to: null },
      dates: { from: today, to: addDays(today, 30) },
    });
    expect((await reviewProposal(review)).applicability).toBe('conflict');
  } finally {
    vi.useRealTimers();
  }
});

const currentList = async () =>
  (await readSnapshot((tx) => readAgentWorkspaceLists(tx))).grants.filter((g) => 'role' in g);
it.each(['Full coaching', 'Analyse', 'Plan'] as const)(
  'binds %s pairing to the reviewed limits, credential, terms and expiry',
  async (role) => {
    const label = 'Synthetic role',
      { id, token, code } = await startConnection({ label });
    const { reviewedAt } = await inspectConnection({ id });
    const choice = {
      kind: 'pair',
      id,
      terms: 1,
      label,
      role,
      reviewedAt,
      weekStartsOn: 1,
      expiresInHours: 24,
    };
    const { review, expiresAt, access } = await previewRole(choice);
    expect(await currentList()).toHaveLength(0);
    expect(access.planning?.allowStrengthLogs === true).toBe(role === 'Full coaching');
    expect(access.planning === null).toBe(role === 'Analyse');
    for (const patch of [
      { allowStrengthLogs: true },
      { role: role === 'Analyse' ? 'Plan' : 'Analyse' },
      { terms: 2 },
      { label: 'Other' },
      { expiresInHours: 720 },
      { workoutDates: { from: '2026-03-03', to: '2026-04-04' } },
    ]) {
      await expect(
        approveConnection({ choice: { ...choice, ...patch }, code, review }),
      ).rejects.toThrow();
    }
    await expect(
      approveConnection({ choice, code: code === 'AAAA-AAAA' ? 'FFFF-FFFF' : 'AAAA-AAAA', review }),
    ).rejects.toMatchObject({ code: 'code_mismatch' });
    const results = await Promise.allSettled([
      approveConnection({ choice, code, review }),
      approveConnection({ choice, code, review }),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await pollConnection(token)).toMatchObject({
      status: 'approved',
      role,
      grant: { ...access, expiresAt },
    });
    expect(await discoverForToken(token)).toMatchObject({ role });
    const [g] = await currentList();
    expect(g).toMatchObject({ role, expiresAt });
    await renewConnection({ id: g!.id, review: g!.renewal!.review });
    expect((await discoverForToken(token)).role).toBe(role);
  },
);

it('requires a new pairing to change roles', async () => {
  const { grant, token } = await pairAgent({ role: 'Plan' });
  const [entry] = await currentList();
  await expect(
    previewRole({
      kind: 'switch',
      id: grant.id,
      terms: 1,
      role: 'Full coaching',
      renewal: entry!.renewal!.review,
    }),
  ).rejects.toThrow();
  expect((await discoverForToken(token)).role).toBe('Plan');
});
