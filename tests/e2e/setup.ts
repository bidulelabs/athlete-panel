import type { FullConfig } from '@playwright/test';

export default async function setup(config: FullConfig) {
  await requireSyntheticServer(config.projects[0].use.baseURL!);
}

export async function requireSyntheticServer(origin: string) {
  const url = new URL(origin);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href !== url.origin + '/'
  ) {
    throw new Error('Use an isolated loopback origin without credentials or a path.');
  }
  const response = await fetch(`${url.origin}/api/health`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const status = await response.json();
  if (!response.ok || status.testInstance !== 'isolated-synthetic') {
    throw new Error(
      'Refusing browser mutations: start an isolated loopback *_test server with ATHLETE_PANEL_E2E=true. The owner instance must never be used.',
    );
  }
}
