import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { webVersion } from '../../scripts/lib/web-version';
const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: resolve('../..'),
  serverExternalPackages: ['postgres'],
  poweredByHeader: false,
  experimental: { externalDir: true },
};
export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase !== PHASE_DEVELOPMENT_SERVER && phase !== PHASE_PRODUCTION_BUILD) return config;
  const version = await webVersion(
    resolve('../..'),
    phase === PHASE_DEVELOPMENT_SERVER,
    process.env.ATHLETE_PANEL_COMMIT,
  );
  return {
    ...config,
    compiler: { defineServer: { ATHLETE_PANEL_WEB_BUILD: JSON.stringify(version) } },
  };
}
