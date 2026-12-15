import { afterEach, expect, it, vi } from 'vitest';
import { restrictedDemoOperations } from '../../instance/public-demo';
import { operationContract } from '../../packages/contracts/src';

const handle = vi.fn();
const setPluginActivation = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('../../packages/host/src/auth', () => ({
  SESSION_COOKIE: 'session',
  loginClient: vi.fn(() => 'local'),
  requireOrigin: vi.fn(),
  requireSession: vi.fn(),
}));
vi.mock('../../packages/host/src/request-budget', () => ({
  consumeRequestBudget: vi.fn(),
}));
vi.mock('../../packages/host/src/plugins', () => ({
  isDeployedPluginEnabled: () => true,
  setPluginActivation,
}));
vi.mock('../../instance/registry.server', () => ({
  servers: {
    athlete: { operations: { onboarding: handle, 'choose-activity-source': handle } },
    garmin: {
      operations: {
        configure: handle,
        'set-key-expiry': handle,
        sync: handle,
        pause: handle,
        disconnect: handle,
      },
    },
    'apple-health': {
      operations: { 'issue-token': handle, disconnect: handle, 'set-source': handle },
    },
    'agent-bridge': {
      operations: {
        grant: handle,
        revoke: handle,
        reject: handle,
        apply: handle,
        'approve-connection': handle,
        'deny-connection': handle,
      },
    },
  },
}));
const { POST } = await import('../../apps/web/app/api/plugins/[id]/[operation]/route');
function post(id: string, operation: string) {
  return POST(new Request('https://demo.example/api', { method: 'POST', body: '{}' }), {
    params: Promise.resolve({ id, operation }),
  });
}
afterEach(() => {
  vi.unstubAllEnvs();
  handle.mockReset();
  setPluginActivation.mockReset();
});

it('matches every restricted operation to a registered operation contract', () => {
  for (const key of restrictedDemoOperations) {
    const [plugin, operation] = key.split('/');
    expect(operationContract(plugin, operation), key).toBeDefined();
  }
});

it.each([
  ['host', 'plugins'],
  ['athlete', 'onboarding'],
  ['athlete', 'choose-activity-source'],
  ['garmin', 'configure'],
  ['garmin', 'set-key-expiry'],
  ['garmin', 'sync'],
  ['garmin', 'pause'],
  ['garmin', 'disconnect'],
  ['apple-health', 'issue-token'],
  ['apple-health', 'disconnect'],
  ['apple-health', 'set-source'],
  ['agent-bridge', 'grant'],
  ['agent-bridge', 'revoke'],
  ['agent-bridge', 'reject'],
  ['agent-bridge', 'apply'],
  ['agent-bridge', 'decision-visibility'],
  ['agent-bridge', 'approve-connection'],
  ['agent-bridge', 'deny-connection'],
])('returns 403 before invoking %s/%s on the public demo', async (plugin, operation) => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  const response = await post(plugin, operation);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'public_demo_restricted' } });
  expect(handle).not.toHaveBeenCalled();
  expect(setPluginActivation).not.toHaveBeenCalled();
});
it.each([undefined, 'false', 'TRUE'])('preserves dispatch when the flag is %s', async (flag) => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
  handle.mockResolvedValue({ connected: false });
  expect((await post('garmin', 'disconnect')).status).toBe(200);
  expect(handle).toHaveBeenCalledOnce();
  setPluginActivation.mockResolvedValue({ pending: false, message: 'Plugin setting saved.' });
  expect((await post('host', 'plugins')).status).toBe(200);
  expect(setPluginActivation).toHaveBeenCalledOnce();
});
