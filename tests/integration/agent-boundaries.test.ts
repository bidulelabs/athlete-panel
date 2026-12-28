import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { consumeRequestBudget } from '../../packages/host/src/request-budget';
import { failure } from '../../packages/host/src/http';
import { startConnection, cancelConnection } from '../../plugins/agent-bridge/connections';
import {
  contextForToken,
  submitProposal,
  createGrant,
  revokeGrant,
} from '../../plugins/agent-bridge/service';

const supplied = isolatedDatabaseUrl();
const policy = {
  namespace: 'agent-enrollment',
  clientLimit: 5,
  totalLimit: 30,
  windowSeconds: 600,
};
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = supplied;
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate host.request_budgets, agent_bridge.connections, agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals, agent_bridge.planning_reads,host.grants`;
  await connection()`delete from host.settings where key='maintenance'`;
});
afterAll(closeDatabase);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('reveals only the current web version and available commit to an active grant', async () => {
  const { token, grant } = await createGrant({
    label: 'Synthetic',
    version: 2,
    history: null,
    planning: { from: '2026-12-12', to: null },
  });
  const info = (credential?: string) =>
    GET(
      new Request('http://localhost/api/agent/source-info', {
        headers: credential ? { Authorization: 'Bearer ' + credential } : {},
      }),
      { params: Promise.resolve({ operation: 'source-info' }) },
    );
  expect((await info()).status).toBe(401);
  expect((await info((await startConnection({ label: 'Pending' })).token)).status).toBe(401);

  const version = '1.2.3-beta.1';
  for (const kind of ['commit', 'source', 'source-at-startup']) {
    const revision = 'a'.repeat(kind === 'commit' ? 40 : 64);
    const build = { version, kind, revision };
    vi.stubGlobal('ATHLETE_PANEL_WEB_BUILD', JSON.stringify(build));
    const response = await info(token);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual(kind === 'commit' ? build : { version, kind });
  }
  expect(await connection()`select 1 from agent_bridge.planning_reads`).toHaveLength(0);
  expect(await connection()`select 1 from host.proposals`).toHaveLength(0);
  await revokeGrant({ id: grant.id });
  expect((await info(token)).status).toBe(401);
});

it('refuses agent uploads before reading bytes without opt-in and forbids file grants in a public demo', async () => {
  const access = {
    label: 'Planning',
    version: 2,
    history: null,
    planning: { from: '2026-12-12', to: null },
  };
  const { token } = await createGrant(access);
  for (const operation of ['propose-check', 'propose']) {
    const request = new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'multipart/form-data; boundary=example',
      },
      body: 'unread',
    });
    const result = await POST(request, { params: Promise.resolve({ operation }) });
    expect(result.status).toBe(403);
    expect(request.bodyUsed).toBe(false);
  }
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  await expect(
    createGrant({
      ...access,
      planning: { ...access.planning, workoutFiles: { library: true, manage: true, shared: [] } },
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    createGrant({ ...access, planning: { ...access.planning, workoutFiles: { shared: [] } } }),
  ).rejects.toMatchObject({ code: 'forbidden' });
});

it.each(['true', undefined, 'false', 'TRUE'])(
  'accepts CLI enrollment without granting access with public demo flag %s',
  async (flag) => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
    const start = (headers?: Record<string, string>) =>
      POST(
        new Request('http://localhost/api/agent/connect', {
          method: 'POST',
          headers,
          body: JSON.stringify({ label: 'Synthetic terminal' }),
        }),
        { params: Promise.resolve({ operation: 'connect' }) },
      );
    const refused = await start({ origin: 'https://example.org' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: 'invalid_origin' } });
    const response = await start();
    expect(response.status).toBe(200);
    const { token, id } = await response.json();
    await expect(contextForToken(token)).rejects.toMatchObject({ code: 'invalid_grant' });
    if (flag === 'true') {
      const proposal = new Request('http://localhost/api/agent/propose', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: '{}',
      });
      expect(
        (await POST(proposal, { params: Promise.resolve({ operation: 'propose' }) })).status,
      ).toBe(401);
      expect(proposal.bodyUsed).toBe(false);
    }
    expect(await connection()`select id,status from agent_bridge.connections`).toEqual([
      { id, status: 'pending' },
    ]);
    expect(await connection()`select id from host.grants`).toHaveLength(0);
    expect(
      await connection()`select count from host.request_budgets where key='global'`,
    ).toMatchObject([{ count: 1 }]);
  },
);

it('serializes per-client admissions without spending the global allowance on rejected requests', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () => consumeRequestBudget(policy, 'synthetic-client')),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
  const [global] = await connection()`select count from host.request_budgets where key='global'`;
  expect(global.count).toBe(5);
  await consumeRequestBudget(policy, 'other-client');
  const rows = await connection()`select * from host.request_budgets`;
  expect(JSON.stringify(rows)).not.toContain('synthetic-client');
  expect(rows).toHaveLength(3);
});

it('caps overall admissions and does not grow the ledger for rejected new identities', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 50 }, (_, i) => consumeRequestBudget(policy, `client-${i}`)),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(30);
  expect(await connection()`select key from host.request_budgets`).toHaveLength(31);
  await closeDatabase();
  let rejected: unknown;
  try {
    await consumeRequestBudget(policy, 'after-restart');
  } catch (error) {
    rejected = error;
  }
  const response = failure(rejected);
  expect(response.status).toBe(429);
  const seconds = Number(response.headers.get('Retry-After'));
  expect(seconds).toBeGreaterThan(0);
  expect(seconds).toBeLessThanOrEqual(600);
  expect(await response.json()).toMatchObject({
    error: { code: 'rate_limited', details: { retryAfterSeconds: seconds } },
  });
  await connection()`update host.request_budgets set reset_at=now()-interval '1 second'`;
  await consumeRequestBudget(policy, 'after-expiry');
  expect(await connection()`select key from host.request_budgets`).toHaveLength(2);
});

it('keeps admissions when validation or maintenance rejects enrollment', async () => {
  await expect(startConnection({ label: '' }, 'client')).rejects.toThrow();
  await connection()`insert into host.settings(key,value) values('maintenance','true')`;
  await expect(startConnection({ label: 'Synthetic' }, 'client')).rejects.toMatchObject({
    code: 'maintenance',
  });
  expect(await connection()`select id from agent_bridge.connections`).toHaveLength(0);
  const [global] = await connection()`select count from host.request_budgets where key='global'`;
  expect(global.count).toBe(2);
});

it('rejects invalid credentials and ignores unknown cancellation without waiting for the domain lock', async () => {
  await connection().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147001)`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = Promise.all([
        expect(contextForToken('A'.repeat(43))).rejects.toMatchObject({ code: 'invalid_grant' }),
        expect(submitProposal('A'.repeat(43), {})).rejects.toMatchObject({ code: 'invalid_grant' }),
        expect(cancelConnection('A'.repeat(43))).resolves.toEqual({ ok: true }),
      ]);
      await Promise.race([
        work,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Invalid credentials waited for the domain lock')),
            2000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  });
});

