import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceDigest, sourceFiles } from '../../scripts/lib/source-files';
import { readImageMetadata, releasedImageSchema } from '../../scripts/lib/release-data';
import packagingFixtures from '../fixtures/packaging.json';
import { dirname } from 'node:path';

describe('recovery source identity', () => {
  it('excludes the shared private-file matrix at every depth without changing source identity', async () => {
    const root = await mkdtemp(join(tmpdir(), 'athlete-panel-packaging-test-'));
    try {
      for (const path of packagingFixtures.included) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), 'synthetic source');
      }
      const before = await sourceDigest(root);
      for (const path of packagingFixtures.excluded) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), 'synthetic private fixture');
      }
      expect((await sourceFiles(root)).map((entry) => entry.path).sort()).toEqual(
        packagingFixtures.included.map((path) => `source/${path}`).sort(),
      );
      expect(await sourceDigest(root)).toBe(before);
      await writeFile(join(root, packagingFixtures.included[0]!), 'changed source');
      expect(await sourceDigest(root)).not.toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('requires metadata for this application at the documented image path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'athlete-panel-image-test-'));
    const metadata = {
      application: 'athlete-panel',
      hostedProtocol: 1,
      version: '0.1.0',
      sourceDigest: 'a'.repeat(64),
      plugins: [],
    };
    try {
      await expect(readImageMetadata(root)).rejects.toThrow();
      await writeFile(join(root, '.athlete-panel-release.json'), JSON.stringify(metadata));
      expect(await readImageMetadata(root)).toEqual(metadata);
      await writeFile(
        join(root, '.athlete-panel-release.json'),
        JSON.stringify({ ...metadata, application: 'unrelated-app' }),
      );
      await expect(readImageMetadata(root)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('tracks custom source while excluding credentials, exports and generated output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'athlete-panel-release-test-'));
    try {
      await mkdir(join(root, 'personal-plugins/custom'), { recursive: true });
      const custom = join(root, 'personal-plugins/custom/client.tsx');
      await writeFile(custom, 'synthetic-v1');
      const first = await sourceDigest(root);
      await writeFile(join(root, '.env'), 'synthetic-secret');
      await writeFile(join(root, 'personal-plugins/custom/context.json'), 'synthetic-export');
      await mkdir(join(root, 'apps/web/.next'), { recursive: true });
      await writeFile(join(root, 'apps/web/.next/cache'), 'synthetic-cache');
      expect(await sourceDigest(root)).toBe(first);
      await writeFile(custom, 'synthetic-v2');
      expect(await sourceDigest(root)).not.toBe(first);
      await symlink(custom, join(root, 'personal-plugins/custom/alias'));
      await expect(sourceDigest(root)).rejects.toThrow('symbolic links');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('fingerprints the offline reader inputs independently of a local web build', async () => {
    const root = await mkdtemp(join(tmpdir(), 'athlete-panel-offline-source-test-'));
    try {
      await mkdir(join(root, 'apps/web/pwa'), { recursive: true });
      await mkdir(join(root, 'apps/web/public/icons'), { recursive: true });
      const worker = join(root, 'apps/web/pwa/service-worker.js');
      await writeFile(worker, 'synthetic worker template');
      await writeFile(join(root, 'apps/web/public/icons/icon-192.png'), 'synthetic icon');
      const before = await sourceDigest(root);
      await writeFile(join(root, 'apps/web/public/offline-calendar.html'), 'generated reader');
      await writeFile(join(root, 'apps/web/public/sw.js'), 'generated worker');
      await mkdir(join(root, 'apps/web/public/agent-setup'));
      await writeFile(join(root, 'apps/web/public/agent-setup/athlete-panel.mjs'), 'generated CLI');
      for (const dir of ['dev/types', 'types']) {
        await writeFile(
          join(root, 'apps/web/next-env.d.ts'),
          `import "./.next/${dir}/routes.d.ts";`,
        );
        expect(await sourceDigest(root)).toBe(before);
      }
      expect(await sourceDigest(root)).toBe(before);
      expect((await sourceFiles(root)).map((entry) => entry.path)).toEqual([
        'source/apps/web/public/icons/icon-192.png',
        'source/apps/web/pwa/service-worker.js',
      ]);
      await writeFile(worker, 'updated worker template');
      expect(await sourceDigest(root)).not.toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('preserves durable design context without archiving local design-tool state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'athlete-panel-design-source-test-'));
    try {
      await mkdir(join(root, '.impeccable'));
      await writeFile(join(root, 'PRODUCT.md'), 'Synthetic product context');
      await writeFile(join(root, 'DESIGN.md'), 'Synthetic design guidance');
      await writeFile(join(root, '.impeccable/design.json'), '{"schemaVersion":2}');
      const digest = await sourceDigest(root);
      await writeFile(
        join(root, '.impeccable/config.local.json'),
        'synthetic local-only configuration',
      );
      expect((await sourceFiles(root)).map((entry) => entry.path).sort()).toEqual([
        'source/.impeccable/design.json',
        'source/DESIGN.md',
        'source/PRODUCT.md',
      ]);
      expect(await sourceDigest(root)).toBe(digest);
      await writeFile(join(root, 'DESIGN.md'), 'Updated synthetic design guidance');
      expect(await sourceDigest(root)).not.toBe(digest);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('requires separate immutable registry and local image identities', () => {
    const identity = {
      imageId: 'sha256:' + 'a'.repeat(64),
      registryRef: 'ghcr.io/example/athlete-panel@sha256:' + 'b'.repeat(64),
      sourceDigest: 'c'.repeat(64),
      version: '0.1.0',
      kind: 'registry',
    };
    expect(releasedImageSchema.parse(identity)).toEqual(identity);
    expect(() =>
      releasedImageSchema.parse({
        ...identity,
        registryRef: 'ghcr.io/example/athlete-panel:latest',
      }),
    ).toThrow();
    expect(() => releasedImageSchema.parse({ ...identity, imageId: 'v1' })).toThrow();
  });
  it('keeps legacy archives readable and validates new portable identity metadata', () => {
    const legacy = {
      imageId: 'sha256:' + 'a'.repeat(64),
      registryRef: null,
      sourceDigest: 'b'.repeat(64),
      version: '0.1.0',
      kind: 'local',
    };
    const identity = {
      format: 1,
      os: 'linux',
      architecture: 'amd64',
      variant: '',
      configDigest: 'sha256:' + 'c'.repeat(64),
      manifestDigest: 'sha256:' + 'd'.repeat(64),
    };
    expect(releasedImageSchema.parse(legacy)).toEqual(legacy);
    expect(releasedImageSchema.parse({ ...legacy, identity })).toEqual({ ...legacy, identity });
    expect(() =>
      releasedImageSchema.parse({ ...legacy, identity: { ...identity, format: 99 } }),
    ).toThrow();
    expect(() =>
      releasedImageSchema.parse({ ...legacy, identity: { ...identity, configDigest: 'tag' } }),
    ).toThrow();
  });
});
