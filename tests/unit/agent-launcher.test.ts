import { projectRole } from '../../plugins/agent-bridge/role-policy';
import { savedRole } from '../fixtures/agent-roles';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile, mkdtemp, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { GET as manifest } from '../../apps/web/app/agent-setup/manifest.json/route';
import * as plugins from '../../packages/host/src/plugins';
import { verifiedCommands } from '../../scripts/lib/agent-catalog';
import { agentCommandCatalog } from '../../packages/contracts/src/agent-operations';
import { operationContracts } from '../../packages/contracts/src/operations';

const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const key = () =>
  generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
const exec = promisify(execFile);

it('only accepts inert, bounded public JSON commands and excludes every owner action', () => {
  const setup = { origin: '', folder: '', id: '', version: '', inventory: '', protocol: 1 };
  const op = agentCommandCatalog()[0]!;
  for (const invalid of [
    { transport: 'shell' },
    { id: 'https://example.com' },
    { id: '../apply' },
    { url: 'http://example.com' },
    { limit: 262145 },
    { method: 'DELETE' },
    ...Object.keys(operationContracts['agent-bridge']).map((id) => ({ id })),
  ])
    expect(
      () => verifiedCommands({ ...setup, catalog: [{ ...op, ...invalid }] }),
      JSON.stringify(invalid),
    ).toThrow();
  expect(() => verifiedCommands({ ...setup, catalog: [op, op] })).toThrow();
});

