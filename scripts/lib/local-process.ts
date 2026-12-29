import { spawn, type ChildProcess } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import semver from 'semver';
import { LocalError, suggestWebPort, systemEnvironment, type LocalConfig } from './local-config';

const MAX_STDOUT_BYTES = 262_144;
const MAX_STDERR_BYTES = 32_768;
const MAX_ERROR_LOG_CHARS = 8_192;
const ANSI_CSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
const PROXY_ENV_KEY = /^(?:HTTP_PROXY|HTTPS_PROXY|http_proxy|https_proxy)$/;
const SECRET_ENV_KEY = /(?:PASS|SECRET|TOKEN|KEY|AUTH|COOKIE|CREDENTIAL|DATABASE_URL)/i;

const REDACTION_RULES: ReadonlyArray<[RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    '[REDACTED PRIVATE KEY]',
  ],
  [/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^@\s/"'`\\]+)@/g, '$1[REDACTED]@'],
  [/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  [/(Authorization\s*:\s*(?:Bearer|Basic|Token)\s+)[^\s,;'"`]+/gi, '$1[REDACTED]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  [
    /((?:["']?)(?:[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|apikey|encryption[_-]?key|private[_-]?key|access[_-]?key|client[_-]?secret|database_url|cookie))(?:["']?)\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"'`,;}\]]+)/gi,
    '$1[REDACTED]',
  ],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]'],
  [
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/g,
    '[REDACTED]',
  ],
];

function appendBoundedTail(current: string, chunk: string, limit: number): string {
  const combined = current + chunk;
  if (combined.length <= limit) return combined;
  const tail = combined.slice(-limit);
  const newline = tail.indexOf('\n');
  return newline >= 0 && newline < limit / 4 ? tail.slice(newline + 1) : tail;
}

function stripControlChars(text: string): string {
  const withoutAnsi = text.replace(ANSI_CSI_PATTERN, '');
  let out = '';
  for (let i = 0; i < withoutAnsi.length; i += 1) {
    const code = withoutAnsi.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127))
      out += withoutAnsi[i];
  }
  return out;
}

function extractUrlUserinfo(value: string): string[] {
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^@\s/"'`\\]+)@/.exec(value);
  if (!match?.[1]) return [];
  const raw = match[1];
  try {
    const decoded = decodeURIComponent(raw);
    return decoded !== raw ? [raw, decoded] : [raw];
  } catch {
    return [raw];
  }
}

function collectOptionSecrets(options: { env?: NodeJS.ProcessEnv; input?: string }): string[] {
  const secrets = new Set<string>();
  const add = (value: string | undefined, minLength = 4) => {
    if (!value || value.length < minLength) return;
    secrets.add(value);
    const encoded = encodeURIComponent(value);
    if (encoded !== value && encoded.length >= minLength) secrets.add(encoded);
  };
  if (options.input) {
    add(options.input, 1);
    add(options.input.trim(), 1);
  }
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (!value || key === 'SSH_AUTH_SOCK') continue;
    if (PROXY_ENV_KEY.test(key)) {
      for (const cred of extractUrlUserinfo(value)) add(cred, 1);
    } else if (SECRET_ENV_KEY.test(key)) {
      add(value);
    }
  }
  return [...secrets].sort((a, b) => b.length - a.length);
}

export function redactDiagnostic(text: string, secrets: Iterable<string> = []): string {
  let result = stripControlChars(text);
  const known = [...secrets].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const secret of known) result = result.split(secret).join('[REDACTED]');
  for (const [pattern, replacement] of REDACTION_RULES)
    result = result.replace(pattern, replacement);
  const trimmed = result.trim();
  if (trimmed.length <= MAX_ERROR_LOG_CHARS) return trimmed;
  return `[truncated]\n${trimmed.slice(-MAX_ERROR_LOG_CHARS)}`;
}

async function ensureSafeRuntimeDir(root: string): Promise<string | null> {
  const directory = join(root, '.runtime');
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
  }
  const info = await lstat(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) return null;
  if (process.getuid && info.uid !== process.getuid()) return null;
  return directory;
}

async function writeLocalErrorLog(
  root: string,
  entry: { command: string; exitLabel: string; source: string; detail: string },
): Promise<boolean> {
  try {
    const directory = await ensureSafeRuntimeDir(root);
    if (!directory) return false;
    const logPath = join(directory, 'local-error.log');
    const file = await open(
      logPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink !== 1 || (process.getuid && info.uid !== process.getuid()))
        return false;
      await file.chmod(0o600);
      await file.truncate(0);
      const body = [
        `timestamp: ${new Date().toISOString()}`,
        `command: ${basename(entry.command)}`,
        `status: ${entry.exitLabel}`,
        `stream: ${entry.source}`,
        '',
        entry.detail || '(no output captured)',
        '',
      ].join('\n');
      await file.writeFile(body, 'utf8');
      return true;
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}

function diagnosticHint(
  command: string,
  redactedOutput: string,
  spawnCode?: string,
): string | null {
  const cmdName = basename(command);
  if (
    /docker\.sock[\s\S]*(?:permission denied|eacces)|(?:permission denied|eacces)[\s\S]*docker\.sock|permission denied while trying to connect to the docker daemon/i.test(
      redactedOutput,
    ) ||
    (cmdName === 'docker' &&
      (spawnCode === 'EACCES' || /\b(?:permission denied|eacces)\b/i.test(redactedOutput)))
  ) {
    return 'Docker socket permission was denied (EACCES). Ensure your user can access the Docker daemon (for example, add your user to the docker group or start rootless Docker/Docker Desktop), then retry.';
  }
  if (/\bENOSPC\b|no space left on device/i.test(redactedOutput))
    return 'Disk space appears full (ENOSPC). Free disk space, then retry.';
  if (
    /\b(?:ENOTFOUND|EAI_AGAIN|proxyconnect)\b|temporary failure in name resolution|tls handshake timeout/i.test(
      redactedOutput,
    )
  )
    return 'Network or proxy connection failed. Check internet access and HTTP_PROXY/HTTPS_PROXY settings, then retry.';
  return null;
}

function formatCommandFailure(baseMessage: string, hint: string | null, logWritten: boolean) {
  if (!hint && !logWritten) return baseMessage;
  const normalized = baseMessage.trim();
  const lead = /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
  const parts = [lead];
  if (hint) parts.push(hint);
  if (logWritten) parts.push('See .runtime/local-error.log for redacted details.');
  return parts.join(' ');
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

async function stopRemainingGroup(child: ChildProcess) {
  try {
    signalGroup(child, 'SIGKILL');
  } catch (error) {
    // macOS can briefly return EPERM while reaping the last group member.
    // Retry once only after the parent has exited. Real denials still fail.
    if (
      process.platform !== 'darwin' ||
      (child.exitCode === null && child.signalCode === null) ||
      (error as NodeJS.ErrnoException).code !== 'EPERM'
    )
      throw error;
    await sleep(20);
    signalGroup(child, 'SIGKILL');
  }
}

type CommandFailureContext = {
  command: string;
  options: { root: string; message: string; env?: NodeJS.ProcessEnv; input?: string };
  stdout: string;
  stderr: string;
  exitLabel: string;
  fallbackDetail: string;
  spawnCode?: string;
};

async function buildCommandError(context: CommandFailureContext): Promise<LocalError> {
  const hasStderr = context.stderr.trim().length > 0;
  const hasStdout = context.stdout.trim().length > 0;
  const source = hasStderr ? 'stderr' : hasStdout ? 'stdout' : 'status';
  const raw = hasStderr ? context.stderr : hasStdout ? context.stdout : context.fallbackDetail;
  const redacted = redactDiagnostic(raw, collectOptionSecrets(context.options));
  const logWritten = await writeLocalErrorLog(context.options.root, {
    command: context.command,
    exitLabel: context.exitLabel,
    source,
    detail: redacted,
  });
  const hint = diagnosticHint(context.command, redacted, context.spawnCode);
  return new LocalError(formatCommandFailure(context.options.message, hint, logWritten));
}

function classifyExit(
  code: number | null,
  termSignal: NodeJS.Signals | null,
  overflow: boolean,
  timedOut: boolean,
): { exitLabel: string; fallbackDetail: string } {
  if (overflow)
    return {
      exitLabel: 'output-overflow',
      fallbackDetail: 'Command stdout exceeded the 256 KiB capture limit.',
    };
  if (timedOut) return { exitLabel: 'timed-out', fallbackDetail: 'Command timed out.' };
  return {
    exitLabel: code !== null ? `exit ${code}` : `signal ${termSignal ?? 'unknown'}`,
    fallbackDetail: 'No stderr or stdout output captured.',
  };
}

export async function runCommand(
  command: string,
  args: string[],
  options: {
    root: string;
    message: string;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    timeout?: number;
    input?: string;
  },
): Promise<string> {
  if (options.signal?.aborted)
    throw new LocalError('Cancelled. Saved configuration and database data were retained.');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.root,
      env: options.env ?? systemEnvironment(),
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '',
      overflow = false,
      stopped = false,
      timedOut = false,
      settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      signalGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => signalGroup(child, 'SIGKILL'), 3000);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeout ?? 120_000);
    options.signal?.addEventListener('abort', stop, { once: true });
    child.stdout!.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (stdout.length + text.length < MAX_STDOUT_BYTES) stdout += text;
      else {
        overflow = true;
        stop();
      }
    });
    // Capture bounded stderr for redacted failure logs; never echo raw output to the terminal.
    child.stderr!.on('data', (chunk: Buffer | string) => {
      stderr = appendBoundedTail(
        stderr,
        typeof chunk === 'string' ? chunk : chunk.toString('utf8'),
        MAX_STDERR_BYTES,
      );
    });
    child.stdin!.on('error', () => {});
    child.stdin!.end(options.input);
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', stop);
    };
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      cleanup();
      const code = error.code;
      void buildCommandError({
        command,
        options,
        stdout,
        stderr,
        exitLabel: code ? `spawn ${code}` : 'spawn error',
        fallbackDetail: `Spawn error: ${code ?? 'unknown'}`,
        spawnCode: code,
      }).then(reject);
    });
    child.once('close', (code, termSignal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (options.signal?.aborted) {
        reject(new LocalError('Cancelled. Saved configuration and database data were retained.'));
        return;
      }
      if (code !== 0 || stopped || overflow) {
        const exit = classifyExit(code, termSignal, overflow, timedOut);
        void buildCommandError({ command, options, stdout, stderr, ...exit }).then(reject);
        return;
      }
      resolve(stdout.trim());
    });
  });
}

