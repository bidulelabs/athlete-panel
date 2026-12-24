import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { require as requireTypeScript } from 'tsx/cjs/api';

export function contentSecurityPolicy(nodeEnv: string | undefined = process.env.NODE_ENV): string {
  const scriptSrc =
    nodeEnv === 'development'
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: https://data.geopf.fr",
    // The optional race weather forecast, off by default and read by the browser only.
    "connect-src 'self' https://api.open-meteo.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'same-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(nodeEnv) },
  ];
}

const workspaceRoot = resolve(import.meta.dirname, '../..');
const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: workspaceRoot,
  serverExternalPackages: ['postgres', 'sharp'],
  poweredByHeader: false,
  experimental: { externalDir: true },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders() }];
  },
};

export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase !== PHASE_DEVELOPMENT_SERVER && phase !== PHASE_PRODUCTION_BUILD) return config;
  // Next's compiled config can resolve relative imports from the CLI's working directory.
  const { webVersion }: typeof import('../../scripts/lib/web-version') = requireTypeScript(
    '../../scripts/lib/web-version.ts',
    import.meta.url,
  );
  const version = await webVersion(
    workspaceRoot,
    phase === PHASE_DEVELOPMENT_SERVER,
    process.env.ATHLETE_PANEL_COMMIT,
  );
  return {
    ...config,
    compiler: { defineServer: { ATHLETE_PANEL_WEB_BUILD: JSON.stringify(version) } },
  };
}
