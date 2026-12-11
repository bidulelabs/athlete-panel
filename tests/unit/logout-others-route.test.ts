import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const logoutOtherDevices = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('../../packages/host/src/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../packages/host/src/auth')>()),
  logoutOtherDevices,
}));
const { POST } = await import('../../apps/web/app/api/auth/logout-others/route');
const post = (origin: string) =>
  POST(
    new Request('https://training.example/api/auth/logout-others', {
      method: 'POST',
      headers: { Origin: origin },
    }),
  );

beforeEach(() => vi.stubEnv('APP_ORIGIN', 'https://training.example'));
afterEach(() => {
  vi.unstubAllEnvs();
  logoutOtherDevices.mockReset();
});

it('signs out other devices for the configured origin', async () => {
  const response = await post('https://training.example');
  expect(response.status).toBe(200);
  expect(logoutOtherDevices).toHaveBeenCalledWith('synthetic');
});

it('refuses another origin before touching any session', async () => {
  const response = await post('https://attacker.invalid');
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'invalid_origin' } });
  expect(logoutOtherDevices).not.toHaveBeenCalled();
});

it('refuses the shared public demo login before touching any session', async () => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  const response = await post('https://training.example');
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'public_demo_restricted' } });
  expect(logoutOtherDevices).not.toHaveBeenCalled();
});