export async function requireFreePort(port: number, purpose: string, hint?: string) {
  const suggestedPort = suggestWebPort(port);
  const extraHint =
    hint ??
    (purpose === 'the web application'
      ? `Set ATHLETE_PANEL_LOCAL_WEB_PORT=${suggestedPort} to use another port.`
      : undefined);
  const portUnavailableError = new LocalError(
    `Port ${port} is unavailable for ${purpose}. Stop the process using it, then retry.${extraHint ? ` ${extraHint}` : ''}`,
  );
  const somethingIsListening = await new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
  if (somethingIsListening) throw portUnavailableError;
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(portUnavailableError));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}

export async function expectedPnpmVersion(root: string): Promise<string> {
  let raw: string;
  try {
    raw = await readFile(join(root, 'package.json'), 'utf8');
  } catch {
    throw new LocalError(
      'Could not read package.json to check the required pnpm version. Run this command from the repository root.',
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LocalError('package.json is not valid JSON. Check the repository checkout.');
  }
  const packageManager =
    typeof parsed === 'object' && parsed !== null && 'packageManager' in parsed
      ? (parsed as { packageManager?: unknown }).packageManager
      : undefined;
  if (typeof packageManager !== 'string')
    throw new LocalError(
      'package.json does not declare a pnpm packageManager version. Check the repository checkout.',
    );
  const match = /^pnpm@([^\s+]+)(?:\+[^\s]+)?$/.exec(packageManager.trim());
  const version = match ? semver.parse(match[1]) : null;
  if (!version)
    throw new LocalError(
      'package.json declares an invalid pnpm packageManager version. Check the repository checkout.',
    );
  return version.version;
}

export function validatePnpmVersion(installed: string, expected: string): string | null {
  const expectedVersion = semver.parse(expected.trim());
  if (!expectedVersion)
    throw new LocalError('Expected pnpm version from package.json is not valid semver.');
  const installedVersion = semver.parse(installed.trim());
  const upgradeHint = `Run corepack enable or npm install --global pnpm@${expectedVersion.version}.`;
  if (!installedVersion)
    throw new LocalError(
      `Could not determine the installed pnpm version; pnpm ${expectedVersion.major}.x (recommended ${expectedVersion.version}) is required. ${upgradeHint}`,
    );
  if (
    installedVersion.major !== expectedVersion.major ||
    (installedVersion.prerelease.length > 0 && installedVersion.version !== expectedVersion.version)
  )
    throw new LocalError(
      `pnpm ${installedVersion.version} is not supported; pnpm ${expectedVersion.major}.x (recommended ${expectedVersion.version}) is required. ${upgradeHint}`,
    );
  if (installedVersion.version !== expectedVersion.version)
    return `Warning: using pnpm ${installedVersion.version}; package.json recommends pnpm ${expectedVersion.version} (corepack enable).`;
  return null;
}

export async function prerequisites(root: string, signal: AbortSignal) {
  if (process.platform === 'win32')
    throw new LocalError(
      'Use WSL2 with Node.js and Docker integration for these local commands on Windows.',
    );
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13))
    throw new LocalError('Install Node.js 22.13 or newer before setup.');
  const expected = await expectedPnpmVersion(root);
  const installed = await runCommand('pnpm', ['--version'], {
    root,
    signal,
    message: `pnpm is unavailable. Run corepack enable or npm install --global pnpm@${expected}, then retry.`,
  });
  const pnpmWarning = validatePnpmVersion(installed, expected);
  if (pnpmWarning) console.warn(pnpmWarning);
  await runCommand('docker', ['compose', 'version'], {
    root,
    signal,
    timeout: 15000,
    message: 'Docker Compose v2 is required. Install or update Docker Desktop/Engine.',
  });
  await runCommand('docker', ['info', '--format', '{{.ServerVersion}}'], {
    root,
    signal,
    timeout: 15000,
    message: 'Docker is not running or cannot be reached. Start Docker Desktop/Engine, then retry.',
  });
}

