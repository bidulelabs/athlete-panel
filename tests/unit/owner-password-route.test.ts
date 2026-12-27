import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const set = vi.fn();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set }) }));
const { POST } = await import('../../apps/web/app/api/auth/password/route');
const origin = 'https://training.example';
const post = (body: object, from = origin) =>
  POST(
    new Request(origin + '/api/auth/password', {
      method: 'POST',
      headers: { Origin: from, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const change = {
  currentPassword: 'current private password',
  newPassword: 'replacement private password',
};
const setup = { setupCode: 'private setup code', newPassword: change.newPassword };

beforeEach(() => {
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('TRUST_PROXY_CLIENT_IP', 'false');
});
afterEach(() => {
  vi.unstubAllEnvs();
  expect(set).not.toHaveBeenCalled();
});

it('refuses cross-origin password requests and the public demo', async () => {
  for (const body of [setup, change]) {
    expect((await post(body, 'https://other.invalid')).status).toBe(403);
  }
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  for (const body of [setup, change]) {
    const response = await post(body);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'public_demo_restricted' } });
  }
});
it('requires a session to change an existing password', async () => {
  const response = await post(change);
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: 'unauthorized' } });
});
it('rejects ambiguous or oversized requests without echoing credentials', async () => {
  for (const body of [
    { ...change, ...setup },
    { ...change, extra: true },
    { ...setup, newPassword: 'x'.repeat(257) },
  ]) {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).not.toContain('private');
  }
  expect((await post({ ...change, newPassword: 'a'.repeat(5000) })).status).toBe(413);
});