it('rechecks revoked credentials after preflight while waiting for the transaction lock', async () => {
  for (const operation of ['context', 'propose']) {
    const { grant, token } = await createGrant({
      label: 'Synthetic',
      from: '2026-10-01',
      to: '2026-10-31',
      includeNotes: false,
      expiresInHours: 1,
    });
    let pending: Promise<unknown>;
    await connection().begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(736147001)`;
      const request =
        operation === 'context'
          ? contextForToken(token)
          : submitProposal(token, {
              commands: [{ action: 'plan.create', values: { title: 'Synthetic' } }],
              summary: 'Synthetic',
              contextDigest: 'a'.repeat(64),
              idempotencyKey: randomUUID(),
            });
      pending = request.then(
        () => ({ unexpected: true }),
        (error: unknown) => error,
      );
      const deadline = Date.now() + 3000;
      while (true) {
        const [waiting] =
          await tx`select count(*)::int as count from pg_locks where locktype='advisory' and objid=736147001 and database=(select oid from pg_database where datname=current_database()) and granted=false`;
        if (waiting.count > 0) break;
        if (Date.now() >= deadline)
          throw new Error('Request never reached transactional authorization');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await tx`update host.grants set revoked=true where id=${grant.id}`;
    });
    expect(await pending!).toMatchObject({ code: 'invalid_grant', status: 401 });
  }
});

it('keeps owner operations out of agent dispatch and bounds JSON reads', async () => {
  const { token } = await createGrant({
    label: 'History only',
    version: 2,
    history: { from: null, to: '2026-01-01', categories: ['activities'], weekStartsOn: 1 },
    planning: null,
  });
  const submit = (operation: string, body: string) =>
    POST(
      new Request('http://localhost/api/agent/' + operation, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body,
      }),
      { params: Promise.resolve({ operation }) },
    );
  for (const name of [
    'grant',
    'apply',
    'approve-connection',
    'renew',
    'renew-connection',
    'constructor',
    'toString',
  ]) {
    expect((await submit(name, '{}')).status, name).toBe(403);
  }
  expect((await submit('activity-samples', ' '.repeat(4097))).status).toBe(413);
  expect((await submit('activity-samples', '{}')).status).toBe(400);
  expect((await submit('activity-comparison-options', '{}')).status).toBe(403);
});