export async function existingLocalStorage(root: string, signal: AbortSignal) {
  const options = {
    root,
    signal,
    message: 'Cannot inspect local Docker storage. Check Docker before continuing.',
  };
  const volume = await runCommand(
    'docker',
    ['volume', 'ls', '--filter', 'name=^athlete-panel-local_database$', '--format', '{{.Name}}'],
    options,
  );
  const labelled = await runCommand(
    'docker',
    ['volume', 'ls', '--filter', 'label=com.athlete-panel.local=true', '--format', '{{.Name}}'],
    options,
  );
  const containers = await runCommand(
    'docker',
    [
      'ps',
      '-a',
      '--filter',
      'label=com.docker.compose.project=athlete-panel-local',
      '--format',
      '{{.ID}}',
    ],
    options,
  );
  return Boolean(volume || labelled || containers);
}

export async function startDatabase(root: string, config: LocalConfig, signal: AbortSignal) {
  // Ignore ambient COMPOSE_* and database variables; .env is the sole source.
  const args = ['compose', '--env-file', '.env', '-p', config.project, '-f', 'compose.local.yml'];
  const env = { ...systemEnvironment(), ...config.values };
  const options = {
    root,
    signal,
    env,
    message: 'Could not inspect the local database container. Check Docker and compose.local.yml.',
  };
  const running = await runCommand(
    'docker',
    [...args, 'ps', '--status', 'running', '-q', 'db'],
    options,
  );
  if (!running) await requireFreePort(config.databasePort, 'PostgreSQL');
  await runCommand('docker', [...args, 'up', '-d', '--wait', '--wait-timeout', '60', 'db'], {
    root,
    signal,
    env,
    timeout: 180_000,
    message: `PostgreSQL could not start. Check Docker, network access for the image download, and port ${config.databasePort}. Saved data was retained.`,
  });
}

