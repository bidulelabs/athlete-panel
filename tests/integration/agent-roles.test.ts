import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot } from '../../packages/host/src/db';
import { digest, randomToken } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import {
  agentAccessStatusSchema,
  grantScopeSchema,
  type StoredGrantScope,
} from '@athlete-panel/contracts';
import {
  accessForToken,
  changeWorkoutDates,
  startConnection,
  inspectConnection,
  pollConnection,
} from '../../plugins/agent-bridge/connections';
import {
  approveConnection,
  previewRole,
  switchRole,
} from '../../plugins/agent-bridge/role-approval';
import { renewConnection } from '../../plugins/agent-bridge/renewal';
import { approveConnection as legacyPair } from '../support/legacy-connection';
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
import { legacyAgentGrants } from '../fixtures/legacy-agent-grants';
import { savedRole } from '../fixtures/agent-roles';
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
async function install(scope: StoredGrantScope) {
  const token = randomToken(),
    id = randomUUID(),
    sql = connection();
  await sql`insert into host.grants(id,label,token_hash,scope,expires_at) values(${id},'Synthetic coach',${digest(token)},${sql.json(scope)},now()+interval '1 hour')`;
  return {
    token,
    id,
    replace: async (next: StoredGrantScope) => {
      await sql`update host.grants set scope=${sql.json(next)} where id=${id}`;
    },
  };
}
const plan = {
  action: 'plan.create',
  values: { title: 'Synthetic week', startDate: '2026-10-31' },
};
const draft = (contextDigest: string) => ({
  commands: [plan],
  contextDigest,
  idempotencyKey: randomUUID(),
  summary: 'Plan one week',
});
it.each(Object.entries(legacyAgentGrants))(
  'preserves %s without inferring a role',
  async (_, scope) => {
    const { token } = await install(grantScopeSchema.parse(scope));
    const result = await discoverForToken(token);
    expect(result.role).toBeNull();
    expect(result.access).toEqual(scope);
    expect((await accessForToken(token)).grant).toMatchObject(scope);
  },
);
it('serves old clients, owner receipts and live discovery from the same credential', async () => {
  const saved = savedRole('Full coaching'),
    { id, token } = await install(saved);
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
    ...saved,
    decisionId: expect.any(String),
    planning: { ...saved.planning, workoutDates: { from: '2026-10-01', to: '2026-10-31' } },
  });
  await changeWorkoutDates({
    id,
    previous: { from: '2026-10-01', to: '2026-10-31' },
    dates: { from: null, to: null },
  });
  expect((await discoverForToken(token)).revision).not.toBe(result.revision);
  expect(
    await connection()`select id from agent_bridge.role_approvals where grant_id=${id}`,
  ).toHaveLength(2);
  await revokeGrant({ id });
  expect((await request()).status).toBe(401);
});
it.each(['Plan', 'Analyse'] as const)(
  'rejects unauthorized and mixed %s writes before simulation',
  async (role) => {
    const { token } = await install(savedRole(role));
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
it('invalidates planning, history, owner review and Apply on a role change', async () => {
  const { token, replace } = await install(savedRole('Plan'));
  const { contextDigest } = await contextForToken(token);
  const { reviewToken } = await readHistory(token, 'discover');
  const proposal = await submitProposal(token, draft(contextDigest));
  const review = { id: proposal.id, digest: proposal.digest };
  expect((await reviewProposal(review)).applicability).toBe('ready');
  await replace(savedRole('Full coaching'));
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
  const { token, id } = await install(savedRole('Full coaching'));
  try {
    vi.setSystemTime(new Date('2026-10-31T12:00:00Z'));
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
            schedule: { kind: 'independent', date: '2026-11-03' },
          },
        },
      ],
    });
    const review = { id: proposal.id, digest: proposal.digest };
    expect((await reviewProposal(review)).applicability).toBe('ready');
    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    await expect(readHistory(token, 'context', { reviewToken })).rejects.toMatchObject({
      code: 'history_changed',
    });
    expect((await reviewProposal(review)).applicability).toBe('ready');
    await changeWorkoutDates({
      id,
      previous: { from: null, to: null },
      dates: { from: '2026-10-01', to: '2026-11-30' },
    });
    expect((await reviewProposal(review)).applicability).toBe('conflict');
  } finally {
    vi.useRealTimers();
  }
});

const currentList = async () => (await readSnapshot((tx) => readAgentWorkspaceLists(tx))).grants;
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

it('previews sensitive additions without changing a legacy pairing and switches exactly once with the original credential', async () => {
  const label = 'Synthetic legacy',
    pair = await startConnection({ label });
  const old = await legacyPair({
    label,
    id: pair.id,
    code: pair.code,
    ...legacyAgentGrants.planWithLogs,
  });
  const [entry] = await currentList();
  const choice = {
    kind: 'switch',
    role: 'Full coaching',
    terms: 1,
    id: entry!.id,
    renewal: entry!.renewal!.review,
  };
  const { review, access, expiresAt } = await previewRole(choice);
  expect(access.planning?.workoutFiles?.library).toBe(true);
  expect(access.history?.activityComparisons?.recordings).toBe('all');
  expect((await accessForToken(pair.token)).grant).toEqual(old.grant);
  await expect(switchRole({ choice: { ...choice, role: 'Analyse' }, review })).rejects.toThrow();
  const result = await Promise.allSettled([
    switchRole({ choice, review }),
    switchRole({ choice, review }),
  ]);
  expect(result.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect((await accessForToken(pair.token)).grant).toMatchObject({
    ...access,
    id: entry!.id,
    expiresAt,
  });
  expect((await discoverForToken(pair.token)).role).toBe('Full coaching');
  await expect(renewConnection({ id: entry!.id, review: choice.renewal })).rejects.toThrow();
});

it('retires logging enrollment without changing or renewing a logging-only token', async () => {
  const label = 'Logging fixture';
  await expect(
    startConnection({
      label,
      requestedLog: { action: 'workout.complete', performedDate: '2026-10-12' },
    }),
  ).rejects.toMatchObject({ code: 'upgrade_required' });
  const pair = await startConnection({ label });
  await legacyPair({ label, id: pair.id, code: pair.code, ...legacyAgentGrants.loggingOnly });
  const [entry] = await currentList();
  expect(entry!.renewal).toBeUndefined();
  expect((await discoverForToken(pair.token)).access).toMatchObject(legacyAgentGrants.loggingOnly);
  await expect(
    previewRole({
      kind: 'switch',
      id: entry!.id,
      role: 'Full coaching',
      terms: 1,
      renewal: '0'.repeat(64),
    }),
  ).rejects.toThrow();
});

it('rejects stale role changes after unchanged renewal or disconnection', async () => {
  for (const cause of ['renew', 'revoke']) {
    const label = 'Prior coach',
      pair = await startConnection({ label });
    const approved = await legacyPair({
      label,
      id: pair.id,
      code: pair.code,
      ...legacyAgentGrants.planWithLogs,
    });
    const id = approved.grant!.id,
      current = (await currentList()).find((item) => item.id === id)!;
    const renewal = current.renewal!.review;
    const choice = { kind: 'switch', role: 'Analyse', id, terms: 1, renewal };
    const { review } = await previewRole(choice);
    if (cause === 'renew') await renewConnection({ id, review: renewal });
    else await revokeGrant({ id });
    await expect(switchRole({ choice, review })).rejects.toThrow();
    const saved = await connection()`select scope,revoked from host.grants where id=${id}`;
    expect(saved[0]).toMatchObject({
      scope: legacyAgentGrants.planWithLogs,
      revoked: cause === 'revoke',
    });
  }
});
