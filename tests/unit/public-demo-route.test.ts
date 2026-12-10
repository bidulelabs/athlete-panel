import { afterEach, expect, it, vi } from 'vitest';
import { restrictedDemoOperations } from '../../instance/public-demo';
import { operationContract } from '../../packages/contracts/src';

const handle = vi.fn();
const setPluginActivation = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('../../packages/host/src/auth', () => ({
  SESSION_COOKIE: 'session',
  requireOrigin: vi.fn(),
  requireSession: vi.fn(),
}));
vi.mock('../../packages/host/src/plugins', () => ({
  isDeployedPluginEnabled: () => true,
  setPluginActivation,
}));
vi.mock('../../instance/registry.server', () => ({
  servers: {
    garmin: { operations: { configure: handle, 'set-key-expiry': handle, disconnect: handle } },
    'apple-health': { operations: { 'issue-token': handle } },
    'agent-bridge': { operations: { grant: handle, 'approve-connection': handle } },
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
  ['garmin', 'configure'],
  ['garmin', 'set-key-expiry'],
  ['garmin', 'disconnect'],
  ['apple-health', 'issue-token'],
  ['agent-bridge', 'grant'],
  ['agent-bridge', 'approve-connection'],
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
