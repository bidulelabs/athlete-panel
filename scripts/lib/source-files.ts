import privateFiles from './private-files.json' with { type: 'json' };
/** Shared allowlist for release fingerprints and matched-source archives. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
const sourceRoots = [
  'apps',
  'packages',
  'plugins',
  'personal-plugins',
  'instance',
  'scripts',
  'tests',
  '.agents',
  '.claude',
  '.github',
  'docs',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'tsconfig.strict.json',
  'eslint.config.mjs',
  '.prettierrc.json',
  '.prettierignore',
  'vitest.config.ts',
  'playwright.config.ts',
  'Dockerfile',
  'compose.yml',
  'compose.local.yml',
  'compose.test.yml',
  'Caddyfile',
  '.dockerignore',
  '.gitignore',
  '.env.example',
  'AGENTS.md',
  'README.md',
  'PRODUCT.md',
  'DESIGN.md',
  '.impeccable/design.json',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
];
const excluded = new Set(privateFiles.names);
const excludedPaths = privateFiles.paths.map((entry) => entry.replace(/^\/+|\/+$/g, ''));
const isExcludedPath = (relative: string) =>
  excludedPaths.some(
    (prefix) =>
      relative === prefix ||
      relative.startsWith(`${prefix}/`) ||
      `/${relative}/`.includes(`/${prefix}/`),
  );
const generatedWebAssets = new Set([
  'apps/web/public/offline-calendar.html',
  'apps/web/public/sw.js',
  'apps/web/public/agent-setup',
  'apps/web/next-env.d.ts',
]);
export async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function sourceFiles(root: string): Promise<Array<{ path: string; file: string }>> {
  const files: Array<{ path: string; file: string }> = [];
  const walk = async (relative: string) => {
    if (
      generatedWebAssets.has(relative) ||
      excluded.has(basename(relative)) ||
      isExcludedPath(relative) ||
      privateFiles.caseInsensitiveSuffixes.some((suffix) =>
        relative.toLowerCase().endsWith(suffix),
      ) ||
      privateFiles.suffixes.some((suffix) => relative.endsWith(suffix)) ||
      (basename(relative).startsWith('.env') && basename(relative) !== '.env.example')
    )
      return;
    const absolute = join(root, relative);
    const { lstat } = await import('node:fs/promises');
    const info = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return;
    if (info.isSymbolicLink()) throw new Error(`Source backup refuses symbolic links: ${relative}`);
    if (info.isDirectory())
      for (const name of (await readdir(absolute)).sort()) await walk(`${relative}/${name}`);
    else if (info.isFile()) files.push({ path: `source/${relative}`, file: absolute });
  };
  for (const rootPath of sourceRoots) await walk(rootPath);
  return files;
}

type SourceChecksum = { path: string; checksum: string };

export function digestSourceChecksums(entries: SourceChecksum[]): string {
  const hash = createHash('sha256');
  for (const { path, checksum } of entries.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    hash.update(path + '\0' + checksum + '\n');
  }
  return hash.digest('hex');
}

export async function sourceDigest(root: string): Promise<string> {
  const entries: SourceChecksum[] = [];
  for (const { path, file } of await sourceFiles(root))
    entries.push({ path, checksum: await sha256(file) });
  return digestSourceChecksums(entries);
}
