import { pairAgent } from '../support/agent-pair';
import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import postgres from 'postgres';
import { execFileSync, spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registry, schemaSignature } from '../../instance/registry.metadata';
import { emptyWorkspace } from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { boundedContext } from '../../plugins/agent-bridge/proposal-validation';
import { applyCommands } from '../../plugins/training/public/server';
import { agentCommandsSchema } from '../../packages/contracts/src';
import { closeDatabase, connection, readSnapshot } from '../../packages/host/src/db';
import { claimJob } from '../../packages/host/src/jobs';
import { migrate } from '../../packages/host/src/migrations';
import { checkSchema } from '../../packages/host/src/schema';
import {
  readRuntimePluginEnabled,
  pluginStatus,
  setPluginActivation,
} from '../../packages/host/src/plugins';
import { hostMigrationFiles } from '../../packages/host/src/migration-files';
import {
  applyProposal,
  contextForToken,
  proposalDetails,
  reviewProposal,
} from '../../plugins/agent-bridge/service';
import { readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import { readHistory } from '../../plugins/agent-bridge/history';
import { syntheticDay } from '../fixtures/historical';
import { provisionApplicationRole } from '../../packages/host/src/database-access';
import mainMigrations from '../fixtures/main-migrations.json';

const suppliedUrl = isolatedDatabaseUrl();
const base = new URL(suppliedUrl);
const admin = postgres(suppliedUrl, { max: 1, onnotice: () => {} });
const originalDatabaseUrl = process.env.DATABASE_URL;
const migrationFiles = [
  ...hostMigrationFiles,
  ...registry
    .filter((entry) => entry.enabled)
    .flatMap((entry) => entry.manifest.migrations.map((file) => `${entry.path}/${file}`)),
];
let root: string, databaseName: string;

describe('transactional migration and source lifecycle', () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'athlete-panel-lifecycle-'));
    await chmod(root, 0o700);
    for (const file of [
      ...new Set([
        ...migrationFiles,
        ...mainMigrations.files,
        ...registry.flatMap((e) => e.manifest.migrations.map((m) => e.path + '/' + m)),
      ]),
    ]) {
      await mkdir(dirname(join(root, file)), { recursive: true, mode: 0o700 });
      await writeFile(join(root, file), await readFile(resolve(file)), { mode: 0o600 });
    }
  });
  beforeEach(async () => {
    await closeDatabase();
    databaseName = `athlete-panel_lifecycle_${randomUUID().replaceAll('-', '')}_test`;
    await admin.unsafe(`create database "${databaseName}"`);
    const url = new URL(base);
    url.pathname = `/${databaseName}`;
    process.env.DATABASE_URL = url.toString();
  });
  afterEach(async () => {
    await closeDatabase();
    if (databaseName) await admin.unsafe(`drop database if exists "${databaseName}" with (force)`);
  });
  afterAll(async () => {
    await admin.end();
    if (root) await rm(root, { recursive: true, force: true });
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('rolls back every schema and migration journal entry when a late migration fails', async () => {
    const last = join(root, migrationFiles.at(-1)!);
    const original = await readFile(last, 'utf8');
    try {
      await writeFile(last, `${original}\nselect * from lifecycle_deliberate_failure;\n`);
      await expect(migrate(root)).rejects.toThrow(
        `Migration checksum mismatch: ${migrationFiles.at(-1)}`,
      );
      expect(
        await connection()`select schema_name from information_schema.schemata where schema_name in ('host','athlete','training','activity_records','garmin')`,
      ).toHaveLength(0);
    } finally {
      await writeFile(last, original);
    }
    await migrate(root);
    await expect(checkSchema()).resolves.toBeUndefined();
    expect(await connection()`select name from host.migrations`).toHaveLength(
      migrationFiles.length,
    );
  });

  it('lists COROS without installing its schema until the manager processes an owner request', async () => {
    const schema = () =>
      connection()`select 1 from information_schema.schemata where schema_name='coros'`;
    const coros = async () => (await pluginStatus()).find((plugin) => plugin.id === 'coros');
    await migrate(root);
    expect(await coros()).toMatchObject({ enabled: false, pending: false });
    expect(await schema()).toHaveLength(0);
    await setPluginActivation({ id: 'coros', enabled: true });
    await migrate(root);
    expect(await coros()).toMatchObject({ enabled: false, desiredEnabled: true, pending: true });
    expect(await schema()).toHaveLength(0);
  });

  it('refuses an incompatible schema signature or composition until the installed values match', async () => {
    await migrate(root);
    const [installed] = await connection()`select value from host.settings where key='composition'`;
    await connection()`update host.settings set value='"another-artifact"'::jsonb where key='schemaSignature'`;
    await expect(checkSchema()).rejects.toThrow('not supported');
    await connection()`update host.settings set value=${connection().json(schemaSignature)} where key='schemaSignature'`;
    await connection()`update host.settings set value='[]'::jsonb where key='composition'`;
    await expect(checkSchema()).rejects.toThrow('composition/schema differs');
    await connection()`update host.settings set value=${connection().json(installed.value)} where key='composition'`;
    await expect(checkSchema()).resolves.toBeUndefined();
  });

  it.each([
    ['printable-training-week', '1.0.0', false],
    ['printable-training-week', '1.0.0', true],
    ['cycling-zwo-export', '0.1.0', false],
    ['cycling-zwo-export', '0.1.0', true],
  ] as const)(
    'carries forward deployed %s state %s and its outstanding request',
    async (id, previousVersion, deployed) => {
      await migrate(root);
      const sql = connection();
      await sql`delete from host.plugin_activation`;
      const legacy = registry.map((e) => ({
        id: e.manifest.id,
        version: e.manifest.id === id ? previousVersion : e.manifest.version,
        enabled: e.manifest.id === id ? deployed : e.manifest.id === 'garmin' || e.enabled,
      }));
      await sql`update host.settings set value=${sql.json(legacy)} where key='composition'`;
      await sql`delete from host.settings where key='livePlugins'`;
      await sql`update host.settings set value=${sql.json({ [id]: !deployed, garmin: false })} where key='desiredPlugins'`;
      await migrate(root);
      const status = async () => (await pluginStatus()).find((p) => p.id === id);
      expect(await status()).toMatchObject({
        enabled: deployed,
        desiredEnabled: !deployed,
        pending: true,
      });
      expect(await readRuntimePluginEnabled(id)).toBe(deployed);
      const [artifact] = await sql`select value from host.settings where key='composition'`;
      expect(artifact.value).toContainEqual({
        id,
        enabled: true,
        defaultEnabled: false,
        version: registry.find((entry) => entry.manifest.id === id)!.manifest.version,
      });
      // Applying or withdrawing the legacy request is an explicit choice.
      await setPluginActivation({ id, enabled: false });
      expect(await status()).toMatchObject({
        enabled: false,
        desiredEnabled: false,
        pending: false,
      });
      expect(await readRuntimePluginEnabled(id)).toBe(false);
      await setPluginActivation({ id, enabled: true });
      expect(await readRuntimePluginEnabled(id)).toBe(true);
      await closeDatabase();
      await checkSchema();
      await migrate(root);
      expect(await status()).toMatchObject({ enabled: true, pending: false });
      expect(await readRuntimePluginEnabled(id)).toBe(true);
      expect((await pluginStatus()).find((p) => p.id === 'garmin')).toMatchObject({
        enabled: true,
        desiredEnabled: false,
        pending: true,
      });
      await expect(setPluginActivation({ id: 'garmin', enabled: true })).resolves.toMatchObject({
        pending: false,
      });
      await expect(setPluginActivation({ id: 'training', enabled: false })).rejects.toMatchObject({
        code: 'invalid_plugin_change',
      });
      await expect(
        setPluginActivation({ id: 'missing-page', enabled: true }),
      ).rejects.toMatchObject({ status: 404 });
    },
  );

  it('removes unchanged choices from a legacy full snapshot when the new release changes a default', async () => {
    await migrate(root);
    const sql = connection();
    await sql`delete from host.plugin_activation`;
    const previous = registry.map(({ manifest, enabled }) => ({
      id: manifest.id,
      version: manifest.version,
      enabled: manifest.id === 'apple-health' || enabled,
    }));
    const snapshot = Object.fromEntries(previous.map(({ id, enabled }) => [id, enabled]));
    snapshot['apple-health'] = false; // The owner's only request.
    await sql`update host.settings set value=${sql.json(previous)} where key='composition'`;
    await sql`update host.settings set value=${sql.json(snapshot)} where key='desiredPlugins'`;
    await sql`delete from host.settings where key in ('livePlugins','stagedPlugins')`;

    await migrate(root);

    const [desired] = await sql`select value from host.settings where key='desiredPlugins'`;
    expect(desired.value).toEqual({});
    expect((await pluginStatus()).find((p) => p.id === 'apple-health')).toMatchObject({
      enabled: true,
      desiredEnabled: false,
      managed: { phase: 'review' },
    });
    expect((await pluginStatus()).find((p) => p.id === 'garmin')).toMatchObject({
      enabled: false,
      pending: false,
    });
  });

  it('stages deployment requests separately from live settings and records withdrawals and revisions', async () => {
    await migrate(root);
    const print = { id: 'printable-training-week', enabled: true };
    const health = (enabled: boolean) => setPluginActivation({ id: 'health', enabled });
    const healthStatus = async () => (await pluginStatus()).find((p) => p.id === 'health');
    await Promise.all([setPluginActivation(print), health(false)]);
    await health(true);
    expect(await healthStatus()).toMatchObject({
      enabled: true,
      pending: false,
      stagedEnabled: null,
    });
    const file = join(root, 'instance/composition.json');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await readFile('instance/composition.json'));
    const stage = () =>
      spawnSync(
        process.execPath,
        ['--import', import.meta.resolve('tsx'), resolve('scripts/plugins.ts'), 'stage'],
        { cwd: root, encoding: 'utf8' },
      );
    expect(stage().stderr).toContain('No deployment requests to stage');
    await health(false);
    // Drop a legacy live request into the saved selection. Staging must ignore it.
    await connection()`update host.settings set value=value || '{"printable-training-week":true}' where key='desiredPlugins'`;
    expect(stage().status).toBe(0);
    const selection = async () => JSON.parse(await readFile(file, 'utf8')).plugins;
    expect(await selection()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'plugins/health', enabled: false }),
        expect.objectContaining({
          path: 'personal-plugins/printable-training-week',
          enabled: false,
        }),
      ]),
    );
    expect(await healthStatus()).toMatchObject({
      enabled: true,
      desiredEnabled: false,
      stagedEnabled: false,
    });
    await health(true);
    expect(await healthStatus()).toMatchObject({
      pending: true,
      desiredEnabled: true,
      stagedEnabled: false,
    });
    expect(stage().status).toBe(0);
    expect(await selection()).toContainEqual(
      expect.objectContaining({ path: 'plugins/health', enabled: true }),
    );
    expect(await healthStatus()).toMatchObject({ pending: false, stagedEnabled: null });
    expect((await pluginStatus()).find((p) => p.id === print.id)?.enabled).toBe(true);
    await checkSchema();
  });

  it('clears deployed staging records and keeps a newer request when the candidate migrates', async () => {
    await migrate(root);
    const candidate = await mkdtemp(join(root, 'candidate-'));
    for (const dir of ['instance', 'scripts', 'packages']) {
      await cp(dir, join(candidate, dir), {
        recursive: true,
        filter: (source) => basename(source) !== 'node_modules',
      });
    }
    for (const path of [
      'plugins',
      'personal-plugins',
      'node_modules',
      'package.json',
      'tsconfig.json',
    ])
      await symlink(resolve(path), join(candidate, path));
    const run = (script: string, ...args: string[]) =>
      execFileSync(
        process.execPath,
        ['--import', import.meta.resolve('tsx'), join(candidate, 'scripts', script), ...args],
        {
          cwd: candidate,
          env: { ...process.env, ADMIN_DATABASE_URL: process.env.DATABASE_URL },
        },
      );

    await setPluginActivation({ id: 'health', enabled: false });
    // Cycling power contributes its section to Charts, so it goes with it.
    await setPluginActivation({ id: 'cycling-power', enabled: false });
    await setPluginActivation({ id: 'charts', enabled: false });
    // A residual request from an older release must never disable a foundation.
    await connection()`update host.settings set value=value || '{"agent-bridge":false}' where key='desiredPlugins'`;
    run('plugins.ts', 'stage');
    const [requests] =
      await connection()`select value from host.settings where key='desiredPlugins'`;
    expect(requests.value).not.toHaveProperty('agent-bridge');
    await setPluginActivation({ id: 'charts', enabled: true });
    run('registry.ts');
    run('migrate.ts');

    const sql = connection();
    const [installed] = await sql`select value from host.settings where key='composition'`;
    expect(installed.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'agent-bridge', enabled: true }),
        expect.objectContaining({ id: 'health', enabled: false }),
        expect.objectContaining({ id: 'charts', enabled: false }),
        expect.objectContaining({ id: 'cycling-power', enabled: false }),
      ]),
    );
    expect(
      await sql`select key,value from host.settings where key in ('desiredPlugins','stagedPlugins') order by key`,
    ).toEqual([
      { key: 'desiredPlugins', value: { charts: true } },
      { key: 'stagedPlugins', value: {} },
    ]);
  });

  it('upgrades the main schema and retires credentials without rewriting records or proposal snapshots', async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const sql = connection();
    await sql`create schema host`;
    await sql`create table host.migrations(plugin_id text not null,name text not null,checksum text not null,applied_at timestamptz not null default now(),primary key(plugin_id,name))`;
    const baseline = mainMigrations.files;

    const retirement = 'plugins/agent-bridge/migrations/011-retire-previous-connections.sql';
    expect(baseline).toContain('plugins/agent-bridge/migrations/001-connections.sql');
    expect(baseline).not.toContain(retirement);
    for (const file of baseline) {
      const body = await readFile(file, 'utf8');
      await sql.unsafe(body);
      const pluginId = file.startsWith('packages/host/') ? 'host' : file.split('/')[1]!;
      await sql`insert into host.migrations(plugin_id,name,checksum) values(${pluginId},${file},${createHash('sha256').update(body).digest('hex')})`;
    }
    const composition = registry
      .filter((e) => !['coros', 'igpsport'].includes(e.manifest.id))
      .map((e) => ({
        id: e.manifest.id,
        version: e.version,
        enabled: e.enabled || e.manifest.id === 'garmin',
      }));
    await sql`insert into host.settings(key,value) values('composition',${sql.json(composition)})`;
    const activity = syntheticDay('2024-01-02', 0).activities[0]!;
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${activity.id},1,${sql.json(activity)})`;
    await sql`insert into garmin.coverage(stream,start_date,end_date,status,scan_state,scanned_at) values('activities','2024-01-01','2024-01-31','complete','scanned',now())`;
    const access = { token: randomUUID(), grant: { id: randomUUID() } };
    // Seed the pre-upgrade v2 proposal on its own schema, before planning_reads exists.
    const scope = { from: '2024-01-01', to: '2024-03-31', includeNotes: false };
    await sql`insert into host.grants(id,label,token_hash,scope,expires_at)
      values(${access.grant.id},'Pre-upgrade access',${digest(access.token)},${sql.json(scope)},now()+interval '1 hour')`;
    // The historical schema predates the activity projection. Build its snapshot
    // from the single seeded record, then exercise the real reader after migration.
    const state = emptyWorkspace();
    state.activities.push(activity);
    const snapshotState = boundedContext(state, scope);
    const readDigest = digest(canonical(snapshotState));
    const summary = 'Pending before upgrade';
    const commands = agentCommandsSchema.parse([
      {
        action: 'plan.create',
        values: { id: randomUUID(), title: 'Synthetic pending plan', startDate: '2024-03-01' },
      },
    ]);
    const { changes } = applyCommands(state, commands, { actor: 'agent' });
    const proposal = {
      id: randomUUID(),
      digest: digest(canonical({ commands, changes, contextDigest: readDigest, summary })),
    };
    await sql`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest)
      values(${proposal.id},${access.grant.id},'pending',${summary},${sql.json(commands as never)},${sql.json(changes as never)},
        ${sql.json({ version: 2, scope, digest: readDigest, snapshot: snapshotState } as never)},${proposal.digest})`;
    const [snapshot] = await sql`select context from host.proposals where id=${proposal.id}`;
    expect(snapshot.context.version).toBe(2);
    const legacyId = randomUUID();
    await sql`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest)
      select ${legacyId},grant_id,status,summary,commands,changes,context-'version'-'snapshot',digest
      from host.proposals where id=${proposal.id}`;
    const journal = () => sql`select * from host.migrations order by name`;
    const before = {
      records: await sql`select * from activity_records.records`,
      grants: await sql`select * from host.grants`,
      proposals: await sql`select * from host.proposals order by id`,
      migrations: await journal(),
    };
    await migrate(root);
    expect(await sql`select * from activity_records.records`).toEqual(before.records);
    expect(await sql`select * from host.grants`).toEqual(
      before.grants.map((g) => ({ ...g, revoked: true })),
    );
    expect(await sql`select * from host.proposals order by id`).toEqual(
      before.proposals.map((row) => ({
        ...row,
        proposal_title: null,
        replaces: [],
        predecessors: [],
        superseded_by: null,
        decided_at: null,
      })),
    );
    const upgraded = await journal();
    expect(upgraded.filter((row) => baseline.includes(row.name))).toEqual(before.migrations);
    expect(upgraded.filter((row) => row.name === retirement)).toHaveLength(1);
    await expect(contextForToken(access.token)).rejects.toMatchObject({
      code: 'invalid_grant',
      status: 401,
    });
    await expect(readHistory(access.token, 'discover')).rejects.toMatchObject({ status: 401 });

    // Reusing the label and replaying startup must preserve only the fresh connection.
    const historyAccess = await pairAgent({ label: 'Pre-upgrade access', role: 'Analyse' });
    await migrate(root);
    expect(await journal()).toEqual(upgraded);
    const lists = await readSnapshot((tx) => readAgentWorkspaceLists(tx));
    expect(lists.grants.filter((g) => 'role' in g)).toMatchObject([
      { id: historyAccess.grant.id, role: 'Analyse', revoked: false },
    ]);
    expect(lists.grants.filter((g) => g.revoked)).toEqual([
      {
        id: access.grant.id,
        label: 'Pre-upgrade access',
        revoked: true,
        expiresAt: expect.any(String),
      },
    ]);
    expect(lists.proposals).toEqual([]);
    expect(lists.proposalInbox).toMatchObject({ expired: 2, nextExpiry: null });
    for (const id of [proposal.id, legacyId]) {
      const review = { id, digest: proposal.digest };
      expect(await proposalDetails({ id })).toMatchObject({
        status: 'expired',
        connectionEnded: true,
        summary,
        changes,
      });
      expect(await reviewProposal(review)).toMatchObject({
        applicability: 'revoked',
        conflicts: [{ code: 'invalid_grant', status: 403 }],
      });
      await expect(
        applyProposal({ ...review, idempotencyKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'invalid_grant', status: 403 });
    }
    expect(
      await sql`select id from host.proposals where status='pending' and decided_at is null`,
    ).toHaveLength(2);
    expect(await sql`select id from training.records where not deleted`).toEqual([]);
    const restarted = await readHistory(historyAccess.token, 'records', { category: 'activities' });
    expect(restarted.records).toMatchObject([{ date: '2024-01-02' }]);
    const currentVersion = (await sql`select revision from activity_records.history_version`)[0]!
      .revision;
    const role = `history_runtime_${randomUUID().replaceAll('-', '')}`;
    const password = randomUUID().replaceAll('-', '');
    let runtime: ReturnType<typeof postgres> | undefined;
    try {
      await provisionApplicationRole(sql, password, role);
      const target = new URL(process.env.DATABASE_URL!);
      target.username = role;
      target.password = password;
      runtime = postgres(target.href, { max: 1, onnotice: () => {} });
      await runtime`update activity_records.records set data=data`;
      expect((await sql`select revision from activity_records.history_version`)[0]!.revision).toBe(
        currentVersion,
      );
      await expect(
        readHistory(historyAccess.token, 'records', {
          ...restarted.query,
          reviewToken: restarted.reviewToken,
        }),
      ).resolves.toBeDefined();
      await runtime`update activity_records.records set revision=revision+1`;
      await expect(
        readHistory(historyAccess.token, 'records', {
          ...restarted.query,
          reviewToken: restarted.reviewToken,
        }),
      ).rejects.toMatchObject({ code: 'history_changed' });
    } finally {
      await runtime?.end();
      await sql`drop owned by ${sql(role)}`;
      await admin`drop role if exists ${admin(role)}`;
    }
    await expect(checkSchema()).resolves.toBeUndefined();
  });

  it('distinguishes a post-commit permission failure and safely retries the committed migration', async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, APP_DATABASE_PASSWORD: 'invalid-password' };
    delete env.ADMIN_DATABASE_URL;
    const failed = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      env,
      encoding: 'utf8',
    });
    expect(failed.status).toBe(2);
    expect(failed.stderr).toContain('Migrations committed');
    expect(failed.stderr).toContain('Use a dedicated runtime role');
    expect(failed.stderr).not.toContain('invalid-password');
    const before = await connection()`select name,checksum from host.migrations order by name`;
    expect(before.length).toBeGreaterThan(0);
    const retry = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      env: { ...env, APP_DATABASE_PASSWORD: 'a'.repeat(64) },
      encoding: 'utf8',
    });
    expect(retry.status).toBe(0);
    expect(await connection()`select name,checksum from host.migrations order by name`).toEqual(
      before,
    );
  });

  it('names the failing migration without the database values in the SQL error', async () => {
    const last = join(root, migrationFiles.at(-1)!);
    const original = await readFile(last, 'utf8');
    try {
      await writeFile(last, `${original}\nselect 'synthetic-private-value'::uuid;\n`);
      const failure = await migrate(root).catch((error: Error) => error.message);
      expect(failure).toBe(`Migration checksum mismatch: ${migrationFiles.at(-1)}`);
    } finally {
      await writeFile(last, original);
    }
  });

  it('names the migration whose checksum no longer matches', async () => {
    await migrate(root);
    const [first] = await connection()`select name from host.migrations order by name limit 1`;
    await connection()`update host.migrations set checksum=${'0'.repeat(64)} where name=${first.name}`;
    const failed = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      env: process.env,
      encoding: 'utf8',
    });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain(`checksum mismatch: ${first.name}`);
  });

  it.each(['localhost', '127.0.0.1'])(
    'names the refused address when %s accepts no database connection',
    (host) => {
      const failed = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
        env: { ...process.env, ADMIN_DATABASE_URL: `postgres://synthetic@${host}:1/athlete_panel` },
        encoding: 'utf8',
      });
      expect(failed.status).toBe(1);
      expect(failed.stderr.trim().split('\n').at(-1)).toContain('ECONNREFUSED 127.0.0.1:1');
    },
  );

  it('verifies retained migration files even after their plugin leaves the active composition', async () => {
    await migrate(root);
    const file = 'personal-plugins/retired-fixture/migrations/001.sql';
    const original = 'create schema retired_fixture;';
    await mkdir(dirname(join(root, file)), { recursive: true, mode: 0o700 });
    await writeFile(join(root, file), original, { mode: 0o600 });
    await connection().unsafe(original);
    await connection()`insert into host.migrations(plugin_id,name,checksum) values('retired-fixture',${file},${createHash('sha256').update(original).digest('hex')})`;
    const before = await connection()`select key,value from host.settings order by key`;
    await writeFile(join(root, file), `${original}\nselect 1;`);
    await expect(migrate(root)).rejects.toThrow('Retained migration checksum mismatch');
    expect(await connection()`select key,value from host.settings order by key`).toEqual(before);
    await writeFile(join(root, file), original);
    await migrate(root);
    expect(
      await connection()`select name from host.migrations where plugin_id='retired-fixture'`,
    ).toHaveLength(1);
    await rm(join(root, file));
    await expect(migrate(root)).rejects.toThrow();
  });

  it('clears unavailable-plugin leases without deleting checkpoints and resumes enabled retained work', async () => {
    await migrate(root);
    await seedProviders('garmin');
    const disabledId = randomUUID(),
      resumedId = randomUUID();
    const payload = { checkpoint: 'synthetic-retained-position', page: 42 };
    await connection()`insert into host.jobs(id,plugin_id,kind,status,payload,lease_owner,lease_until) values
      (${disabledId},'removed-personal-plugin','sync','running',${connection().json(payload)},'old-worker',now()+interval '1 hour'),
      (${resumedId},'garmin','garmin-history','disabled',${connection().json(payload)},null,null)`;
    const job = await claimJob('new-worker');
    expect(job).toMatchObject({ id: resumedId, payload, lease_owner: 'new-worker' });
    const [disabled] =
      await connection()`select status,payload,lease_owner,lease_until from host.jobs where id=${disabledId}`;
    expect(disabled).toEqual({ status: 'disabled', payload, lease_owner: null, lease_until: null });
  });
});
