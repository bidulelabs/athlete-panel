import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emptyWorkspace,
  operationContract,
  type Note,
  type Workout,
} from '@athlete-panel/contracts';
import {
  demoReadOnlyOperations,
  isDemoMutatingOperation,
  PUBLIC_DEMO_MUTATION_BUDGET,
  requireDemoOperationAllowed,
  restrictedDemoOperations,
} from '../../instance/public-demo';
import { RateLimitError } from '../../packages/host/src/errors';
import { PUBLIC_DEMO_PASSWORD } from '../../packages/host/src/public-demo';

type QueryRecord = { sql: string; values: unknown[] };

const queryLog: QueryRecord[] = [];
let ownerHash: string | null = null;
const consumeRequestBudgetMock = vi.fn();
const checkSchemaMock = vi.fn(async () => {});
const isDeployedPluginEnabledMock = vi.fn(() => true);
const receiveAppleUploadMock = vi.fn(async () => {});
const pluginHandlerMock = vi.fn();
const setPluginActivationMock = vi.fn();

function makeSqlExecutor() {
  const exec = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?');
    queryLog.push({ sql, values });
    if (sql.includes('from host.owner')) {
      return Promise.resolve(ownerHash ? [{ password_hash: ownerHash }] : []);
    }
    if (sql.includes('from host.sessions where token_hash=')) {
      return Promise.resolve([
        { persistent: false, offlineUntil: new Date(Date.now() + 12 * 3600 * 1000) },
      ]);
    }
    if (sql.includes('from host.idempotency where key=')) {
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  };
  return Object.assign(exec, {
    json: (value: unknown) => value,
    begin: async <T>(fn: (tx: typeof exec & { json: (v: unknown) => unknown }) => Promise<T>) =>
      fn(Object.assign(exec, { json: (value: unknown) => value })),
  });
}

const fakeSql = makeSqlExecutor();

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'synthetic-session' }) }),
}));
vi.mock('../../packages/host/src/db', () => ({
  connection: () => fakeSql,
  transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeSql),
}));
vi.mock('../../packages/host/src/schema', () => ({
  checkSchema: checkSchemaMock,
}));
vi.mock('../../packages/host/src/request-budget', () => ({
  consumeRequestBudget: consumeRequestBudgetMock,
}));
vi.mock('../../packages/host/src/plugins', () => ({
  isDeployedPluginEnabled: isDeployedPluginEnabledMock,
  setPluginActivation: setPluginActivationMock,
}));
vi.mock('../../plugins/apple-health/public/server', () => ({
  receiveAppleUpload: receiveAppleUploadMock,
}));
vi.mock('../../packages/host/src/crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../packages/host/src/crypto')>();
  return {
    ...actual,
    verifyPasswordAsync: vi.fn(actual.verifyPasswordAsync),
  };
});
vi.mock('../../instance/registry.server', () => ({
  servers: {
    training: {
      operations: {
        mutate: pluginHandlerMock,
        'history-details': pluginHandlerMock,
        'link-candidates': pluginHandlerMock,
      },
    },
    charts: { operations: { summary: pluginHandlerMock } },
    garmin: { operations: { coverage: pluginHandlerMock, sync: pluginHandlerMock } },
    'agent-bridge': {
      operations: {
        details: pluginHandlerMock,
        review: pluginHandlerMock,
        'pending-proposals': pluginHandlerMock,
        'past-proposals': pluginHandlerMock,
        'inactive-grants': pluginHandlerMock,
        connection: pluginHandlerMock,
        apply: pluginHandlerMock,
      },
    },
  },
}));

const { passwordHash, verifyPasswordAsync } = await import('../../packages/host/src/crypto');
const {
  login,
  matchesPublicDemoPassword,
  PRIVATE_SESSION_COOKIE_TTL_SECONDS,
  PUBLIC_DEMO_LOGIN_BUDGET,
  PUBLIC_DEMO_MAX_SESSIONS,
  PUBLIC_DEMO_SESSION_TTL_SECONDS,
  resetDemoAuthCache,
  sessionCookie,
} = await import('../../packages/host/src/auth');
const { idempotent, PUBLIC_DEMO_MAX_IDEMPOTENCY_ROWS } =
  await import('../../packages/host/src/idempotency');
