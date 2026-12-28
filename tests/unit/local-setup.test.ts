import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  acquireLocalLock,
  administrativeEnvironment,
  createLocalConfig,
  newLocalConfig,
  readLocalConfig,
  requestedWebPort,
  runtimeEnvironment,
  suggestWebPort,
  systemEnvironment,
  validateLocalConfig,
} from '../../scripts/lib/local-config';
import {
  expectedPnpmVersion,
  prerequisites,
  redactDiagnostic,
  requireFreePort,
  runCommand,
  supervise,
  validatePnpmVersion,
} from '../../scripts/lib/local-process';
import { validateLoginPassword } from '../../scripts/lib/local-password';

const directories: string[] = [];
async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'athlete-panel-local-unit-'));
  directories.push(root);
  return root;
}
afterEach(async () => {
  for (const root of directories.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('private local configuration', () => {
  it('suggests a valid replacement web port distinct from PostgreSQL', () => {
    expect(suggestWebPort(55439)).toBe(55441);
    expect(suggestWebPort(65534, 65535)).toBe(3001);
    expect(suggestWebPort(65535, 3001)).toBe(3002);
  });

  it('generates independent secrets and consistent localhost URLs, publishes privately and never replaces existing bytes', async () => {
    const root = await temporary(),
      config = newLocalConfig();
    expect(
      new Set([
        config.values.POSTGRES_PASSWORD,
        config.values.APP_DATABASE_PASSWORD,
        config.values.ENCRYPTION_KEY,
      ]).size,
    ).toBe(3);
    expect(newLocalConfig().values.ENCRYPTION_KEY).not.toBe(config.values.ENCRYPTION_KEY);
    expect(Buffer.from(config.values.ENCRYPTION_KEY, 'base64')).toHaveLength(32);
    expect(await readLocalConfig(root)).toBeNull();
    await createLocalConfig(root, config);
    expect((await stat(join(root, '.env'))).mode & 0o777).toBe(0o600);
    expect(await readLocalConfig(root)).toEqual(config);
    const before = await readFile(join(root, '.env'));
    await expect(createLocalConfig(root, newLocalConfig())).rejects.toThrow('not overwritten');
    expect(await readFile(join(root, '.env'))).toEqual(before);
  });

  it('fails closed for invalid, exposed and symlink configuration without changing it', async () => {
    const root = await temporary();
    await createLocalConfig(root, newLocalConfig());
    await chmod(join(root, '.env'), 0o644);
    await expect(readLocalConfig(root)).rejects.toThrow('chmod 600');
    await rm(join(root, '.env'));
    await writeFile(join(root, 'target'), 'DATABASE_URL=private-synthetic-value', { mode: 0o600 });
    await symlink(join(root, 'target'), join(root, '.env'));
    await expect(readLocalConfig(root)).rejects.toThrow('symlink');
    expect(await readFile(join(root, 'target'), 'utf8')).toBe(
      'DATABASE_URL=private-synthetic-value',
    );
  });

  it('rejects remote targets, mismatched credentials, admin runtime access and invalid keys without exposing values', () => {
    const { values } = newLocalConfig();
    const changes: Record<string, string>[] = [
      { DATABASE_URL: values.ADMIN_DATABASE_URL },
      { DATABASE_URL: values.DATABASE_URL.replace('127.0.0.1', 'example.com') },
      { DATABASE_URL: values.DATABASE_URL + '?host=example.com' },
      { ENCRYPTION_KEY: 'synthetic-sensitive-invalid-key' },
      { APP_DATABASE_PASSWORD: values.POSTGRES_PASSWORD },
      { APP_ORIGIN: 'https://example.com' },
      { ATHLETE_PANEL_INSTANCE_PATH: '/other/instance.json' },
    ];
    for (const change of changes)
      expect(() => validateLocalConfig({ ...values, ...change })).toThrow(
        'No credentials were replaced',
      );
  });

  it('does not execute or interpolate .env contents', async () => {
    const root = await temporary(),
      config = newLocalConfig();
    await createLocalConfig(root, config);
    const path = join(root, '.env');
    await writeFile(path, (await readFile(path, 'utf8')) + '\nUNUSED=$(touch SHOULD_NOT_EXIST)\n');
    const loaded = await readLocalConfig(root);
    expect(loaded?.values.UNUSED).toBe('$(touch SHOULD_NOT_EXIST)');
    expect(await stat(join(root, 'SHOULD_NOT_EXIST')).catch(() => null)).toBeNull();
    expect(runtimeEnvironment(loaded!)).not.toHaveProperty('UNUSED');
  });

  it('isolates runtime credentials from ambient administration, injection and test flags', () => {
    const clean = systemEnvironment({
      PATH: '/bin',
      NODE_ENV: 'production',
      ADMIN_DATABASE_URL: 'secret',
      NODE_OPTIONS: '--inspect',
      ATHLETE_PANEL_E2E: 'true',
      TEST_DATABASE_URL: 'secret',
      COMPOSE_FILE: 'other.yml',
    });
    expect(clean).toEqual({ PATH: '/bin', NODE_ENV: 'development' });
    const config = newLocalConfig(),
      runtime = runtimeEnvironment(config),
      admin = administrativeEnvironment(config);
    for (const key of [
      'ADMIN_DATABASE_URL',
      'POSTGRES_PASSWORD',
      'APP_DATABASE_PASSWORD',
      'TEST_DATABASE_URL',
      'ATHLETE_PANEL_E2E',
    ])
      expect(runtime).not.toHaveProperty(key);
    expect(runtime.DATABASE_URL).toBe(config.values.DATABASE_URL);
    expect(admin.ADMIN_DATABASE_URL).toBe(config.values.ADMIN_DATABASE_URL);
    expect(admin.APP_DATABASE_PASSWORD).toBe(config.values.APP_DATABASE_PASSWORD);
  });

  it('serializes setup and local commands without removing an active lock', async () => {
    const root = await temporary(),
      unlock = await acquireLocalLock(root);
    await expect(acquireLocalLock(root)).rejects.toThrow('Another setup/local');
    await unlock();
    await (
      await acquireLocalLock(root)
    )();
  });
});

describe('local environment and prerequisite checks', () => {
  it('preserves proxy, XDG and Corepack environment variables without leaking secrets', () => {
    const clean = systemEnvironment({
      PATH: '/usr/bin',
      HTTP_PROXY: 'http://proxy.internal:8080',
      HTTPS_PROXY: 'https://proxy.internal:8443',
      NO_PROXY: '127.0.0.1,localhost',
      http_proxy: 'http://proxy.internal:8080',
      https_proxy: 'https://proxy.internal:8443',
      no_proxy: '127.0.0.1,localhost',
      XDG_DATA_HOME: '/tmp/athlete-xdg/share',
      XDG_CACHE_HOME: '/tmp/athlete-xdg/cache',
      XDG_CONFIG_HOME: '/tmp/athlete-xdg/config',
      COREPACK_HOME: '/tmp/athlete-corepack',
      DATABASE_URL: 'postgres://athlete_panel_app:secret@127.0.0.1:55440/athlete_panel',
      ADMIN_DATABASE_URL: 'postgres://athlete_panel:secret@127.0.0.1:55440/athlete_panel',
      POSTGRES_PASSWORD: 'secret-postgres-password',
      APP_DATABASE_PASSWORD: 'secret-app-password',
      ENCRYPTION_KEY: 'secret-encryption-key',
      ATHLETE_PANEL_LOCAL_WEB_PORT: '3001',
    });
    expect(clean).toEqual({
      PATH: '/usr/bin',
      NODE_ENV: 'development',
      HTTP_PROXY: 'http://proxy.internal:8080',
      HTTPS_PROXY: 'https://proxy.internal:8443',
      NO_PROXY: '127.0.0.1,localhost',
      http_proxy: 'http://proxy.internal:8080',
      https_proxy: 'https://proxy.internal:8443',
      no_proxy: '127.0.0.1,localhost',
      XDG_DATA_HOME: '/tmp/athlete-xdg/share',
      XDG_CACHE_HOME: '/tmp/athlete-xdg/cache',
      XDG_CONFIG_HOME: '/tmp/athlete-xdg/config',
      COREPACK_HOME: '/tmp/athlete-corepack',
    });
  });

  it('validates optional ATHLETE_PANEL_LOCAL_WEB_PORT overrides for fresh setup', () => {
    expect(requestedWebPort({})).toBeUndefined();
    expect(requestedWebPort({ ATHLETE_PANEL_LOCAL_WEB_PORT: '' })).toBeUndefined();
    expect(requestedWebPort({ ATHLETE_PANEL_LOCAL_WEB_PORT: '3001' })).toBe(3001);
    expect(() => requestedWebPort({ ATHLETE_PANEL_LOCAL_WEB_PORT: '80' })).toThrow(
      '1024 and 65535',
    );
    expect(() => requestedWebPort({ ATHLETE_PANEL_LOCAL_WEB_PORT: '3001abc' })).toThrow(
      '1024 and 65535',
    );
    expect(() => requestedWebPort({ ATHLETE_PANEL_LOCAL_WEB_PORT: '55440' })).toThrow('55440');
  });
});

describe('local pnpm prerequisite checks', () => {
  it('reads packageManager from package.json and relaxes pnpm to the same major line', async () => {
    const repoRoot = join(import.meta.dirname, '../..');
    const repoPkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      packageManager: string;
    };
    const expectedFromRepo = await expectedPnpmVersion(repoRoot);
    expect(repoPkg.packageManager).toMatch(new RegExp(`^pnpm@${expectedFromRepo}(\\+|$)`));

    const root = await temporary();
    await expect(expectedPnpmVersion(root)).rejects.toThrow('package.json');
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ packageManager: 'pnpm@11.28.8+sha512.deadbeef' }),
    );
    expect(await expectedPnpmVersion(root)).toBe('11.28.8');
    await writeFile(join(root, 'package.json'), JSON.stringify({ packageManager: 'npm@10.9.0' }));
    await expect(expectedPnpmVersion(root)).rejects.toThrow('invalid pnpm packageManager');

    expect(validatePnpmVersion('11.28.8', '11.28.8')).toBeNull();
    expect(validatePnpmVersion('11.29.0', '11.28.8')).toContain('Warning: using pnpm 11.29.0');
    expect(validatePnpmVersion('11.28.0', '11.28.8')).toContain('11.28.8');

    for (const incompatible of ['9.15.4', '10.30.0', '12.0.0', '11.29.0-alpha.1']) {
      expect(() => validatePnpmVersion(incompatible, '11.28.8')).toThrow('corepack enable');
      expect(() => validatePnpmVersion(incompatible, '11.28.8')).toThrow(
        'npm install --global pnpm@11.28.8',
      );
    }
    expect(() => validatePnpmVersion('unexpected-raw-output', '11.28.8')).toThrow(
      'corepack enable',
    );
    expect(() => validatePnpmVersion('unexpected-raw-output', '11.28.8')).not.toThrow(
      'unexpected-raw-output',
    );
  });

  it('warns on stderr for compatible pnpm 11.x drift during prerequisites and rejects pnpm 10', async () => {
    const root = await temporary();
    const binDir = join(root, 'bin');
    await mkdir(binDir, { mode: 0o700 });
    await writeFile(join(root, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.28.8' }));
    const pnpmStub = join(binDir, 'pnpm');
    const dockerStub = join(binDir, 'docker');
    await writeFile(pnpmStub, '#!/bin/sh\necho 11.29.3\n', { mode: 0o755 });
    await writeFile(dockerStub, '#!/bin/sh\necho 27.5.1\n', { mode: 0o755 });

    const originalPath = process.env.PATH;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.PATH = `${binDir}:${originalPath ?? ''}`;
    try {
      await prerequisites(root, new AbortController().signal);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toContain('11.29.3');
      expect(warnSpy.mock.calls[0]?.[0]).toContain('11.28.8');

      await writeFile(pnpmStub, '#!/bin/sh\necho 10.28.0\n', { mode: 0o755 });
      await expect(prerequisites(root, new AbortController().signal)).rejects.toThrow(
        'corepack enable',
      );
    } finally {
      process.env.PATH = originalPath;
      warnSpy.mockRestore();
    }
  });
});

describe('local command diagnostics', () => {
  it('redacts subprocess failures into 0600 .runtime/local-error.log and falls back to stdout', async () => {
    const root = await temporary();
    const fakeToken = ['ghp', '123456789012345678901234567890'].join('_');
    const fakeAppPassword = Array.from({ length: 32 }, (_, i) => (i % 16).toString(16)).join('');
    const secrets = [
      'deadbeefcafebabe',
      'super_secret_token_99999',
      'syntheticBase64KeyValue1234567890=',
      fakeAppPassword,
      'my-owner-passphrase',
    ];
    const sensitiveScript = [
      'console.error("connect postgres://athlete_panel:deadbeefcafebabe@127.0.0.1:55440/athlete_panel");',
      'console.error("Authorization: Bearer super_secret_token_99999");',
      'console.error("ENCRYPTION_KEY=syntheticBase64KeyValue1234567890=");',
      'console.error("env leak: " + process.env.APP_DATABASE_PASSWORD);',
      'console.error("stdin leak: my-owner-passphrase");',
      'process.exit(1);',
    ].join(' ');
    const failure = await runCommand(process.execPath, ['-e', sensitiveScript], {
      root,
      env: { ...systemEnvironment(), APP_DATABASE_PASSWORD: fakeAppPassword },
      input: 'my-owner-passphrase',
      message: 'Safe diagnostic',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).toContain('Safe diagnostic');
    expect(message).toContain('.runtime/local-error.log');
    for (const secret of secrets) expect(message).not.toContain(secret);

    const logPath = join(root, '.runtime', 'local-error.log');
    expect((await stat(logPath)).mode & 0o777).toBe(0o600);
    const logged = await readFile(logPath, 'utf8');
    expect(logged).toContain('postgres://[REDACTED]@127.0.0.1:55440/athlete_panel');
    expect(logged).toContain('Authorization: Bearer [REDACTED]');
    expect(logged).toContain('ENCRYPTION_KEY=[REDACTED]');
    for (const secret of secrets) expect(logged).not.toContain(secret);

    await expect(
      runCommand(
        process.execPath,
        [
          '-e',
          `console.log("stdout failure token=" + ${JSON.stringify(fakeToken)}); process.exit(2)`,
        ],
        { root, message: 'Stdout diagnostic' },
      ),
    ).rejects.toThrow('.runtime/local-error.log');
    const stdoutLog = await readFile(logPath, 'utf8');
    expect(stdoutLog).toContain('stream: stdout');
    expect(stdoutLog).toContain('token=[REDACTED]');
    expect(stdoutLog).not.toContain(fakeToken);
  });

  it('adds Docker socket permission hints, refuses log symlinks, and bounds diagnostics', async () => {
    const root = await temporary();
    await expect(
      runCommand(
        process.execPath,
        [
          '-e',
          'console.error("permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock"); process.exit(1)',
        ],
        { root, message: 'Docker check failed.' },
      ),
    ).rejects.toThrow(/Docker socket permission was denied[\s\S]*\.runtime\/local-error\.log/);

    const logPath = join(root, '.runtime', 'local-error.log');
    const targetFile = join(root, 'outside-target.txt');
    await writeFile(targetFile, 'untouched-content', { mode: 0o600 });
    await rm(logPath);
    await symlink(targetFile, logPath);
    const symlinkError = await runCommand(
      process.execPath,
      ['-e', 'console.error("should not follow symlink"); process.exit(1)'],
      { root, message: 'Symlink safe' },
    ).catch((error: unknown) => error);
    expect((symlinkError as Error).message).toBe('Symlink safe');
    expect(await readFile(targetFile, 'utf8')).toBe('untouched-content');

    const symlinkRoot = await temporary();
    const outsideDir = join(symlinkRoot, 'outside-dir');
    await mkdir(outsideDir, { mode: 0o700 });
    await symlink(outsideDir, join(symlinkRoot, '.runtime'));
    const dirSymlinkError = await runCommand(
      process.execPath,
      ['-e', 'console.error("should not follow dir symlink"); process.exit(1)'],
      { root: symlinkRoot, message: 'Dir symlink safe' },
    ).catch((error: unknown) => error);
    expect((dirSymlinkError as Error).message).toBe('Dir symlink safe');
    expect(await stat(join(outsideDir, 'local-error.log')).catch(() => null)).toBeNull();

    expect(
      redactDiagnostic(
        'FATAL: password authentication failed for user "athlete_panel" at https://registry.npmjs.org/@scope/pkg',
      ),
    ).toBe(
      'FATAL: password authentication failed for user "athlete_panel" at https://registry.npmjs.org/@scope/pkg',
    );
    expect(redactDiagnostic('x'.repeat(20_000))).toMatch(/^\[truncated\]\n/);
  });
});

describe('local port checks', () => {
  it('detects occupied ports before attempting startup', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      await expect(requireFreePort(port, 'test')).rejects.toThrow(`Port ${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await requireFreePort(port, 'test');
  });

  it('detects a port held on every interface', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      await expect(requireFreePort(port, 'test')).rejects.toThrow(`Port ${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('includes an ATHLETE_PANEL_LOCAL_WEB_PORT hint when the web application port is occupied', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const nextPort = suggestWebPort(port);
    try {
      await expect(requireFreePort(port, 'the web application')).rejects.toThrow(
        `ATHLETE_PANEL_LOCAL_WEB_PORT=${nextPort}`,
      );
      await expect(requireFreePort(port, 'PostgreSQL')).rejects.not.toThrow(
        'ATHLETE_PANEL_LOCAL_WEB_PORT',
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('local process lifecycle', () => {
  it('aborts an active command without writing an error log', async () => {
    const cancelRoot = await temporary();
    const controller = new AbortController();
    const result = runCommand(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
      root: cancelRoot,
      signal: controller.signal,
      message: 'Stopped',
    });
    const assertion = expect(result).rejects.toThrow('Cancelled');
    setTimeout(() => controller.abort(), 100);
    await assertion;
    expect(
      await stat(join(cancelRoot, '.runtime', 'local-error.log')).catch(() => null),
    ).toBeNull();
  });

  it('stops a live sibling when a service exits and reports failure', async () => {
    const root = await temporary(),
      marker = join(root, 'stopped');
    const live = `const fs=require('fs'); process.on('SIGTERM',()=>{fs.writeFileSync(${JSON.stringify(marker)},'stopped');process.exit(0)});setInterval(()=>{},1000)`;
    await expect(
      supervise(
        [
          {
            name: 'worker',
            command: process.execPath,
            args: ['-e', live],
            cwd: root,
            env: systemEnvironment(),
          },
          {
            name: 'web',
            command: process.execPath,
            args: ['-e', 'setTimeout(()=>process.exit(2),300)'],
            cwd: root,
            env: systemEnvironment(),
          },
        ],
        new AbortController().signal,
        1000,
      ),
    ).rejects.toThrow('web stopped unexpectedly');
    expect(await readFile(marker, 'utf8')).toBe('stopped');
  });

  describe.runIf(process.platform === 'darwin')('macOS process group cleanup', () => {
    it.each(['ESRCH', 'EPERM'])('rechecks a post-exit EPERM and handles %s', async (second) => {
      const root = await temporary();
      const original = process.kill;
      let attempts = 0;
      const signal = vi.spyOn(process, 'kill').mockImplementation((pid, name) => {
        if (pid >= 0 || name !== 'SIGKILL') return original(pid, name);
        const code = ++attempts === 1 ? 'EPERM' : second;
        throw Object.assign(new Error(code), { code });
      });
      try {
        const run = supervise(
          [
            {
              name: 'web',
              command: process.execPath,
              args: ['-e', 'process.exit(0)'],
              cwd: root,
              env: systemEnvironment(),
            },
          ],
          new AbortController().signal,
        );
        if (second === 'EPERM') await expect(run).rejects.toMatchObject({ code: 'EPERM' });
        else await expect(run).rejects.toThrow('web stopped unexpectedly');
        expect(attempts).toBe(2);
      } finally {
        signal.mockRestore();
      }
    });
  });

  it('stops complete descendant groups on cancellation', async () => {
    const root = await temporary(),
      pidFile = join(root, 'pid'),
      controller = new AbortController();
    const parent = `const {spawn}=require('child_process');const fs=require('fs');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});fs.writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setInterval(()=>{},1000)`;
    const running = supervise(
      [
        {
          name: 'web',
          command: process.execPath,
          args: ['-e', parent],
          cwd: root,
          env: systemEnvironment(),
        },
      ],
      controller.signal,
      1000,
    );
    for (let i = 0; i < 500 && !(await stat(pidFile).catch(() => null)); i++) await sleep(20);
    const pid = Number(await readFile(pidFile, 'utf8'));
    controller.abort();
    await running;
    // Give the OS init/reaper a moment to collect the terminated grandchild.
    for (let i = 0; i < 250; i++) {
      try {
        process.kill(pid, 0);
        await sleep(20);
      } catch {
        return;
      }
    }
    throw new Error('A descendant process survived shutdown.');
  });

  it('validates login passwords without silently trimming the chosen value', () => {
    expect(() => validateLoginPassword('short')).toThrow('12 and 256');
    expect(() => validateLoginPassword('a'.repeat(257))).toThrow('12 and 256');
    expect(() => validateLoginPassword('synthetic-password ')).toThrow('trailing whitespace');
    expect(() => validateLoginPassword('Synthetic pass phrase!')).not.toThrow();
  });
});
