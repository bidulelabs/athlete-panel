import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { BACKUP_MAGIC } from '../../scripts/lib/backup-format';
import { sourceFiles } from '../../scripts/lib/source-files';
import { verifyBackup } from '../../scripts/restore';

const route = 'source/personal-plugins/custom/fixture.gpx';
const checksum = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

// Format 1 authenticates the archive and each member separately. Keep the fixture independent
// of today's file selector and fingerprint implementation so it represents an older writer.
function legacyArchive(backupKey: Buffer, applicationKey: Buffer, routeBody: string) {
  const readme = 'Synthetic plugin workspace';
  const originalRoute = '<gpx/>';
  const declaration = 'source/apps/web/next-env.d.ts';
  const generated = 'import "./.next/types/routes.d.ts";';
  const sourceDigest = checksum(
    'source/README.md\0' +
      checksum(readme) +
      '\n' +
      declaration +
      '\0' +
      checksum(generated) +
      '\n' +
      route +
      '\0' +
      checksum(originalRoute) +
      '\n',
  );
  const metadata = {
    format: 1,
    tables: ['host.settings'],
    migrations: [],
    composition: [],
    encryptionKeyFingerprint: checksum(applicationKey),
    release: {
      imageId: 'sha256:' + 'a'.repeat(64),
      registryRef: null,
      version: '0.1.0',
      kind: 'local',
      sourceDigest,
    },
  };
  const entries = [
    [route, routeBody],
    [declaration, generated],
    ['database.dump', 'synthetic dump'],
    ['source/README.md', readme],
    ['metadata.json', JSON.stringify(metadata)],
  ] as const;
  const stream =
    entries
      .flatMap(([path, body]) => [
        JSON.stringify({ path, size: Buffer.byteLength(body), sha256: checksum(body) }) + '\n',
        body,
      ])
      .join('') + '{"end":true}\n';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', backupKey, iv);
  return Buffer.concat([
    BACKUP_MAGIC,
    iv,
    cipher.update(gzipSync(stream)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

it('verifies all source members of an older image-backed archive independently of new backup exclusions', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'legacy-archive-'));
  const key = randomBytes(32),
    appKey = randomBytes(32);
  try {
    const file = join(temp, 'archive.fgr'),
      keyFile = join(temp, 'backup-key');
    await writeFile(keyFile, key.toString('base64'), { mode: 0o600 });
    const verify = () => verifyBackup(file, keyFile, appKey.toString('base64'), temp);
    await writeFile(file, legacyArchive(key, appKey, '<gpx/>'));
    const verified = await verify();
    try {
      expect(await readFile(join(verified.stage, route), 'utf8')).toBe('<gpx/>');
      expect((await sourceFiles(join(verified.stage, 'source'))).map(({ path }) => path)).toEqual([
        'source/README.md',
      ]);
    } finally {
      await verified.cleanup();
    }
    // Even a valid archive tag and per-entry checksums cannot substitute different source.
    await writeFile(file, legacyArchive(key, appKey, '<gpx>different</gpx>'));
    await expect(verify()).rejects.toThrow('Archived source differs from its recorded image');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
