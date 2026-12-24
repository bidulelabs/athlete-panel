import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const enabled = vi.fn();
const handle = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('../../packages/host/src/auth', () => ({
  requireOrigin: vi.fn(),
  requireSession: vi.fn(),
  SESSION_COOKIE: 'session',
}));
vi.mock('../../packages/host/src/plugins', async () => {
  const { AppError } = await import('../../packages/host/src/errors');
  return {
    withServerPlugin: (id: string, run: () => Promise<unknown>) => {
      if (!enabled(id)) throw new AppError('plugin_disabled', 'This plugin is not enabled.', 404);
      return run();
    },
  };
});
vi.mock('../../instance/registry.server', () => ({
  servers: { 'race-analysis': { operations: {}, uploads: { track: { maxBytes: 32, handle } } } },
}));
const { POST } = await import('../../apps/web/app/api/plugins/[id]/uploads/[operation]/route');
const context = { params: Promise.resolve({ id: 'race-analysis', operation: 'track' }) };
beforeEach(() => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', undefined);
  enabled.mockReturnValue(true);
  handle.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it('rejects a compiled disabled plugin before reading the uploaded body or invoking its handler', async () => {
  enabled.mockReturnValue(false);
  const response = await POST(
    new Request('http://localhost/upload', { method: 'POST', body: 'invalid multipart' }),
    context,
  );
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: 'plugin_disabled' } });
  expect(handle).not.toHaveBeenCalled();
});
it('refuses race tracks in public demo mode before consuming any bytes', async () => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  const form = new FormData();
  form.set('file', new File(['<gpx/>'], 'synthetic.gpx'));
  form.set('metadata', '{"purpose":"course"}');
  const request = new Request('http://localhost/upload', { method: 'POST', body: form });
  const response = await POST(request, context);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'public_demo_restricted' } });
  expect(request.bodyUsed).toBe(false);
  expect(handle).not.toHaveBeenCalled();
});
it.each([undefined, 'false', 'TRUE'])(
  'passes bounded race files to the owner handler with demo flag %s',
  async (flag) => {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
    handle.mockResolvedValue({ revision: 1 });
    const form = new FormData();
    form.set('file', new File(['<gpx/>'], 'synthetic.gpx'));
    form.set('metadata', '{"purpose":"course"}');
    const response = await POST(
      new Request('http://localhost/upload', { method: 'POST', body: form }),
      context,
    );
    expect(response.status).toBe(200);
    expect(handle).toHaveBeenCalledWith(
      { name: 'synthetic.gpx', bytes: new TextEncoder().encode('<gpx/>') },
      { purpose: 'course' },
      { actor: 'owner' },
    );
  },
);
