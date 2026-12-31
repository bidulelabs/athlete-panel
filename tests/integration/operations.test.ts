import { pairAgent } from '../support/agent-pair';
import {
  accessForToken,
  inspectConnection,
  pollConnection,
  startConnection,
} from '../../plugins/agent-bridge/connections';
import { approveConnection, previewRole } from '../../plugins/agent-bridge/role-approval';
import { retainedEvidence, seedPreviousConnections } from '../support/agent-upgrade';
import { seedProviders } from '../support/providers';
import { checkSchema } from '../../packages/host/src/schema';
import { libraryOperations, libraryUpload } from '../../plugins/training/file-library';
import {
  libraryFileSchema,
  type RoleReviewInput,
  type roleConfirmationSchema,
} from '@athlete-panel/contracts';
import { mutate } from '../../plugins/training/service';
import { isolatedDatabaseUrl } from '../support/test-database';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { decrypt, digest, encrypt } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import { createBackup, loadBackupKey, pruneDailyBackups } from '../../scripts/backup';
import { nextBackupTime } from '../../scripts/operations';
import { restoreBackup, verifyBackup } from '../../scripts/restore';
import { releaseMetadata } from '../../scripts/release-metadata';
import { BACKUP_MAGIC } from '../../scripts/lib/backup-format';
import { sourceFiles } from '../../scripts/lib/source-files';

// Never fall back to the production DATABASE_URL, even when a test variable is absent.
const suppliedUrl = isolatedDatabaseUrl();
const base = new URL(suppliedUrl);
const unique = randomUUID().replaceAll('-', '');
const sourceName = `athlete_panel_ops_${unique}_source_test`,
  targetName = `athlete_panel_ops_${unique}_target_test`;
const withDatabase = (name: string) => {
  const url = new URL(base);
  url.pathname = `/${name}`;
  return url.toString();
};
const sourceUrl = withDatabase(sourceName),
  targetUrl = withDatabase(targetName);
const admin = postgres(suppliedUrl, { max: 1, onnotice: () => {} });
const source = postgres(sourceUrl, { max: 1, onnotice: () => {} });
const target = postgres(targetUrl, { max: 1, onnotice: () => {} });
const originalDatabaseUrl = process.env.DATABASE_URL,
  originalEncryptionKey = process.env.ENCRYPTION_KEY;
const encryptionKey = randomBytes(32).toString('base64');
let temp: string, keyFile: string, file: string, restoredSource: string, sourceRoot: string;

// Recreate the historical journal from retained SQL. Exercise the normal
// authenticated archive writer and pg_restore, including installations where
// Agent Bridge is disabled and its schema may or may not have been created.
async function archiveBuild(through: number, enabled: boolean) {
  vi.resetModules();
  const original = await vi.importActual<typeof import('../../instance/registry.metadata')>(
    '../../instance/registry.metadata',
  );
  const registry = original.registry.map((entry) =>
    entry.manifest.id === 'agent-bridge'
      ? { ...entry, enabled, manifest: { ...entry.manifest, required: false, category: 'tools' } }
      : entry,
  );
  const migrationPlan = original.migrationPlan.filter(
    (m) => m.id !== 'agent-bridge' || parseInt(m.file.split('/').pop()!, 10) <= through,
  );
  vi.doMock('../../instance/registry.metadata', () => ({
    ...original,
    registry,
    migrationPlan,
    schemaSignature: digest(JSON.stringify({ registry, migrationPlan })),
  }));
  await (await import('../../packages/host/src/migrations')).migrate();
  return migrationPlan;
}
async function archiveSource(root: string, enabled: boolean, migrations: { file: string }[]) {
  // Keep the historical fixture compact. The full source round trip runs separately.
  const composition = JSON.parse(await readFile('instance/composition.json', 'utf8')) as {
    plugins: { path: string; enabled: boolean }[];
  };
  composition.plugins.find((p) => p.path === 'plugins/agent-bridge')!.enabled = enabled;
  await mkdir(join(root, 'instance'), { recursive: true });
  await writeFile(join(root, 'instance/composition.json'), JSON.stringify(composition));
  for (const file of [
    ...migrations.map((m) => m.file),
    ...composition.plugins.map((p) => p.path + '/manifest.json'),
  ]) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await copyFile(file, join(root, file));
  }
  // These archives predate Agent workspace becoming a required foundation.
  const path = join(root, 'plugins/agent-bridge/manifest.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...manifest, required: false, category: 'tools' }));
}

