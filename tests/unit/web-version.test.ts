import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { webVersion } from '../../scripts/lib/web-version';
import { releaseMetadata } from '../../scripts/release-metadata';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'athlete-panel-version-'));
  await mkdir(join(root, 'instance'));
  await writeFile(join(root, 'instance/composition.json'), '{"plugins":[]}');
  await writeFile(join(root, 'package.json'), '{"version":"1.2.3-beta.1"}');
  await mkdir(join(root, 'apps/web'), { recursive: true });
  await writeFile(join(root, 'apps/web/package.json'), '{"version":"0.1.0"}');
});
afterEach(() => rm(root, { recursive: true, force: true }));

it.each(['1.2.3', '1.2.3-beta.1'])(
  'embeds the root version %s and exact release commit',
  async (version) => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ version }));
    for (const commit of ['a'.repeat(40), 'b'.repeat(40)]) {
      const release = await releaseMetadata(root, commit);
      expect(await webVersion(root, false, commit)).toEqual({
        version: release.version,
        kind: 'commit',
        revision: release.commit,
      });
    }
    await expect(webVersion(root, false, 'main')).rejects.toThrow();
  },
);

it('matches the release source fingerprint and labels the development startup snapshot', async () => {
  const first = await webVersion(root, false);
  expect(first).toEqual({
    version: '1.2.3-beta.1',
    kind: 'source',
    revision: (await releaseMetadata(root, '')).sourceDigest,
  });
  const startup = await webVersion(root, true, 'a'.repeat(40));
  expect(startup).toEqual({ ...first, kind: 'source-at-startup' });
  await writeFile(join(root, 'apps/web/example.ts'), 'export const value = 2;');
  expect((await webVersion(root, false)).revision).not.toBe(first.revision);
});
