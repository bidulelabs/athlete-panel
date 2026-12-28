// Distributed through the trusted release channel with publisher public keys pinned at publication.
// No host credentials, installation commands or third-party packages are needed for verification.
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const publisherKeys = 'PUBLISHER_PUBLIC_KEYS';
const hash = (data) => createHash('sha256').update(data).digest('hex');
const digest = /^[a-f0-9]{64}$/;
function requireValue(
  value,
  message = 'Invalid signed agent release. Reinstall the trusted launcher.',
) {
  if (!value) throw new Error(message);
}
function instance(input) {
  const url = new URL(input);
  requireValue(
    !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
    'Choose an HTTPS origin or a loopback test server.',
  );
  return url.origin;
}
async function download(origin, path, limit) {
  const res = await fetch(origin + '/agent-setup/' + path, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  requireValue(
    res.ok && res.body,
    'The instance has no matching signed agent files. Check the installed release.',
  );
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    requireValue(size <= limit, 'Agent download exceeded its bound.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function verifiedRelease(raw) {
  const { signed, signature } = JSON.parse(raw);
  const bytes = Buffer.from(JSON.stringify(signed));
  const key = publisherKeys.split(',').find((k) => hash(Buffer.from(k, 'base64')) === signed.keyId);
  requireValue(
    key &&
      verify(
        null,
        bytes,
        createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }),
        Buffer.from(signature, 'base64'),
      ),
    'Agent release signature failed. Check the trusted publisher key and the installed release.',
  );
  const { sequence, inventory, release } = signed;
  requireValue(
    signed.format === 1 &&
      Number.isSafeInteger(sequence) &&
      sequence > 0 &&
      inventory.format === 1 &&
      inventory.version === release.version &&
      inventory.commit === release.commit &&
      /^[a-f0-9]{40}$/.test(release.commit) &&
      digest.test(release.sourceDigest) &&
      /@sha256:[a-f0-9]{64}$/.test(release.image),
  );
  const runtime = process.versions.node.split('.').map(Number);
  requireValue(
    inventory.launcher === 1 &&
      Number.isSafeInteger(inventory.protocol) &&
      inventory.protocol >= 1 &&
      Number.isSafeInteger(inventory.clientVersion) &&
      inventory.clientVersion >= 1 &&
      Array.isArray(inventory.node) &&
      inventory.node.length === 2 &&
      inventory.node.every((n) => Number.isSafeInteger(n) && n >= 0) &&
      (runtime[0] > inventory.node[0] ||
        (runtime[0] === inventory.node[0] && runtime[1] >= inventory.node[1])),
    'This update requires a compatible Node runtime or a newer trusted launcher.',
  );
  const paths = new Set();
  let total = 0;
  requireValue(Array.isArray(inventory.files) && inventory.files.length <= 128);
  for (const { path, sha256, size } of inventory.files) {
    requireValue(
      typeof path === 'string' &&
        /^(?:client\.mjs|catalog\.json|contracts\.json|(?:references\/)?[a-z][a-z-]{0,90}\.md)$/.test(
          path,
        ) &&
        path !== 'start.md' &&
        !paths.has(path) &&
        digest.test(sha256) &&
        Number.isSafeInteger(size) &&
        size > 0 &&
        size <= 8 * 1024 * 1024,
    );
    paths.add(path);
    total += size;
  }
  requireValue(
    total <= 24 * 1024 * 1024 &&
      ['client.mjs', 'catalog.json', 'contracts.json', 'managed.md'].every((name) =>
        paths.has(name),
      ),
  );
  return { sequence, inventory, id: hash(bytes) };
}
async function cached(file, entry) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size !== entry.size) return;
    const data = await readFile(file);
    if (hash(data) === entry.sha256) return data;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
