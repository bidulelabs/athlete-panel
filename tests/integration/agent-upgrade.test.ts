import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { it, vi, expect } from 'vitest';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';
import { agentOperations } from '../../packages/contracts/src/agent-operations';
import { digest } from '../../packages/host/src/crypto';
import { checkSchema } from '../../packages/host/src/schema';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, readSnapshot } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import {
  accessForToken,
  changeWorkoutDates,
  pollConnection,
  inspectConnection,
} from '../../plugins/agent-bridge/connections';
import { renewConnection } from '../../plugins/agent-bridge/renewal';
import { previewRole, approveConnection } from '../../plugins/agent-bridge/role-approval';
import { coachingHistory } from '../../plugins/agent-bridge/coaching-memory';
import { readAgentWorkspaceLists, inboxPage } from '../../plugins/agent-bridge/workspace-lists';
import { undoChange } from '../../plugins/training/service';
import { retainedEvidence, seedPreviousConnections } from '../support/agent-upgrade';

// Replay the retained SQL and real migration journal. Never erase a migration
// from a current database or depend on a Git checkout being available in CI.
const build = vi.hoisted(() => ({ through: Infinity, enabled: true, release: '' }));
vi.mock('../../instance/registry.metadata', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../instance/registry.metadata')>();
  return {
    ...original,
    get registry() {
      return original.registry.map((entry) =>
        entry.manifest.id === 'agent-bridge' ? { ...entry, enabled: build.enabled } : entry,
      );
    },
    get schemaSignature() {
      return build.release || original.schemaSignature;
    },
    get migrationPlan() {
      return original.migrationPlan.filter(
        (m) => m.id !== 'agent-bridge' || parseInt(m.file.split('/').pop()!, 10) <= build.through,
      );
    },
  };
});

async function withDatabase(run: () => Promise<void>) {
  const url = new URL(isolatedDatabaseUrl());
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const name = 'agent_upgrade_' + randomUUID().replaceAll('-', '') + '_test';
  await closeDatabase();
  await admin`create database ${admin(name)}`;
  try {
    url.pathname = '/' + name;
    vi.stubEnv('DATABASE_URL', url.toString());
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    await run();
  } finally {
    build.through = Infinity;
    build.enabled = true;
    build.release = '';
    await closeDatabase();
    vi.unstubAllEnvs();
    await admin`drop database ${admin(name)}`;
    await admin.end();
  }
}

type Previous = Awaited<ReturnType<typeof seedPreviousConnections>>;

const journal = () =>
  connection()`select name from host.migrations where plugin_id='agent-bridge' order by name`;
const active = () =>
  connection()`select id from host.grants where not revoked and expires_at>now() order by id`;

async function disabledUpgrade(token: string) {
  // Activation is read at module load. Leave 011 in the actual migration plan.
  build.enabled = false;
  vi.resetModules();
  try {
    const { migrationPlan } = await import('../../instance/registry.metadata');
    expect(migrationPlan.some((m) => m.id === 'agent-bridge' && m.file.includes('/011-'))).toBe(
      true,
    );
    const disabled = await import('../../packages/host/src/migrations');
    // An invalid build must fail before applying 011 or replacing the installed composition.
    await expect(disabled.migrate()).rejects.toThrow(
      'Required plugin cannot be disabled: agent-bridge',
    );
    const { isDeployedPluginEnabled } = await import('../../packages/host/src/plugins');
    expect(isDeployedPluginEnabled('agent-bridge')).toBe(false);
    const route = await import('../../apps/web/app/api/agent/[operation]/route');
    const response = await route.GET(
      new Request('http://localhost/api/agent/access', {
        headers: { Authorization: 'Bearer ' + token },
      }),
      { params: Promise.resolve({ operation: 'access' }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'plugin_disabled' } });
  } finally {
    build.enabled = true;
    vi.resetModules();
  }
}