type Service = {
  name: string;
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};

/** Stop process groups so Next/tsx descendants cannot survive a failed sibling or Ctrl+C. */
export async function supervise(
  services: Service[],
  signal: AbortSignal,
  graceMs = 40000,
): Promise<void> {
  if (signal.aborted) return;
  const children: ChildProcess[] = [];
  const exited: Promise<void>[] = [];
  let resolveStop!: (reason: string | null) => void;
  const stopped = new Promise<string | null>((resolve) => {
    resolveStop = resolve;
  });
  const onAbort = () => resolveStop(null);
  signal.addEventListener('abort', onAbort, { once: true });
  let failure: string | null;
  try {
    for (const service of services) {
      const child = spawn(service.command, service.args, {
        cwd: service.cwd,
        env: service.env,
        detached: true,
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      children.push(child);
      exited.push(
        new Promise((resolve) => {
          child.once('error', () => {
            resolveStop(`${service.name} could not start. Check installed dependencies and retry.`);
            resolve();
          });
          child.once('exit', () => {
            resolveStop(
              `${service.name} stopped unexpectedly. Application processes have been stopped. Review the output above.`,
            );
            resolve();
          });
        }),
      );
    }
    failure = await stopped;
  } finally {
    signal.removeEventListener('abort', onAbort);
    children.forEach((child) => signalGroup(child, 'SIGTERM'));
    const timer = new AbortController();
    await Promise.race([
      Promise.all(exited),
      sleep(graceMs, undefined, { signal: timer.signal }).catch(() => {}),
    ]);
    timer.abort();
    // Also kill any orphaned descendants in a group whose original parent exited.
    await Promise.all(children.map(stopRemainingGroup));
    await Promise.all(exited);
  }
  if (failure && !signal.aborted) throw new LocalError(failure);
}