async function write(file, data) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, data, { flag: 'wx', mode: 0o600 });
}
async function readState(root) {
  try {
    const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
    requireValue(
      Number.isSafeInteger(state.highest) &&
        state.highest > 0 &&
        digest.test(state.trusted) &&
        (!state.pin || digest.test(state.pin)) &&
        [state.active, state.previous].every((s) => !s || digest.test(s)),
    );
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return { highest: 0 };
    throw error;
  }
}
async function lock(root) {
  const file = join(root, 'updating');
  for (let i = 0; i < 600; i++) {
    try {
      await mkdir(file, { mode: 0o700 });
      return file;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await delay(100);
    }
  }
  throw new Error('Agent update lock is busy. Check for another launcher before clearing ' + file);
}
async function activate(origin, recovery) {
  const root = join(homedir(), '.config', 'athlete-panel', 'tools', hash(origin));
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await lstat(root);
  requireValue(
    stat.isDirectory() && (process.platform === 'win32' || !(stat.mode & 0o077)),
    'Use a private agent cache.',
  );
  const guard = await lock(root);
  const staging = join(root, '.stage-' + randomUUID());
  const temporary = join(root, '.state-' + randomUUID());
  try {
    const state = await readState(root);
    const { sequence, inventory, id } = verifiedRelease(
      await download(origin, 'manifest.json', 128 * 1024),
    );
    const pin = recovery === 'clear' ? null : (recovery ?? state.pin);
    if (pin)
      requireValue(
        pin === id,
        'The installed release does not match this origin’s rollback pin. Verify the release and remove the pin to resume updates.',
      );
    requireValue(
      (sequence >= state.highest || pin === id) &&
        (sequence !== state.highest || id === state.trusted),
      'An older or conflicting release was rejected. Verify the operator rollback and use --pin-release with its exact signed ID.',
    );
    const folder = join(root, id);
    let client, catalog;
    const files = new Map();
    let changed = false;
    for (const entry of inventory.files) {
      const path = entry.path === 'managed.md' ? 'start.md' : entry.path;
      const existing = await cached(join(folder, path), entry);
      let data = existing;
      changed ||= !existing;
      for (const previous of [state.active, state.previous]) {
        if (!data && previous) data = await cached(join(root, previous, path), entry);
      }
      if (!data) data = await download(origin, entry.path, entry.size);
      requireValue(
        data.length === entry.size && hash(data) === entry.sha256,
        'Agent file verification failed. Previous installation retained.',
      );
      files.set(path, data);
      if (entry.path === 'client.mjs') client = data;
      if (entry.path === 'catalog.json') catalog = JSON.parse(data);
    }
    // Verify the exact bytes that are executed. Repair damaged cache entries atomically.
    if (changed) {
      for (const [path, data] of files) await write(join(staging, path), data);
      try {
        await rename(staging, folder);
      } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error;
        requireValue((await lstat(folder)).isDirectory());
        for (const entry of inventory.files) {
          const path = entry.path === 'managed.md' ? 'start.md' : entry.path;
          const file = join(folder, path);
          if (!(await cached(file, entry))) {
            await mkdir(dirname(file), { recursive: true, mode: 0o700 });
            await rename(join(staging, path), file);
          }
        }
      }
    }
    const next = {
      highest: Math.max(state.highest, sequence),
      trusted: sequence >= state.highest ? id : state.trusted,
      active: id,
      previous: state.active === id ? state.previous : state.active,
      pin,
    };
    if (JSON.stringify(state) !== JSON.stringify(next)) {
      await write(temporary, JSON.stringify(next));
      await rename(temporary, join(root, 'state.json'));
    }
    return {
      client,
      setup: {
        origin,
        folder,
        catalog,
        protocol: inventory.protocol,
        version: inventory.version,
        id,
        inventory: hash(JSON.stringify(inventory) + '\n'),
      },
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(temporary, { force: true });
    await rm(guard, { recursive: true, force: true });
  }
}

async function main(args) {
  requireValue(
    args[0] === '--url' &&
      args[1] &&
      !args.slice(2).some((a) => a === '--url' || a.startsWith('--url=')),
    'Run node athlete-panel.mjs --url ORIGIN followed by a command, discover or --help.',
  );
  const origin = instance(args[1]);
  const pin =
    args[2] === '--pin-release' ? args[3] : args[2] === '--unpin-release' ? 'clear' : undefined;
  if (args[2] === '--pin-release')
    requireValue(args.length === 4 && digest.test(pin), 'Supply the verified rollback release ID.');
  if (args[2] === '--unpin-release') requireValue(args.length === 3);
  const { client, setup } = await activate(origin, pin);
  if (pin) {
    console.log('Verified release ' + setup.id);
    return;
  }
  const { runAgentCli } = await import('data:text/javascript;base64,' + client.toString('base64'));
  await runAgentCli(args, setup);
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(
    error instanceof Error && error.name === 'Error'
      ? error.message.slice(0, 600)
      : 'Agent update or command failed. Check the instance, runtime and signed release.',
  );
  process.exitCode = 1;
}
