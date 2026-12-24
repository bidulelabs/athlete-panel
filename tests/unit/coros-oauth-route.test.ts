import { afterEach, expect, it, vi } from 'vitest';

const completeSleepAuthorization = vi.fn(async () => '/coros?sleep=connected');
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('../../packages/host/src/plugins', () => ({
  withServerPlugin: (_id: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('../../packages/host/src/schema', () => ({ checkSchema: async () => undefined }));
vi.mock('../../plugins/coros/public/server', () => ({ completeSleepAuthorization }));
const { GET } = await import('../../apps/web/app/api/coros/oauth/route');

afterEach(() => {
  vi.unstubAllEnvs();
  completeSleepAuthorization.mockClear();
});

it('completes the COROS authorization without the strict session cookie', async () => {
  vi.stubEnv('APP_ORIGIN', 'https://training.example');
  const response = await GET(
    new Request('https://training.example/api/coros/oauth?code=synthetic&state=synthetic'),
  );
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://training.example/coros?sleep=connected');
  expect(completeSleepAuthorization).toHaveBeenCalledOnce();
});