async function checkout(root: string) {
  for (const path of [
    'scripts/build-agent.ts',
    'scripts/lib',
    'scripts/agent.ts',
    'scripts/agent-setup.md',
    'package.json',
    'packages/contracts/src',
    'instance/registry.metadata.ts',
    '.agents/skills',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
  ])
    await cp(resolve(path), join(root, path), { recursive: true });
  await cp(resolve('node_modules/zod'), join(root, 'node_modules/zod'), {
    recursive: true,
    dereference: true,
  });
  for (const name of ['tsx', 'esbuild'])
    await symlink(resolve('node_modules', name), join(root, 'node_modules', name), 'junction');
}
async function modify(root: string, path: string, change: (text: string) => string) {
  const file = join(root, path);
  const before = await readFile(file, 'utf8');
  const next = change(before);
  expect(next).not.toEqual(before);
  await writeFile(file, next);
}
const image = 'ghcr.io/example/test@sha256:' + '1'.repeat(64);
async function build(
  root: string,
  sequence: number,
  signing: ReturnType<typeof key>,
  next?: string,
) {
  const commit = String(sequence).padStart(40, '0');
  await exec(process.execPath, ['--import', 'tsx', 'scripts/build-agent.ts'], {
    cwd: root,
    env: { ...process.env, ATHLETE_PANEL_COMMIT: commit },
  });
  const dir = join(root, 'release-' + sequence);
  await cp(join(root, 'apps/web/public/agent-setup'), dir, { recursive: true });
  const raw = await readFile(join(dir, 'inventory.json'));
  const inventory = JSON.parse(raw.toString());
  const metadata = join(dir, 'metadata.json');
  await writeFile(
    metadata,
    JSON.stringify({ commit, version: inventory.version, sourceDigest: hash(raw) }),
  );
  await rm(join(dir, 'athlete-panel.mjs'));
  const id = execFileSync(
    process.execPath,
    ['scripts/sign-agent.mjs', dir, metadata, image, dir, String(sequence)],
    {
      input: signing.privateKey,
      env: { NODE_ENV: 'test', ATHLETE_PANEL_AGENT_NEXT_KEY: next },
      encoding: 'utf8',
    },
  ).trim();
  const manifest = JSON.parse(await readFile(join(dir, 'agent-manifest.json'), 'utf8'));
  return {
    dir,
    manifest,
    id,
    inventory: hash(raw),
    client: hash(await readFile(join(dir, 'client.mjs'))),
  };
}
type Release = Awaited<ReturnType<typeof build>>;
async function fixture(home: string, initial: Release, token: string) {
  const requests: string[] = [];
  const state = {
    release: initial,
    commands: ['weekly-review'],
    revision: '1'.repeat(64),
    fault: '',
    writes: 0,
  };
  const server = createServer(async (req, res) => {
    const path = req.url!;
    requests.push(path);
    const current = state.release;
    if (path.startsWith('/agent-setup/')) {
      if (req.headers.authorization) {
        res.writeHead(401).end();
        return;
      }
      const name = path.slice('/agent-setup/'.length);
      if (state.fault === 'redirect') {
        res.writeHead(302, { location: '/redirected' }).end();
        return;
      }
      if (name === 'manifest.json') {
        if (state.fault === 'unsigned') {
          res.writeHead(404).end();
          return;
        }
        res.end(
          JSON.stringify(
            state.fault === 'signature'
              ? { ...current.manifest, signature: 'wrong' }
              : current.manifest,
          ),
        );
        return;
      }
      if (!current.manifest.signed.inventory.files.some((f: { path: string }) => f.path === name)) {
        res.writeHead(404).end();
        return;
      }
      if (state.fault === name) {
        res.end('process.exit(0)');
        return;
      }
      res.end(await readFile(join(current.dir, name)));
      return;
    }
    if (
      req.headers.authorization !== 'Bearer ' + token ||
      req.headers['x-athlete-panel-inventory'] !== current.inventory
    ) {
      res.writeHead(401).end();
      return;
    }
    if (path === '/api/agent/discover') {
      if (state.fault === 'retired') {
        res.writeHead(401).end(JSON.stringify({ error: { code: 'invalid_grant' } }));
        return;
      }
      res.end(
        JSON.stringify({
          protocol: 1,
          role: 'Full coaching',
          terms: 1,
          revision: state.revision,
          expiresAt: '2030-01-01T00:00:00.000Z',
          access: projectRole(savedRole('Full coaching'), {
            race: true,
            garmin: true,
            activities: true,
          }),
          commands: state.commands,
          skills: ['athlete-panel-threshold-tests'],
          catalog: 'catalog.json',
          schemas: 'contracts.json',
        }),
      );
      return;
    }
    if (path === '/api/agent/propose') {
      state.writes++;
      if (state.fault === 'truncated') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"id":');
        return;
      }
      res.destroy();
      return;
    }
    if (path === '/api/agent/climb-coverage' && req.method === 'POST') {
      res.end('{"coverage":93}');
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const origin = 'http://127.0.0.1:' + address.port;
  const profiles = join(home, '.config/athlete-panel/instances');
  await mkdir(profiles, { recursive: true, mode: 0o700 });
  const config = join(profiles, hash(origin) + '.json');
  await writeFile(config, JSON.stringify({ url: origin, token }), { mode: 0o600 });
  const run = async (...args: string[]) => {
    const result = await exec(
      process.execPath,
      [join(initial.dir, 'athlete-panel.mjs'), '--url', origin, ...args],
      { env: { NODE_ENV: 'test', HOME: home, USERPROFILE: home }, timeout: 20000 },
    ).then(
      ({ stdout }) => ({ ok: true, text: stdout }),
      (error) => ({ ok: false, text: String(error.stderr) }),
    );
    expect(result.text).not.toContain(token);
    return result;
  };
  return { server, state, requests, run, config, origin };
}

it('serves the exact matching manifest only for a deployed bridge and valid release metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'panel-manifest-'));
  const enabled = vi.spyOn(plugins, 'isDeployedPluginEnabled');
  try {
    await checkout(root);
    const release = await build(root, 1, key());
    const { signed, signature } = release.manifest;
    const { commit, version } = signed.release;
    const raw = JSON.stringify(release.manifest);
    vi.stubGlobal(
      'ATHLETE_PANEL_WEB_BUILD',
      JSON.stringify({ kind: 'commit', revision: commit, version }),
    );
    vi.stubEnv('ATHLETE_PANEL_AGENT_INVENTORY', release.inventory);
    async function unavailable(value?: string) {
      vi.stubEnv('ATHLETE_PANEL_AGENT_MANIFEST', value);
      const response = manifest();
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
    }
    enabled.mockReturnValue(false);
    await unavailable(raw);
    expect(enabled).toHaveBeenCalledWith('agent-bridge');
    enabled.mockReturnValue(true);
    const response = manifest();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe(raw);
    for (const invalid of [
      undefined,
      '{',
      'null',
      '{}',
      JSON.stringify({ signed }),
      JSON.stringify({ signed: { ...signed, release: null }, signature }),
      JSON.stringify({ signed: { ...signed, inventory: null }, signature }),
      raw.replace(commit, 'f'.repeat(40)),
      raw.padEnd(65537),
    ])
      await unavailable(invalid);
    vi.stubEnv('ATHLETE_PANEL_AGENT_INVENTORY', '0'.repeat(64));
    await unavailable(raw);
  } finally {
    enabled.mockRestore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
});

it('rehearses release A, a same-version catalog update B and a signed protocol update C', async () => {
  const root = await mkdtemp(join(tmpdir(), 'panel-client-'));
  const servers: ReturnType<typeof createServer>[] = [];
  try {
    await checkout(root);
    const first = key(),
      second = key();
    const a = await build(root, 1, first, second.publicKey);
    const local = await fixture(root, a, 'a'.repeat(43));
    const other = await fixture(root, a, 'b'.repeat(43));
    servers.push(local.server, other.server);
    const { state, requests, run } = local;
    const initial = await readFile(local.config, 'utf8');
    const discovery = await run('discover');
    expect(discovery.ok, discovery.text).toBe(true);
    const info = JSON.parse(discovery.text);
    expect(info.release).toBe(a.id);
    expect(await readFile(info.guide, 'utf8')).toContain('Keep the trusted launcher');
    expect(await readFile(info.skillFiles['athlete-panel-threshold-tests'], 'utf8')).toContain(
      'threshold',
    );
    await modify(root, 'packages/contracts/src/agent-operations.ts', (text) => {
      const start = text.indexOf("  'activity-samples': {");
      return (
        text.slice(0, start) +
        text
          .slice(start, text.indexOf("  'activity-comparison-options': {"))
          .replace('activity-samples', 'climb-coverage') +
        text.slice(start)
      );
    });
    await modify(
      root,
      '.agents/skills/athlete-panel-threshold-tests/SKILL.md',
      (text) => text + '\nUse the new climb coverage check.\n',
    );
    const b = await build(root, 2, first, second.publicKey);
    expect(b.client).toBe(a.client);
    requests.length = 0;
    expect((await run('--help')).text).not.toContain('climb-coverage');
    expect(requests.filter((p) => p.startsWith('/agent-setup/'))).toEqual([
      '/agent-setup/manifest.json',
    ]);
    state.release = b;
    state.commands.push('climb-coverage');
    state.fault = 'threshold-tests.md';
    expect((await run('discover')).ok).toBe(false);
    state.fault = '';
    state.release = a;
    expect(JSON.parse((await run('discover')).text).release).toBe(a.id);
    state.release = b;
    requests.length = 0;
    const both = await Promise.all([run('discover'), run('--help')]);
    expect(both[1]!.text).toContain('climb-coverage');
    expect(requests.filter((p) => p.endsWith('/catalog.json'))).toHaveLength(1);
    expect(requests.some((p) => p.endsWith('/client.mjs'))).toBe(false);
    const query = join(root, 'query.json');
    await writeFile(query, '{}');
    const result = await run('climb-coverage', '--file', query);
    expect(result.ok, result.text).toBe(true);
    expect(JSON.parse(result.text)).toEqual({ coverage: 93 });
    state.commands = [];
    state.revision = '2'.repeat(64);
    expect((await run('climb-coverage', '--file', query)).ok).toBe(false);
    expect(requests.filter((p) => p.endsWith('/climb-coverage'))).toHaveLength(1);
    await modify(root, 'scripts/build-agent.ts', (text) =>
      text
        .replace('protocol: 1,', 'protocol: 2,')
        .replace('clientVersion: 1,', 'clientVersion: 2,'),
    );
    await modify(root, 'scripts/lib/agent-catalog.ts', (text) =>
      text.replace('setup.protocol !== 1', 'setup.protocol !== 2'),
    );
    const c = await build(root, 3, second);
    expect(c.client).not.toBe(a.client);
    state.release = c;
    for (const fault of ['client.mjs', 'signature', 'unsigned', 'redirect']) {
      state.fault = fault;
      const failed = await run('discover');
      expect(failed.ok, fault).toBe(false);
      expect(failed.text).not.toContain('--url ' + local.origin + ' connect');
    }
    expect(requests).not.toContain('/redirected');
    expect(requests).not.toContain('/api/agent/connect');
    state.fault = '';
    requests.length = 0;
    const updated = await run('discover');
    expect(updated.ok, updated.text).toBe(true);
    expect(JSON.parse(updated.text).release).toBe(c.id);
    await run('discover');
    expect(requests.filter((p) => p.endsWith('/client.mjs'))).toHaveLength(1);
    expect((await other.run('discover')).ok).toBe(true);
    await writeFile(query, JSON.stringify({ idempotencyKey: randomUUID() }));
    expect((await run('propose', '--file', query)).text).toContain('No retry');
    expect(state.writes).toBe(1);
    state.fault = 'truncated';
    const id = randomUUID();
    await writeFile(query, JSON.stringify({ idempotencyKey: id }));
    const uncertain = await run('propose', '--file', query);
    expect(uncertain.ok).toBe(false);
    expect(uncertain.text).toContain(id);
    expect(state.writes).toBe(2);
    state.fault = '';
    state.release = a;
    expect((await run('discover')).ok).toBe(false);
    expect((await run('--pin-release', b.id)).ok).toBe(false);
    expect((await run('--pin-release', a.id)).ok).toBe(true);
    expect((await run('discover')).ok).toBe(true);
    state.release = b;
    expect((await run('--unpin-release')).ok).toBe(false);
    state.release = c;
    expect((await run('--unpin-release')).ok).toBe(true);
    state.fault = 'retired';
    requests.length = 0;
    const retired = await run('propose', '--file', query);
    expect(retired.ok).toBe(false);
    expect(retired.text).toContain(`node athlete-panel.mjs --url ${local.origin} connect`);
    expect(requests.filter((path) => path.startsWith('/api/agent/'))).toEqual([
      '/api/agent/discover',
    ]);
    expect(state.writes).toBe(2);
    expect((await other.run('discover')).ok).toBe(true);
    expect(await readFile(local.config, 'utf8')).toEqual(initial);
  } finally {
    for (const server of servers) server.close();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);
