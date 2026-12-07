import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoDatabaseTarget } from '../../scripts/lib/demo-database';
import { loginClient, sessionCookie } from '../../packages/host/src/auth';

afterEach(() => vi.unstubAllEnvs());

it.each([
  { mode: 'public demo', flag: 'true', days: 7 },
  { mode: 'private', flag: 'false', days: 400 },
])('sets the $mode login cookie lifetime to $days days', ({ flag, days }) => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
  expect(sessionCookie('synthetic-session').maxAge).toBe(days * 86400);
});

describe('demo database safety', () => {
  function optIn(url = 'postgresql://owner@example.neon.tech/athlete_panel_demo?sslmode=require') {
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('DEMO_DATABASE_RESET_CONFIRM', 'reset-public-demo');
    vi.stubEnv('ATHLETE_PANEL_DEMO', undefined);
  }

  it('requires both gates and checks the actual database path', () => {
    optIn();
    expect(demoDatabaseTarget('reset').name).toBe('athlete_panel_demo');
    expect(demoDatabaseTarget('seed').publicDemo).toBe(true);
    for (const flag of [undefined, 'false', 'TRUE', '1']) {
      vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    }
    optIn();
    vi.stubEnv('DEMO_DATABASE_RESET_CONFIRM', undefined);
    expect(() => demoDatabaseTarget('reset')).toThrow();
    for (const url of [
      'https://localhost/athlete_panel_demo',
      'postgres://demo@demo.test/private?application_name=demo',
      'postgres://host/project/athlete_panel_demo',
      'postgres://host/athlete_panel_demo?database=private',
      'invalid',
    ]) {
      optIn(url);
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    }
  });

  it.each(['staging_test', 'athlete_panel_demo_ui_test', 'demographics_prod', 'panel_demo'])(
    'rejects remote %s for reset and seed even with both demo flags and confirmation',
    (name) => {
      optIn(`postgres://remote.example/${name}`);
      vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    },
  );

  it('keeps the original local seed independent of the public switch', () => {
    optIn('postgres://localhost/sample_test');
    expect(demoDatabaseTarget('reset').name).toBe('sample_test');
    expect(() => demoDatabaseTarget('seed')).toThrow();
    vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
    expect(demoDatabaseTarget('seed').publicDemo).toBe(true);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', undefined);
    expect(demoDatabaseTarget('seed').publicDemo).toBe(false);
    vi.stubEnv('DATABASE_URL', 'postgres://remote.example/sample_test');
    expect(() => demoDatabaseTarget('seed')).toThrow();
  });
});

it('selects the Vercel proxy address only on a trusted Vercel public demo', () => {
  const request = new Request('https://demo.example', {
    headers: {
      'x-athlete-panel-client-ip': '192.0.2.1',
      'x-vercel-forwarded-for': '192.0.2.2',
    },
  });
  vi.stubEnv('TRUST_PROXY_CLIENT_IP', 'true');
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
  expect(loginClient(request)).toBe('192.0.2.1');
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  expect(loginClient(request)).toBe('192.0.2.2');
  expect(() =>
    loginClient(
      new Request(request.url, { headers: { 'x-athlete-panel-client-ip': '192.0.2.1' } }),
    ),
  ).toThrow();
  vi.stubEnv('VERCEL', undefined);
  expect(loginClient(request)).toBe('192.0.2.1');
});