async function interruptedUpgrade() {
  // Fail the journal write after all 011 statements executed. The entire reset must roll back.
  const sql = connection();
  await sql`create function host.interrupt_reset() returns trigger language plpgsql as $$
    begin raise exception 'test interruption at journal insert'; end
  $$`;
  await sql`create trigger interrupt_reset before insert on host.migrations
    for each row when (new.plugin_id='agent-bridge' and new.name like '%/011-%')
    execute function host.interrupt_reset()`;
  await expect(migrate()).rejects.toThrow('test interruption at journal insert');
  await sql`drop trigger interrupt_reset on host.migrations`;
  await sql`drop function host.interrupt_reset()`;
  expect(
    await sql`select id from agent_bridge.connections where requested_log is not null`,
  ).toHaveLength(1);
  expect(await sql`select original from agent_bridge.proposal_files`).toHaveLength(1);
  expect(await sql`select 1 from agent_bridge.planning_reads`).toHaveLength(1);
}

async function assertOldRequestsRefused(old: Previous) {
  const credentials = [...old.credentials.values()];
  const routes = {
    GET: ['access', 'discover', 'source-info', 'context', 'coaching-history', 'race-matches'],
    POST: [
      ...Object.keys(agentOperations),
      'file-download',
      'propose',
      'propose-check',
      'history-discover',
      'history-records',
      'history-summary',
      'history-context',
    ],
  };
  // Each protected operation must reject every prior credential before interpreting input.
  for (const [method, operations] of Object.entries(routes))
    for (const operation of operations)
      await Promise.all(
        credentials.map(async ({ token }) => {
          const route = method === 'POST' ? POST : GET;
          const request = new Request('http://localhost/api/agent/' + operation, {
            method,
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            ...(method === 'POST' && { body: '{}' }),
          });
          const response = await route(request, { params: Promise.resolve({ operation }) });
          expect(response.status, operation).toBe(401);
          expect(await response.json(), operation).toEqual({
            error: { code: 'invalid_grant', message: expect.any(String) },
          });
        }),
      );
  for (const { id } of credentials) {
    await expect(renewConnection({ id, review: '0'.repeat(64) })).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    await expect(
      changeWorkoutDates({
        id,
        previous: { from: null, to: null },
        dates: { from: '2026-01-01', to: '2026-12-31' },
      }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  }
}

async function assertHistory(old: Previous) {
  const lists = await readSnapshot((tx) => readAgentWorkspaceLists(tx));
  expect(lists.grants).toHaveLength(old.credentials.size);
  for (const [label, { id }] of old.credentials)
    expect(lists.grants).toContainEqual({
      id,
      label,
      expiresAt: expect.any(String),
      revoked: true,
    });
  expect(lists.proposalInbox).toMatchObject({ expired: 2, nextExpiry: null });
  expect(lists.proposals).toMatchObject([{ id: old.applied, status: 'applied' }]);
  const { items } = await inboxPage({ section: 'expired' });
  for (const id of [old.draft, old.race])
    expect(items).toContainEqual(
      expect.objectContaining({ id, connectionEnded: true, status: 'expired' }),
    );
  expect(await coachingHistory()).toMatchObject([{ proposalId: old.applied, undone: false }]);
  await undoChange({ id: old.changeId, idempotencyKey: randomUUID() });
  expect(await coachingHistory()).toMatchObject([{ proposalId: old.applied, undone: true }]);
  expect(await connection()`select 1 from training.records where not deleted`).toHaveLength(0);
}

async function assertFreshApprovalSurvives() {
  const fresh = await pairAgent({ label: 'loggingOnly' });
  const before = await accessForToken(fresh.token);
  expect(before.grant).toMatchObject({
    id: fresh.grant.id,
    planning: { allowWorkoutLogs: true, allowStrengthLogs: true },
  });
  await closeDatabase();
  await migrate();
  expect(await accessForToken(fresh.token)).toEqual(before);
  // A later coordinated release updates the deployment signature and rechecks the journal.
  build.release = digest(randomUUID());
  await migrate();
  await checkSchema();
  expect(
    await connection()`select value from host.settings where key='schemaSignature'`,
  ).toMatchObject([{ value: build.release }]);
  expect(await accessForToken(fresh.token)).toEqual(before);
  expect(await active()).toMatchObject([{ id: fresh.grant.id }]);
  expect((await pollConnection(fresh.token)).status).toBe('approved');
}

it('keeps new pairings on a clean install through restart and a later release', async () => {
  await withDatabase(async () => {
    await migrate();
    expect(await journal()).toContainEqual({ name: expect.stringMatching(/\/011-/) });
    await assertFreshApprovalSurvives();
  });
});

it.each([9, 10] as const)(
  'retires all credentials from Agent Bridge schema %s and keeps training evidence',
  async (version) =>
    withDatabase(async () => {
      build.through = version;
      await migrate();
      const previous = await journal();
      expect(previous).toHaveLength(version);
      const old = await seedPreviousConnections(version);
      const file = randomUUID();
      await connection()`insert into training.files(id,name,media_type,size,digest,original)
      values(${file},'Plan.pdf','application/pdf',4,${digest('keep')},${Buffer.from('keep')})`;
      const original = await retainedEvidence(version);
      const live = await active();
      expect(live).toHaveLength(old.credentials.size - 2);
      const choice = {
        kind: 'pair',
        id: old.pending,
        reviewedAt: (await inspectConnection({ id: old.pending })).reviewedAt,
        role: 'Full coaching',
        terms: 1,
        weekStartsOn: 1,
        expiresInHours: 24,
        label: 'In progress',
      };
      const { review } = await previewRole(choice);
      const approved = old.credentials.get('planWithLogs')!.token;
      build.through = Infinity;
      if (version === 10) {
        await disabledUpgrade(approved);
        expect(await journal()).toEqual(previous);
        expect(await active()).toEqual(live);
      }
      await interruptedUpgrade();
      expect(await journal()).toEqual(previous);
      expect(await active()).toEqual(live);
      expect((await inspectConnection({ id: old.pending })).status).toBe('pending');
      expect(await retainedEvidence(version)).toBe(original);

      // Drain the old process and its prepared statements before dropping a column.
      await closeDatabase();
      await migrate();
      const sql = connection();
      await checkSchema();
      expect(await retainedEvidence(version)).toBe(original);
      expect(await sql`select original from training.files where id=${file}`).toEqual([
        { original: Buffer.from('keep') },
      ]);
      expect(await sql`select label from host.grants where not revoked`).toHaveLength(0);
      expect(
        await sql`select id from agent_bridge.connections where status in ('pending','approved')`,
      ).toHaveLength(0);
      expect(
        await sql`select 1 from information_schema.columns where table_schema='agent_bridge' and table_name='connections' and column_name='requested_log'`,
      ).toHaveLength(0);
      for (const table of [
        'planning_reads',
        'workout_reviews',
        'proposal_files',
        'proposal_access',
      ])
        expect(await sql`select 1 from agent_bridge.${sql(table)}`).toHaveLength(0);
      for (const token of [approved, old.pendingToken])
        expect(await pollConnection(token)).toMatchObject({ status: 'cancelled', grant: null });
      expect((await inspectConnection({ id: old.pending })).status).toBe('cancelled');
      await expect(previewRole(choice)).rejects.toMatchObject({ code: 'connection_unavailable' });
      await expect(approveConnection({ choice, review, code: old.code })).rejects.toMatchObject({
        code: 'connection_unavailable',
      });
      await assertOldRequestsRefused(old);
      await assertHistory(old);
      await assertFreshApprovalSurvives();
      await expect(accessForToken(approved)).rejects.toMatchObject({
        code: 'invalid_grant',
        status: 401,
      });
    }),
);