const { audit, PUBLIC_DEMO_MAX_AUDIT_ROWS } = await import('../../packages/host/src/audit');
const {
  assertPublicDemoWorkspaceWithinLimits,
  measureDemoWorkspaceUsage,
  PUBLIC_DEMO_MAX_ENTITIES,
  PUBLIC_DEMO_MAX_WORKSPACE_BYTES,
} = await import('../../plugins/training/service');
const appleHealthRoute = await import('../../apps/web/app/api/apple-health/workouts/route');
const pluginRoute = await import('../../apps/web/app/api/plugins/[id]/[operation]/route');

afterEach(() => {
  vi.unstubAllEnvs();
  resetDemoAuthCache();
  ownerHash = null;
  queryLog.length = 0;
  consumeRequestBudgetMock.mockReset();
  checkSchemaMock.mockClear();
  isDeployedPluginEnabledMock.mockClear();
  receiveAppleUploadMock.mockReset();
  pluginHandlerMock.mockReset();
  setPluginActivationMock.mockReset();
  vi.mocked(verifyPasswordAsync).mockClear();
});

describe('public demo restricted & read-only operations', () => {
  const expectedRestricted = [
    'host/plugins',
    'athlete/onboarding',
    'athlete/choose-activity-source',
    'garmin/configure',
    'garmin/set-key-expiry',
    'garmin/sync',
    'garmin/pause',
    'garmin/disconnect',
    'apple-health/issue-token',
    'apple-health/disconnect',
    'apple-health/set-source',
    'agent-bridge/grant',
    'agent-bridge/revoke',
    'agent-bridge/reject',
    'agent-bridge/apply',
    'agent-bridge/approve-connection',
    'agent-bridge/deny-connection',
  ];

  it('covers every required restricted operation and maps each to a contract', () => {
    for (const key of expectedRestricted) {
      expect(restrictedDemoOperations.has(key), key).toBe(true);
      const [plugin, operation] = key.split('/');
      expect(operationContract(plugin!, operation!), key).toBeDefined();
    }
  });

  it('keeps read-only agent-bridge proposal inspection operations allowed', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    for (const operation of [
      'details',
      'review',
      'pending-proposals',
      'past-proposals',
      'inactive-grants',
      'connection',
    ]) {
      expect(restrictedDemoOperations.has(`agent-bridge/${operation}`)).toBe(false);
      expect(() => requireDemoOperationAllowed('agent-bridge', operation)).not.toThrow();
    }
  });

  it('classifies read-only display operations vs mutating operations accurately', () => {
    for (const key of demoReadOnlyOperations) {
      const [plugin, operation] = key.split('/');
      expect(
        isDemoMutatingOperation(plugin!, operation!, operationContract(plugin!, operation!)),
      ).toBe(false);
    }
    for (const [plugin, operation] of [
      ['training', 'link-candidates'],
      ['apple-health', 'status'],
      ['apple-health', 'heart-rate-zones'],
      ['activity-records', 'download-gpx'],
      ['agent-bridge', 'details'],
      ['agent-bridge', 'pending-proposals'],
      ['agent-bridge', 'past-proposals'],
      ['agent-bridge', 'inactive-grants'],
      ['race-analysis', 'analysis'],
    ] as const) {
      expect(isDemoMutatingOperation(plugin, operation, operationContract(plugin, operation))).toBe(
        false,
      );
    }
    for (const [plugin, operation] of [
      ['training', 'mutate'],
      ['training', 'undo'],
      ['activity-records', 'set-sport'],
      ['agent-bridge', 'undo'],
      ['race-analysis', 'settings'],
      ['race-analysis', 'review-start'],
      ['custom', 'write'],
    ] as const) {
      expect(isDemoMutatingOperation(plugin, operation, operationContract(plugin, operation))).toBe(
        true,
      );
    }
  });
});

describe('Apple Health ingress guard in public demo', () => {
  it('returns 403 public_demo_restricted without reading body or touching DB', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const bodyRead = vi.fn();
    const request = new Request('https://demo.example/api/apple-health/workouts', {
      method: 'POST',
      body: new ReadableStream(
        {
          pull() {
            bodyRead();
          },
        },
        { highWaterMark: 0 },
      ),
      duplex: 'half',
    } as RequestInit);
    const response = await appleHealthRoute.POST(request);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'public_demo_restricted' },
    });
    expect(request.bodyUsed).toBe(false);
    expect(bodyRead).not.toHaveBeenCalled();
    expect(checkSchemaMock).not.toHaveBeenCalled();
    expect(isDeployedPluginEnabledMock).not.toHaveBeenCalled();
    expect(receiveAppleUploadMock).not.toHaveBeenCalled();
    expect(queryLog).toHaveLength(0);
  });

  it('continues normally when public demo mode is disabled', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
    const response = await appleHealthRoute.POST(
      new Request('https://private.example/api/apple-health/workouts', {
        method: 'POST',
        body: '{}',
      }),
    );
    expect(response.status).toBe(204);
    expect(checkSchemaMock).toHaveBeenCalledOnce();
    expect(receiveAppleUploadMock).toHaveBeenCalledOnce();
  });
});