describe('matched encrypted backup and isolated database restore', () => {
  let approved: Awaited<ReturnType<typeof pairAgent>>;
  let pending: Awaited<ReturnType<typeof startConnection>>;
  let confirmation: typeof roleConfirmationSchema._output;
  beforeAll(async () => {
    temp = await mkdtemp(join(tmpdir(), 'athlete-panel-operations-test-'));
    await chmod(temp, 0o700);
    // Keep backup coverage independent of whichever optional example ships with the app.
    sourceRoot = join(temp, 'source');
    for (const entry of await sourceFiles(resolve('.'))) {
      const target = join(temp, entry.path);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(entry.file, target);
    }
    await cp('tests/fixtures/owner-plugin', join(sourceRoot, 'personal-plugins/owner-example'), {
      recursive: true,
    });
    keyFile = join(temp, 'backup-key');
    await writeFile(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    await admin.unsafe(`create database "${sourceName}"`);
    await admin.unsafe(`create database "${targetName}"`);
    await closeDatabase();
    process.env.DATABASE_URL = sourceUrl;
    process.env.ENCRYPTION_KEY = encryptionKey;
    await migrate();
    await seedProviders('apple-health', 'garmin');
    await source`update host.plugin_activation set target=false,enabled=false where id='garmin'`;
    const fixtureFile = libraryFileSchema.parse(
      await libraryUpload.handle(
        {
          name: 'recovery.gif',
          bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
        },
        { idempotencyKey: randomUUID() },
        { actor: 'owner' },
      ),
    );
    const workoutId = randomUUID();
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            schedule: { kind: 'independent', date: '2026-03-16' },
            sport: 'fitness_equipment',
            title: 'Recovery circuit',
          },
        },
      ],
      fileEdits: [
        {
          workoutId,
          fileId: fixtureFile.id,
          exerciseId: null,
          usage: 'preparation',
          remove: false,
        },
      ],
      idempotencyKey: randomUUID(),
    });
    await libraryOperations['manage-file'](
      {
        id: fixtureFile.id,
        revision: 1,
        action: 'archive',
        confirm: false,
        idempotencyKey: randomUUID(),
      },
      { actor: 'owner' },
    );
    approved = await pairAgent();
    pending = await startConnection({ label: 'Unfinished pairing' });
    const { reviewedAt } = await inspectConnection({ id: pending.id });
    const choice: RoleReviewInput = {
      id: pending.id,
      kind: 'pair',
      role: 'Full coaching',
      terms: 1,
      label: 'Unfinished pairing',
      expiresInHours: 24,
      weekStartsOn: 1,
      reviewedAt: reviewedAt!,
    };
    const { review } = await previewRole(choice);
    confirmation = { choice, review, code: pending.code };
    await closeDatabase();
    await source`insert into host.settings(key,value) values ('operations-fixture',${source.json({ privateText: 'synthetic-private-operations-fixture', encryptedCredential: encrypt('synthetic-provider-credential') })})`;
    await source`insert into host.sessions(token_hash,expires_at) values ('synthetic-session',now()+interval '1 hour')`;
    await source`insert into host.jobs(id,plugin_id,kind,status,payload,lease_owner,lease_until) values (${randomUUID()},'garmin','sync','running','{}','synthetic-worker',now()+interval '1 hour')`;
    const backup = await createBackup({
      databaseUrl: sourceUrl,
      keyFile,
      encryptionKey,
      destination: join(temp, 'backups'),
      root: sourceRoot,
    });
    file = backup.file;
    restoredSource = join(temp, 'restored-source');
  }, 120_000);

  afterAll(async () => {
    await closeDatabase();
    await source.end();
    await target.end();
    // Names are generated locally and never copied from environment or archive metadata.
    await admin.unsafe(`drop database if exists "${sourceName}" with (force)`);
    await admin.unsafe(`drop database if exists "${targetName}" with (force)`);
    await admin.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalEncryptionKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = originalEncryptionKey;
  });

  it('authenticates the complete archive and restores matching DB, composition, source and encrypted credentials', async () => {
    const bytes = await readFile(file);
    expect(bytes.includes(Buffer.from('synthetic-private-operations-fixture'))).toBe(false);
    expect(bytes.includes(Buffer.from(encryptionKey))).toBe(false);
    expect((await stat(file)).mode & 0o077).toBe(0);
    expect(
      (await source`select value from host.settings where key='lastBackup'`)[0].value,
    ).toMatchObject({
      kind: 'manual',
      file: expect.stringMatching(/\.fgr$/),
      completedAt: expect.any(String),
    });
    const metadata = await restoreBackup({
      file,
      keyFile,
      encryptionKey,
      databaseUrl: targetUrl,
      sourceDirectory: restoredSource,
      confirmReplace: true,
    });
    expect(metadata.release).toBeUndefined(); // Local source backups do not require an image identity.
    expect(metadata.tables).toContain('host.settings');
    await checkSchema(target);
    expect(await target`select * from host.plugin_activation order by id`).toEqual(
      await source`select * from host.plugin_activation order by id`,
    );
    expect(
      await target`select distinct plugin_id from host.migrations where plugin_id in ('apple-health','garmin','coros','igpsport') order by plugin_id`,
    ).toEqual([{ plugin_id: 'apple-health' }, { plugin_id: 'garmin' }]);
    expect(metadata.tables).toContain('training.files');
    const originals =
      await source`select f.*,l.workout_id,l.usage from training.files f join training.workout_files l on f.id=l.file_id`;
    expect(originals).toHaveLength(1);
    expect(originals[0].archived).toBe(true);
    expect(await target`select * from training.records`).toEqual(
      await source`select * from training.records`,
    );
    expect(
      await target`select f.*,l.workout_id,l.usage from training.files f join training.workout_files l on f.id=l.file_id`,
    ).toEqual(originals);
    const [record] = await target`select value from host.settings where key='operations-fixture'`;
    expect(record.value.privateText).toBe('synthetic-private-operations-fixture');
    expect(decrypt(record.value.encryptedCredential)).toBe('synthetic-provider-credential');
    expect(
      (await target`select value from host.settings where key='schemaSignature'`)[0].value,
    ).toBe((await source`select value from host.settings where key='schemaSignature'`)[0].value);
    expect(await readFile(join(restoredSource, 'instance/composition.json'), 'utf8')).toBe(
      await readFile('instance/composition.json', 'utf8'),
    );
    expect(
      await readFile(join(restoredSource, 'personal-plugins/owner-example/manifest.json'), 'utf8'),
    ).toBe(await readFile('tests/fixtures/owner-plugin/manifest.json', 'utf8'));
    expect(
      await readFile(join(restoredSource, 'personal-plugins/owner-example/client.tsx'), 'utf8'),
    ).toBe(await readFile('tests/fixtures/owner-plugin/client.tsx', 'utf8'));
    expect(await stat(join(restoredSource, '.env')).catch(() => null)).toBeNull();
    expect(await stat(join(restoredSource, '.secrets')).catch(() => null)).toBeNull();
    expect((await target`select value from host.settings where key='maintenance'`)[0].value).toBe(
      true,
    );
    expect(await target`select * from host.sessions`).toHaveLength(0);
    expect(
      metadata.migrations.some((m) => m.plugin_id === 'agent-bridge' && m.name.includes('/011-')),
    ).toBe(true);
    expect(await target`select id,revoked from host.grants`).toEqual([
      { id: approved.grant.id, revoked: true },
    ]);
    expect(await target`select * from agent_bridge.role_approvals`).toEqual(
      await source`select * from agent_bridge.role_approvals`,
    );
    expect(
      await target`select id,approval,grant_id from agent_bridge.connections order by id`,
    ).toEqual(await source`select id,approval,grant_id from agent_bridge.connections order by id`);
    expect(await target`select status from agent_bridge.connections`).toEqual([
      { status: 'cancelled' },
      { status: 'cancelled' },
    ]);
    // Opening the restored test instance must not let an old review complete.
    process.env.DATABASE_URL = targetUrl;
    try {
      await target`update host.settings set value='false'::jsonb where key='maintenance'`;
      await expect(accessForToken(approved.token)).rejects.toMatchObject({ code: 'invalid_grant' });
      for (const token of [approved.token, pending.token])
        expect(await pollConnection(token)).toMatchObject({ status: 'cancelled', grant: null });
      await expect(approveConnection(confirmation)).rejects.toMatchObject({
        code: 'connection_unavailable',
      });
    } finally {
      await closeDatabase();
      await target`update host.settings set value='true'::jsonb where key='maintenance'`;
      process.env.DATABASE_URL = sourceUrl;
    }
    expect((await target`select status,lease_owner,lease_until from host.jobs`)[0]).toMatchObject({
      status: 'queued',
      lease_owner: null,
      lease_until: null,
    });
  }, 120_000);

  it.each([
    { schema: 9, enabled: true },
    { schema: 10, enabled: false },
    { schema: 0, enabled: false },
  ] as const)(
    'restores without reviving pairings from Agent Bridge schema $schema, enabled $enabled',
    async ({ schema, enabled }) => {
      const name = 'ops_agents_' + randomUUID().replaceAll('-', '') + '_test';
      const url = withDatabase(name);
      await admin`create database ${admin(name)}`;
      process.env.DATABASE_URL = url;
      try {
        const plan = await archiveBuild(schema, schema !== 0);
        const old = schema ? await seedPreviousConnections(schema) : null;
        const original = schema ? await retainedEvidence(schema) : null;
        if (schema && !enabled) await archiveBuild(schema, false);
        await closeDatabase();
        const root = join(temp, name);
        await archiveSource(root, enabled, plan);
        const archive = await import('../../scripts/backup');
        const backup = await archive.createBackup({
          databaseUrl: url,
          keyFile,
          encryptionKey,
          destination: join(temp, 'backups'),
          root,
        });
        expect(backup.metadata.tables.includes('agent_bridge.connections')).toBe(!!schema);
        expect(backup.metadata.composition.find((p) => p.id === 'agent-bridge')?.enabled).toBe(
          enabled,
        );
        await admin`drop database ${admin(name)}`;
        await admin`create database ${admin(name)}`;
        await restoreBackup({
          file: backup.file,
          databaseUrl: url,
          keyFile,
          encryptionKey,
          sourceDirectory: root + '-restored',
          confirmReplace: true,
        });
        const sql = connection();
        expect(await sql`select value from host.settings where key='maintenance'`).toMatchObject([
          { value: true },
        ]);
        expect(await sql`select 1 from host.grants where not revoked`).toHaveLength(0);
        if (old && schema) {
          expect(await retainedEvidence(schema)).toBe(original);
          expect(
            await sql`select 1 from agent_bridge.connections where status in ('pending','approved')`,
          ).toHaveLength(0);
          expect(await pollConnection(old.pendingToken)).toMatchObject({
            status: 'cancelled',
            grant: null,
          });
          for (const table of [
            'planning_reads',
            'workout_reviews',
            'proposal_files',
            ...(schema === 10 ? ['proposal_access'] : []),
          ])
            expect(await sql`select 1 from agent_bridge.${sql(table)}`).toHaveLength(0);
        }
      } finally {
        vi.doUnmock('../../instance/registry.metadata');
        vi.resetModules();
        await closeDatabase();
        process.env.DATABASE_URL = sourceUrl;
        await admin`drop database if exists ${admin(name)}`;
      }
    },
    120_000,
  );

  it('verifies encrypted local archives and refuses unavailable remote storage without publishing a backup', async () => {
    const destination = join(temp, 'explicit-local');
    await mkdir(destination, { mode: 0o700 });
    const mode = process.env.BACKUP_STORAGE_MODE,
      policy = process.env.BACKUP_STORAGE_POLICY;
    const options = {
      databaseUrl: sourceUrl,
      keyFile,
      encryptionKey,
      destination,
      root: resolve('.'),
    };
    try {
      delete process.env.BACKUP_STORAGE_POLICY;
      process.env.BACKUP_STORAGE_MODE = 'local';
      const backup = await createBackup(options);
      const verified = await verifyBackup(backup.file, keyFile, encryptionKey);
      await verified.cleanup();
      const [last] = await source`select value from host.settings where key='lastBackup'`;
      expect(last.value).toMatchObject({ storage: 'local', verifiedAt: expect.any(String) });
      expect(
        (await readFile(backup.file)).includes(Buffer.from('synthetic-private-operations-fixture')),
      ).toBe(false);
      const before = await readdir(destination);
      process.env.BACKUP_STORAGE_MODE = 'remote';
      await expect(createBackup(options)).rejects.toThrow('requires');
      process.env.BACKUP_STORAGE_POLICY = join(temp, 'missing-remote-policy');
      await expect(createBackup(options)).rejects.toThrow();
      expect(await readdir(destination)).toEqual(before);
      expect(
        (await source`select value from host.settings where key='lastBackup'`)[0].value,
      ).toEqual(last.value);
      expect(
        (await source`select value from host.settings where key='backupAttempt'`)[0].value.state,
      ).toBe('failed');
    } finally {
      if (mode === undefined) delete process.env.BACKUP_STORAGE_MODE;
      else process.env.BACKUP_STORAGE_MODE = mode;
      if (policy === undefined) delete process.env.BACKUP_STORAGE_POLICY;
      else process.env.BACKUP_STORAGE_POLICY = policy;
    }
  }, 120_000);

  it('rejects unsupported, truncated and corrupted backup envelopes', async () => {
    const bytes = await readFile(file);
    expect(bytes.subarray(0, BACKUP_MAGIC.length)).toEqual(BACKUP_MAGIC);
    const invalidFile = join(temp, 'invalid.fgr');
    const invalidHeader = Buffer.from(bytes);
    invalidHeader[0] ^= 1;
    await writeFile(invalidFile, invalidHeader);
    await expect(verifyBackup(invalidFile, keyFile, encryptionKey)).rejects.toThrow(
      'Unsupported backup format',
    );
    await writeFile(invalidFile, bytes.subarray(0, BACKUP_MAGIC.length + 12 + 16));
    await expect(verifyBackup(invalidFile, keyFile, encryptionKey)).rejects.toThrow('truncated');
    const corrupted = Buffer.from(bytes);
    corrupted[corrupted.length - 1] ^= 1;
    await writeFile(invalidFile, corrupted);
    await expect(verifyBackup(invalidFile, keyFile, encryptionKey)).rejects.toThrow(
      'authentication failed',
    );
  });

  it('requires confirmation before opening a database or overwriting code', async () => {
    await expect(
      restoreBackup({
        file,
        keyFile,
        encryptionKey,
        databaseUrl: 'not-a-database-url',
        sourceDirectory: restoredSource,
        confirmReplace: false,
      }),
    ).rejects.toThrow('--confirm-replace');
    await expect(
      restoreBackup({
        file,
        keyFile,
        encryptionKey,
        databaseUrl: targetUrl,
        sourceDirectory: restoredSource,
        confirmReplace: true,
      }),
    ).rejects.toThrow('already exists');
    await expect(
      restoreBackup({
        file,
        keyFile,
        encryptionKey,
        databaseUrl: withDatabase('postgres'),
        sourceDirectory: join(temp, 'unsafe'),
        confirmReplace: true,
      }),
    ).rejects.toThrow('administrative');
  });

  // Each attempt authenticates the complete archive. Keep independent refusal
  // cases on separate test deadlines.
  const expectRestoreRefusal = async (directory: string, reason: string) => {
    await expect(
      restoreBackup({
        file,
        keyFile,
        encryptionKey,
        databaseUrl: targetUrl,
        sourceDirectory: join(temp, directory),
        confirmReplace: true,
      }),
    ).rejects.toThrow(reason);
    expect(
      (await target`select value from host.settings where key='operations-fixture'`)[0].value
        .privateText,
    ).toBe('synthetic-private-operations-fixture');
  };

  it('refuses an active instance before any restore', async () => {
    await target`update host.settings set value='false'::jsonb where key='maintenance'`;
    try {
      await expectRestoreRefusal('active', 'maintenance');
    } finally {
      await target`update host.settings set value='true'::jsonb where key='maintenance'`;
    }
  });

  it('refuses extra target tables before any restore', async () => {
    await target`create table host.unexpected (id integer)`;
    try {
      await expectRestoreRefusal('extra', 'not represented');
    } finally {
      await target`drop table if exists host.unexpected`;
    }
  });

  it('fails closed for missing, wrong, exposed or tampered keys and archives', async () => {
    await expect(verifyBackup(file, join(temp, 'missing-key'), encryptionKey)).rejects.toThrow();
    const wrong = join(temp, 'wrong-key');
    await writeFile(wrong, randomBytes(32).toString('base64'), { mode: 0o600 });
    await expect(verifyBackup(file, wrong, encryptionKey)).rejects.toThrow('authentication failed');
    await chmod(wrong, 0o644);
    await expect(loadBackupKey(wrong)).rejects.toThrow('0600');
    await expect(verifyBackup(file, keyFile, randomBytes(32).toString('base64'))).rejects.toThrow(
      'ENCRYPTION_KEY does not match',
    );
    const bytes = await readFile(file);
    bytes[Math.floor(bytes.length / 2)] ^= 1;
    const tampered = join(temp, 'tampered.fgr');
    await writeFile(tampered, bytes);
    await expect(
      restoreBackup({
        file: tampered,
        keyFile,
        encryptionKey,
        databaseUrl: targetUrl,
        sourceDirectory: join(temp, 'tampered-source'),
        confirmReplace: true,
      }),
    ).rejects.toThrow('authentication failed');
    expect(await stat(join(temp, 'tampered-source')).catch(() => null)).toBeNull();
    expect(
      (await target`select value from host.settings where key='operations-fixture'`)[0].value
        .privateText,
    ).toBe('synthetic-private-operations-fixture');
  });

  it('authenticates image identity and refuses a source snapshot that drifted from its image', async () => {
    const built = await releaseMetadata(restoredSource, 'c'.repeat(40));
    await writeFile(join(restoredSource, '.athlete-panel-release.json'), JSON.stringify(built));
    const identity = {
      imageId: 'sha256:' + 'a'.repeat(64),
      registryRef: 'ghcr.io/example/athlete-panel@sha256:' + 'b'.repeat(64),
      sourceDigest: built.sourceDigest,
      version: built.version,
      commit: built.commit,
      kind: 'registry',
    };
    const previous = process.env.ATHLETE_PANEL_RELEASE_IDENTITY;
    const readme = join(restoredSource, 'README.md'),
      original = await readFile(readme, 'utf8');
    try {
      process.env.ATHLETE_PANEL_RELEASE_IDENTITY = JSON.stringify(identity);
      const options = {
        databaseUrl: sourceUrl,
        keyFile,
        encryptionKey,
        destination: join(temp, 'image-backups'),
        root: restoredSource,
      };
      const backup = await createBackup(options);
      const verified = await verifyBackup(backup.file, keyFile, encryptionKey);
      try {
        expect(verified.metadata.release).toEqual(identity);
      } finally {
        await verified.cleanup();
      }
      await writeFile(readme, original + '\nsynthetic-source-drift\n');
      await expect(createBackup(options)).rejects.toThrow('Backup source differs');
      expect(
        (await readdir(options.destination)).filter((name) => name.endsWith('.fgr')),
      ).toHaveLength(1);
    } finally {
      await writeFile(readme, original);
      if (previous === undefined) delete process.env.ATHLETE_PANEL_RELEASE_IDENTITY;
      else process.env.ATHLETE_PANEL_RELEASE_IDENTITY = previous;
    }
  }, 120_000);

  it('rejects a source composition or applied migration changed since installation', async () => {
    const lastSuccessfulBackup = (
      await source`select value from host.settings where key='lastBackup'`
    )[0].value;
    const compositionPath = join(restoredSource, 'instance/composition.json');
    const original = await readFile(compositionPath, 'utf8');
    const composition = JSON.parse(original);
    composition.plugins.at(-1).enabled = !composition.plugins.at(-1).enabled;
    await writeFile(compositionPath, JSON.stringify(composition));
    const options = {
      databaseUrl: sourceUrl,
      keyFile,
      encryptionKey,
      destination: join(temp, 'mismatched'),
      root: restoredSource,
    };
    await expect(createBackup(options)).rejects.toThrow('Source composition differs');
    await writeFile(compositionPath, original);
    await writeFile(
      join(restoredSource, 'packages/host/migrations/001-host.sql'),
      '-- synthetic changed migration',
    );
    await expect(createBackup(options)).rejects.toThrow('Source does not match');
    expect(await stat(join(temp, 'mismatched')).catch(() => null)).toBeNull();
    expect(
      (await source`select value from host.settings where key='backupAttempt'`)[0].value.state,
    ).toBe('failed');
    expect((await source`select value from host.settings where key='lastBackup'`)[0].value).toEqual(
      lastSuccessfulBackup,
    );
  }, 120_000);

  it('retains seven daily and four weekly recovery points without pruning manual archives', async () => {
    const destination = join(temp, 'retention');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(destination);
    const names: string[] = [];
    for (let age = 0; age < 45; age++) {
      const date = new Date(Date.UTC(2026, 9, 24 - age, 3));
      const name = `athlete-panel-daily-${date.toISOString().replaceAll(':', '-')}-${randomUUID()}.fgr`;
      names.push(name);
      await writeFile(join(destination, name), 'fixture');
    }
    await writeFile(join(destination, 'athlete-panel-manual-keep.fgr'), 'manual');
    await writeFile(join(destination, 'unknown.fgr'), 'unknown');
    const removed = await pruneDailyBackups(destination),
      remaining = await readdir(destination);
    expect(removed).toBeGreaterThan(30);
    expect(remaining).toEqual(
      expect.arrayContaining([
        ...names.slice(0, 7),
        'athlete-panel-manual-keep.fgr',
        'unknown.fgr',
      ]),
    );
    expect(remaining.filter((name) => /^athlete-panel-daily-/.test(name))).toHaveLength(9);
    expect(await pruneDailyBackups(destination)).toBe(0);
  });

  it('keeps an authenticated backup successful when retention fails and retries cleanup next time', async () => {
    const destination = join(temp, 'retention-failure');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(destination);
    const blockers: string[] = [];
    // A directory with an old archive name makes unlink fail on every platform.
    for (let day = 1; day <= 10; day++) {
      const name = `athlete-panel-daily-2020-01-${String(day).padStart(2, '0')}T03-00-00.000Z-${randomUUID()}.fgr`;
      blockers.push(join(destination, name));
      await mkdir(blockers.at(-1)!);
    }
    const options = {
      databaseUrl: sourceUrl,
      keyFile,
      encryptionKey,
      destination,
      root: resolve('.'),
      kind: 'daily' as const,
    };
    const result = await createBackup(options);
    expect(result.retention).toBe('failed');
    const verified = await verifyBackup(result.file, keyFile, encryptionKey);
    await verified.cleanup();
    expect(
      (await source`select value from host.settings where key='backupAttempt'`)[0].value,
    ).toMatchObject({ state: 'succeeded', retention: 'failed' });
    expect(
      (await source`select value from host.settings where key='lastBackup'`)[0].value.file,
    ).toBe(result.file.split('/').at(-1));
    for (const blocker of blockers) await rm(blocker, { recursive: true });
    expect((await createBackup(options)).retention).toBe('succeeded');
    expect(
      (await source`select value from host.settings where key='backupAttempt'`)[0].value,
    ).toMatchObject({ state: 'succeeded', retention: 'succeeded' });
  }, 120_000);

  it('serializes simultaneous backup creation and retention before publishing attempt status', async () => {
    const destination = join(temp, 'simultaneous');
    const before = (await source`select value from host.settings where key='backupAttempt'`)[0]
      .value;
    let unlock!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const holder = source.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(736147003)`;
      locked();
      await release;
    });
    await ready;
    const options = {
      databaseUrl: sourceUrl,
      keyFile,
      encryptionKey,
      destination,
      root: resolve('.'),
      kind: 'daily' as const,
    };
    const attempts = [createBackup(options), createBackup(options)];
    try {
      await vi.waitFor(async () => {
        const [row] =
          await admin`select count(*)::int as count from pg_locks where locktype='advisory' and objid=736147003 and not granted and database=(select oid from pg_database where datname=${sourceName})`;
        expect(row.count).toBe(2);
      });
      expect(await stat(destination).catch(() => null)).toBeNull();
      const observer = postgres(sourceUrl, { max: 1, onnotice: () => {} });
      try {
        expect(
          (await observer`select value from host.settings where key='backupAttempt'`)[0].value,
        ).toEqual(before);
      } finally {
        await observer.end();
      }
    } finally {
      unlock();
      await holder;
      await Promise.all(attempts);
    }
    const names = await readdir(destination);
    expect(names.filter((name) => name.endsWith('.fgr'))).toHaveLength(1);
    expect(names.some((name) => name.endsWith('.partial'))).toBe(false);
    expect(
      (await source`select value from host.settings where key='backupAttempt'`)[0].value.state,
    ).toBe('succeeded');
  }, 120_000);

  const startBackup = async (
    caseName: string,
    command: string[],
    pgDumpScript: string,
    stallVerificationAt = '',
    stallStagingRemoval = false,
  ) => {
    const fakePgBinDirectory = join(temp, `${caseName}-pg-bin`);
    const stagingTmpDirectory = join(temp, `${caseName}-staging-tmp`);
    const destination = join(temp, `${caseName}-backups`);
    const verificationStartedFile = join(temp, `${caseName}-verification-started`);
    const stallVerificationHook = join(temp, 'stall-verification.mjs');
    await mkdir(fakePgBinDirectory, { recursive: true });
    await mkdir(stagingTmpDirectory);
    await writeFile(join(fakePgBinDirectory, 'pg_dump'), pgDumpScript, { mode: 0o700 });
    await writeFile(
      stallVerificationHook,
      `import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
import { PassThrough } from 'node:stream';
const isArchive = (path) => String(path).endsWith('archive.stream');
const started = () => fs.writeFileSync(process.env.VERIFICATION_STARTED_FILE, '');
const { createReadStream } = fs;
const { open, rm } = fsPromises;
if (process.env.STALL_VERIFICATION_AT === 'read_archive')
  fs.createReadStream = (path, options) => {
    if (!isArchive(path)) return createReadStream(path, options);
    started();
    return new PassThrough();
  };
if (process.env.STALL_VERIFICATION_AT === 'open_archive')
  fsPromises.open = async (path, ...rest) => {
    if (isArchive(path)) {
      started();
      await new Promise((resolve) => setTimeout(resolve, 60000));
    }
    return open(path, ...rest);
  };
if (process.env.STALL_STAGING_REMOVAL === 'true')
  fsPromises.rm = async (path, ...rest) => {
    if (basename(String(path)).startsWith('athlete-panel-backup-'))
      await new Promise((resolve) => setTimeout(resolve, 60000));
    return rm(path, ...rest);
  };
syncBuiltinESMExports();
`,
    );
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--import', pathToFileURL(stallVerificationHook).href, ...command],
      {
        env: {
          ...process.env,
          DATABASE_URL: sourceUrl,
          BACKUP_KEY_FILE: keyFile,
          ENCRYPTION_KEY: encryptionKey,
          BACKUP_DESTINATION: destination,
          PG_BIN_DIR: fakePgBinDirectory,
          TMPDIR: stagingTmpDirectory,
          STALL_VERIFICATION_AT: stallVerificationAt,
          STALL_STAGING_REMOVAL: String(stallStagingRemoval),
          VERIFICATION_STARTED_FILE: verificationStartedFile,
        },
        stdio: 'ignore',
      },
    );
    const childExitCode = new Promise((done) => child.once('exit', (code) => done(code)));
    const leftoverFiles = async () => [
      ...(await readdir(stagingTmpDirectory)).filter((name) => name.startsWith('athlete-panel-')),
      ...(await readdir(destination).catch(() => [])),
    ];
    return { child, childExitCode, stagingTmpDirectory, verificationStartedFile, leftoverFiles };
  };
  const quickPgDumpScript =
    '#!/bin/sh\nfor last; do :; done\necho synthetic-unencrypted-dump > "$last"\n';

  it.each([
    { kind: 'manual', command: ['scripts/backup.ts'], exitCode: 143 },
    { kind: 'daily', command: ['scripts/operations.ts', 'backup-loop'], exitCode: 0 },
  ])(
    'stops pg_dump, records a failed attempt and deletes the unencrypted dump on SIGTERM ($kind)',
    async ({ kind, command, exitCode }) => {
      const pidFile = join(temp, `${kind}-pg_dump.pid`);
      const backup = await startBackup(
        `${kind}-pg-dump`,
        command,
        `#!/bin/sh\necho $$ > '${pidFile}'\nfor last; do :; done\necho synthetic-unencrypted-dump > "$last"\nexec sleep 30\n`,
      );
      const hasDumpFile = async () => {
        for (const stage of await readdir(backup.stagingTmpDirectory))
          if (
            await stat(join(backup.stagingTmpDirectory, stage, 'database.dump')).catch(() => null)
          )
            return true;
        return false;
      };
      await vi.waitFor(async () => expect(await hasDumpFile()).toBe(true), { timeout: 20000 });
      const pgDumpPid = Number(await readFile(pidFile, 'utf8'));
      backup.child.kill('SIGTERM');
      expect(await backup.childExitCode).toBe(exitCode);
      expect(() => process.kill(pgDumpPid, 0)).toThrow();
      expect(await backup.leftoverFiles()).toEqual([]);
      const [attempt] = await source`select value from host.settings where key='backupAttempt'`;
      expect(attempt.value.state).toBe('failed');
    },
    30000,
  );

  it.each([
    { kind: 'manual', command: ['scripts/backup.ts'], exitCode: 143 },
    { kind: 'daily', command: ['scripts/operations.ts', 'backup-loop'], exitCode: 0 },
  ])(
    'stops verification, records a failed attempt and deletes both staging directories on SIGTERM ($kind)',
    async ({ kind, command, exitCode }) => {
      const backup = await startBackup(
        `${kind}-verification`,
        command,
        quickPgDumpScript,
        'read_archive',
      );
      await vi.waitFor(
        async () => expect(await stat(backup.verificationStartedFile)).toBeTruthy(),
        {
          timeout: 20000,
        },
      );
      backup.child.kill('SIGTERM');
      expect(await backup.childExitCode).toBe(exitCode);
      expect(await backup.leftoverFiles()).toEqual([]);
      const [attempt] = await source`select value from host.settings where key='backupAttempt'`;
      expect(attempt.value.state).toBe('failed');
    },
    30000,
  );

  const verifyCommand = () => ['scripts/verify-backup.ts', file];
  const restoreCommand = (caseName: string) => [
    'scripts/restore.ts',
    file,
    '--confirm-replace',
    '--source-dir',
    join(temp, `${caseName}-restored-source`),
  ];

  it.each([
    { tool: 'verify-backup', signal: 'SIGINT', exitCode: 130 },
    { tool: 'verify-backup', signal: 'SIGTERM', exitCode: 143 },
    { tool: 'restore', signal: 'SIGINT', exitCode: 130 },
    { tool: 'restore', signal: 'SIGTERM', exitCode: 143 },
  ] as const)(
    'deletes the decrypted staging directory when $tool stops on $signal',
    async ({ tool, signal, exitCode }) => {
      const caseName = `${tool}-${signal}`;
      const stopped = await startBackup(
        caseName,
        tool === 'restore' ? restoreCommand(caseName) : verifyCommand(),
        quickPgDumpScript,
        'open_archive',
      );
      await vi.waitFor(
        async () => expect(await stat(stopped.verificationStartedFile)).toBeTruthy(),
        { timeout: 20000 },
      );
      expect(await stopped.leftoverFiles()).toEqual([
        expect.stringMatching(/^athlete-panel-restore-/),
      ]);
      stopped.child.kill(signal);
      expect(await stopped.childExitCode).toBe(exitCode);
      expect(await stopped.leftoverFiles()).toEqual([]);
    },
    30000,
  );

  it('deletes the decrypted staging directory when verify-backup completes', async () => {
    const completed = await startBackup('verify-completes', verifyCommand(), quickPgDumpScript);
    expect(await completed.childExitCode).toBe(0);
    expect(await completed.leftoverFiles()).toEqual([]);
  }, 30000);

  it('deletes both staging directories when the manual backup is forced to exit after 10 s', async () => {
    const backup = await startBackup(
      'forced-exit',
      ['scripts/backup.ts'],
      quickPgDumpScript,
      'open_archive',
    );
    await vi.waitFor(async () => expect(await stat(backup.verificationStartedFile)).toBeTruthy(), {
      timeout: 20000,
    });
    backup.child.kill('SIGTERM');
    expect(await backup.childExitCode).toBe(143);
    expect(await backup.leftoverFiles()).toEqual([]);
  }, 40000);

  it('deletes both staging directories when the cancelled backup is forced to exit after 10 s during slow cleanup', async () => {
    const backup = await startBackup(
      'slow-cleanup',
      ['scripts/backup.ts'],
      quickPgDumpScript,
      'read_archive',
      true,
    );
    await vi.waitFor(async () => expect(await stat(backup.verificationStartedFile)).toBeTruthy(), {
      timeout: 20000,
    });
    backup.child.kill('SIGTERM');
    expect(await backup.childExitCode).toBe(143);
    expect(await backup.leftoverFiles()).toEqual([]);
  }, 40000);

  it('schedules daily backups in UTC across date boundaries', () => {
    expect(nextBackupTime(new Date('2026-10-24T02:59:59Z')).toISOString()).toBe(
      '2026-10-24T03:00:00.000Z',
    );
    expect(nextBackupTime(new Date('2026-12-31T03:00:00Z')).toISOString()).toBe(
      '2027-01-01T03:00:00.000Z',
    );
    expect(() => nextBackupTime(new Date(), 24)).toThrow();
  });
});
