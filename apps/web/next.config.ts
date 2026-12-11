import { resolve } from 'node:path';
import type { NextConfig } from 'next';

export function contentSecurityPolicy(nodeEnv: string | undefined = process.env.NODE_ENV): string {
  const scriptSrc =
    nodeEnv === 'development'
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https://data.geopf.fr",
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

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: resolve('../..'),
  serverExternalPackages: ['postgres'],
  poweredByHeader: false,
  experimental: { externalDir: true },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders() }];
  },
};

export default config;