describe('plugin operation route demo mutation rate limiting', () => {
  function postPlugin(id: string, operation: string, body: unknown = {}) {
    return pluginRoute.POST(
      new Request(`https://demo.example/api/plugins/${id}/${operation}`, {
        method: 'POST',
        headers: { Origin: 'https://demo.example' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id, operation }) },
    );
  }

  it('enforces PUBLIC_DEMO_MUTATION_BUDGET on mutating operations and returns 429 on limit', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('APP_ORIGIN', 'https://demo.example');
    vi.stubEnv('TRUST_PROXY_CLIENT_IP', 'false');
    consumeRequestBudgetMock.mockRejectedValueOnce(new RateLimitError(45));

    const response = await postPlugin('training', 'mutate', {
      idempotencyKey: randomUUID(),
      commands: [],
    });
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('45');
    expect(await response.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(consumeRequestBudgetMock).toHaveBeenCalledWith(PUBLIC_DEMO_MUTATION_BUDGET, 'local');
    expect(pluginHandlerMock).not.toHaveBeenCalled();
  });

  it('does not spend mutation budget on read-only operations in public demo', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('APP_ORIGIN', 'https://demo.example');
    vi.stubEnv('TRUST_PROXY_CLIENT_IP', 'false');
    pluginHandlerMock.mockResolvedValue({
      id: randomUUID(),
      summary: 'Test',
      createdAt: '2026-04-01T00:00:00Z',
      undoneAt: null,
      changes: [],
    });

    const response = await postPlugin('training', 'history-details', { id: randomUUID() });
    expect(response.status).toBe(200);
    expect(consumeRequestBudgetMock).not.toHaveBeenCalled();
  });

  it('rejects restricted operations before spending mutation budget', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('APP_ORIGIN', 'https://demo.example');
    const response = await postPlugin('agent-bridge', 'apply', {});
    expect(response.status).toBe(403);
    expect(consumeRequestBudgetMock).not.toHaveBeenCalled();
    expect(pluginHandlerMock).not.toHaveBeenCalled();
  });

  it('does not enforce demo mutation budget on private instances', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
    vi.stubEnv('APP_ORIGIN', 'https://demo.example');
    pluginHandlerMock.mockResolvedValue({ id: randomUUID(), changes: [] });

    const response = await postPlugin('training', 'mutate', {
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'note.create',
          values: {
            title: 'Easy note',
            body: '',
            schedule: { kind: 'independent', date: '2026-04-01' },
          },
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(consumeRequestBudgetMock).not.toHaveBeenCalled();
  });
});

