import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { configureHosted } from '../../scripts/configure-hosted.ts';

// Run in a disposable, read-only application container with a writable /tmp.
assert.equal(process.getuid(), 0);
const root = await mkdtemp(join(tmpdir(), 'managed-setup-'));
const destination = join(root, 'backups');
await mkdir(destination, { mode: 0o700 });
await configureHosted(root, 'training.example.com', destination, 'synthetic');
const config = parseEnv(await readFile(join(root, '.env'), 'utf8'));
assert.equal(config.BACKUP_UID, '0');
assert.equal(config.BACKUP_GID, String(process.getgid()));
const key = await stat(join(root, '.secrets/backup-key'));
assert.equal(key.uid, 0);
assert.equal(key.mode & 0o777, 0o600);

const manual = spawnSync(
  process.execPath,
  [
    '--import',
    'tsx',
    'scripts/configure-hosted.ts',
    '--domain',
    'training.example.com',
    '--backup-destination',
    destination,
    '--release',
    'synthetic',
  ],
  { encoding: 'utf8' },
);
assert.equal(manual.status, 1);
assert.match(manual.stderr, /non-root account/);