describe('demo auth hardening', () => {
  it('sets shorter 12h cookie TTL for public demo and preserves 400d for private instances', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    expect(sessionCookie('tok').maxAge).toBe(PUBLIC_DEMO_SESSION_TTL_SECONDS);
    expect(PUBLIC_DEMO_SESSION_TTL_SECONDS).toBe(12 * 3600);

    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
    expect(sessionCookie('tok').maxAge).toBe(PRIVATE_SESSION_COOKIE_TTL_SECONDS);
    expect(PRIVATE_SESSION_COOKIE_TTL_SECONDS).toBe(400 * 86400);

    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', undefined);
    expect(sessionCookie('tok').maxAge).toBe(PRIVATE_SESSION_COOKIE_TTL_SECONDS);
  });

  it('matches PUBLIC_DEMO_PASSWORD in constant time without length errors', () => {
    expect(matchesPublicDemoPassword(PUBLIC_DEMO_PASSWORD)).toBe(true);
    expect(matchesPublicDemoPassword(PUBLIC_DEMO_PASSWORD.slice(0, -1))).toBe(false);
    expect(matchesPublicDemoPassword(PUBLIC_DEMO_PASSWORD + '!')).toBe(false);
    expect(matchesPublicDemoPassword('x'.repeat(PUBLIC_DEMO_PASSWORD.length))).toBe(false);
    expect(matchesPublicDemoPassword('é'.repeat(15))).toBe(false);
  });

  it('rejects wrong passwords without invoking scrypt while consuming login budget', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    ownerHash = passwordHash(PUBLIC_DEMO_PASSWORD);
    await expect(login('wrong-password-1234', '198.51.100.1')).rejects.toMatchObject({
      code: 'invalid_credentials',
      status: 401,
    });
    expect(consumeRequestBudgetMock).toHaveBeenCalledWith(PUBLIC_DEMO_LOGIN_BUDGET, '198.51.100.1');
    expect(verifyPasswordAsync).not.toHaveBeenCalled();
  });

  it('rejects an in-flight sign-in when recovery replaces the verified hash', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    ownerHash = passwordHash(PUBLIC_DEMO_PASSWORD);
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    let finish!: (value: boolean) => void;
    const verified = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    vi.mocked(verifyPasswordAsync).mockImplementationOnce(async () => {
      notifyStarted();
      return verified;
    });
    const signIn = login(PUBLIC_DEMO_PASSWORD);
    await started;
    ownerHash = passwordHash(randomUUID());
    finish(true);
    await expect(signIn).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(queryLog.some(({ sql }) => sql.includes('insert into host.sessions'))).toBe(false);
  });

  it('keeps login closed during nightly reset temporary randomUUID hash and caches demo hash once ready', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');

    // Phase 1: owner missing during reset
    ownerHash = null;
    await expect(login(PUBLIC_DEMO_PASSWORD, '198.51.100.2')).rejects.toMatchObject({
      code: 'invalid_credentials',
      status: 401,
    });
    expect(verifyPasswordAsync).not.toHaveBeenCalled();

    // Phase 2: temporary randomUUID() hash while seed-demo.ts is committing fixtures
    ownerHash = passwordHash(randomUUID());
    await expect(login(PUBLIC_DEMO_PASSWORD, '198.51.100.2')).rejects.toMatchObject({
      code: 'invalid_credentials',
      status: 401,
    });
    expect(verifyPasswordAsync).toHaveBeenCalledTimes(1);

    // Repeated attempt against the same temp hash hits the rejected cache without extra scrypt
    await expect(login(PUBLIC_DEMO_PASSWORD, '198.51.100.2')).rejects.toMatchObject({
      code: 'invalid_credentials',
      status: 401,
    });
    expect(verifyPasswordAsync).toHaveBeenCalledTimes(1);

    // Phase 3: seed-demo.ts commits PUBLIC_DEMO_PASSWORD hash — concurrent cold-start burst
    // deduplicates into one scrypt check instead of hitting passwordChecks < 2.
    ownerHash = passwordHash(PUBLIC_DEMO_PASSWORD);
    const coldBurst = await Promise.all(
      Array.from({ length: 4 }, (_, i) => login(PUBLIC_DEMO_PASSWORD, `198.51.100.${i + 2}`)),
    );
    expect(new Set(coldBurst).size).toBe(4);
    expect(coldBurst[0]!.length).toBeGreaterThan(20);
    expect(verifyPasswordAsync).toHaveBeenCalledTimes(2);

    // Subsequent concurrent Enter Demo logins hit cache with zero scrypt, zero passwordChecks<2 throttling,
    // a shared recovery lock, 12-hour TTL, session cap pruning, and no budget deletion.
    queryLog.length = 0;
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, i) => login(PUBLIC_DEMO_PASSWORD, `198.51.100.${i + 10}`)),
    );
    expect(new Set(burst).size).toBe(5);
    expect(verifyPasswordAsync).toHaveBeenCalledTimes(2);

    const sqlStatements = queryLog.map((entry) => entry.sql);
    expect(sqlStatements.some((s) => s.includes('pg_advisory_xact_lock_shared(736147001)'))).toBe(
      true,
    );
    expect(sqlStatements.some((s) => s.includes("interval '12 hours'"))).toBe(true);
    expect(
      queryLog.some(
        (entry) =>
          entry.sql.includes('delete from host.sessions where token_hash in') &&
          entry.values.includes(PUBLIC_DEMO_MAX_SESSIONS - 1),
      ),
    ).toBe(true);
    expect(sqlStatements.some((s) => s.includes('delete from host.request_budgets'))).toBe(false);
    expect(sqlStatements.some((s) => s.includes('host.login_attempts'))).toBe(false);
  });
});

describe('demo idempotency and audit table pruning', () => {
  it('prunes host.idempotency and host.changes only in public demo mode', async () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const key = randomUUID();
    await idempotent(fakeSql as never, key, { op: 'demo' }, async () => ({ ok: true }));
    await audit(fakeSql as never, [], 'demo change');

    expect(
      queryLog.some(
        (entry) =>
          entry.sql.includes('delete from host.idempotency where key in') &&
          entry.values.includes(PUBLIC_DEMO_MAX_IDEMPOTENCY_ROWS - 1),
      ),
    ).toBe(true);
    expect(
      queryLog.some(
        (entry) =>
          entry.sql.includes('delete from host.changes where id in') &&
          entry.values.includes(PUBLIC_DEMO_MAX_AUDIT_ROWS - 1),
      ),
    ).toBe(true);

    queryLog.length = 0;
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
    await idempotent(fakeSql as never, randomUUID(), { op: 'private' }, async () => ({ ok: true }));
    await audit(fakeSql as never, [], 'private change');

    expect(queryLog.some((entry) => entry.sql.includes('delete from host.idempotency'))).toBe(
      false,
    );
    expect(queryLog.some((entry) => entry.sql.includes('delete from host.changes'))).toBe(false);
  });
});

describe('public demo workspace record-count and byte-size caps', () => {
  function sampleNote(index: number, body = ''): Note {
    return {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      revision: 1,
      title: `Note ${index}`,
      body,
      schedule: { kind: 'independent', date: '2026-04-01' },
    };
  }

  function sampleWorkout(index: number, notes = ''): Workout {
    return {
      id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      revision: 1,
      title: `Workout ${index}`,
      sport: 'running',
      schedule: { kind: 'independent', date: '2026-04-01' },
      durationSeconds: 3600,
      distanceMeters: null,
      order: index,
      notes,
      steps: [],
      completion: null,
    };
  }

  it('allows workspaces at or below 250 entities and 1.5 MB serialized UTF-8 bytes', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const state = emptyWorkspace();
    for (let i = 1; i <= PUBLIC_DEMO_MAX_ENTITIES; i++) {
      state.notes.push(sampleNote(i));
    }
    const usage = measureDemoWorkspaceUsage(state);
    expect(usage.entityCount).toBe(PUBLIC_DEMO_MAX_ENTITIES);
    expect(usage.serializedBytes).toBeLessThan(PUBLIC_DEMO_MAX_WORKSPACE_BYTES);
    expect(() => assertPublicDemoWorkspaceWithinLimits(state)).not.toThrow();
  });

  it('rejects workspaces exceeding 250 non-deleted entities in public demo mode', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const state = emptyWorkspace();
    for (let i = 1; i <= 200; i++) state.notes.push(sampleNote(i));
    for (let i = 1; i <= 51; i++) state.workouts.push(sampleWorkout(i));
    expect(measureDemoWorkspaceUsage(state).entityCount).toBe(251);
    expect(() => assertPublicDemoWorkspaceWithinLimits(state)).toThrow(
      expect.objectContaining({
        code: 'public_demo_limit',
        status: 429,
      }),
    );
  });

  it('rejects workspaces exceeding 1.5 MB serialized UTF-8 bytes even with few entities', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    const state = emptyWorkspace();
    // 4-byte emoji forces UTF-8 byte count well past 1_500_000 while keeping entity count small.
    const bigBody = '🏔'.repeat(20_000); // ~80 KB UTF-8 per note
    for (let i = 1; i <= 20; i++) state.notes.push(sampleNote(i, bigBody));
    const usage = measureDemoWorkspaceUsage(state);
    expect(usage.entityCount).toBe(20);
    expect(usage.serializedBytes).toBeGreaterThan(PUBLIC_DEMO_MAX_WORKSPACE_BYTES);
    expect(() => assertPublicDemoWorkspaceWithinLimits(state)).toThrow(
      expect.objectContaining({
        code: 'public_demo_limit',
        status: 429,
      }),
    );
  });

  it('does not enforce demo caps when ATHLETE_PANEL_PUBLIC_DEMO is not true', () => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
    const state = emptyWorkspace();
    for (let i = 1; i <= PUBLIC_DEMO_MAX_ENTITIES + 50; i++) state.notes.push(sampleNote(i));
    expect(() => assertPublicDemoWorkspaceWithinLimits(state)).not.toThrow();
  });
});
