import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  agentConfigPath,
  instanceConfigPath,
  instanceOrigin,
  runAgentCli,
  savePrivateFile,
} from '../../scripts/lib/agent-client';

describe('agent CLI credential handling', () => {
  it('does not import manually supplied tokens', async () => {
    await expect(
      runAgentCli(['configure', '--token-stdin', '--url', 'https://training.example']),
    ).rejects.toThrow();
  });
  it('rechecks the saved identity after local expiry and never pairs over a denial or mismatched response', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-reuse-'));
    const config = join(directory, 'profile.json');
    const url = 'https://training.example';
    const token = 'X'.repeat(43);
    const grantId = '848985aa-9b71-4923-86ed-30da3b4ebcf5';
    const prior = JSON.stringify({ url, token, grantId, expiresAt: '2000-01-01T00:00:00Z' });
    const grant = {
      id: grantId,
      label: 'Shared label',
      version: 2,
      history: null,
      planning: { from: '2026-10-01', to: '2026-10-12', includeNotes: false },
      expiresAt: '2099-01-01T00:00:00Z',
    };
    const access = { grant, today: '2026-10-12' };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(access))
      .mockResolvedValueOnce(
        Response.json({
          ...access,
          grant: { ...grant, id: 'c58c5a43-393d-476f-b1c4-78f7364f38ad' },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'forbidden', message: 'Denied' } }, { status: 403 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: 'invalid_grant', message: 'Scope changed' } },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'unauthorized', message: 'Proxy error' } }, { status: 401 }),
      )
      .mockRejectedValueOnce(new Error(token));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', config);
    vi.stubGlobal('fetch', fetch);
    try {
      await savePrivateFile(config, prior);
      const args = ['connect', '--no-open', '--label', 'Different name'];
      await runAgentCli(args);
      expect(log.mock.calls.flat().join(' ')).toContain('Already connected');
      expect(log.mock.calls.flat().join(' ')).not.toContain(token);
      await expect(runAgentCli(args)).rejects.toThrow('Cannot verify');
      await expect(runAgentCli(args)).rejects.toThrow('Denied');
      await expect(runAgentCli(args)).rejects.toThrow('Scope changed');
      await expect(runAgentCli(args)).rejects.toThrow('Proxy error');
      await expect(runAgentCli(args)).rejects.toThrow('Cannot reach');
      await expect(runAgentCli([...args, '--url', 'https://other.example'])).rejects.toThrow(
        'ATHLETE_PANEL_AGENT_CONFIG',
      );
      expect(fetch).toHaveBeenCalledTimes(6);
      for (const [target, init] of fetch.mock.calls) {
        expect(target).toBe(url + '/api/agent/access');
        expect(init).toMatchObject({
          method: 'GET',
          redirect: 'error',
          headers: { Authorization: 'Bearer ' + token },
        });
      }
      expect(await readFile(config, 'utf8')).toBe(prior);
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('keys standalone credentials by normalized origin and leaves checkout settings alone', async () => {
    const home = '/synthetic';
    const privateProfile = instanceConfigPath('https://training.example', home);
    expect(instanceConfigPath('https://TRAINING.example:443/', home)).toBe(privateProfile);
    expect(privateProfile).not.toBe(await agentConfigPath({}, home));
    expect(privateProfile).not.toBe(instanceConfigPath('https://demo.example', home));
    expect(instanceConfigPath('http://127.0.0.1:3000', home)).not.toBe(
      instanceConfigPath('http://127.0.0.1:3001', home),
    );
    expect(() => instanceConfigPath('https://training.example/path', home)).toThrow();
  });

  it('uses the standard credential location unless an explicit path is configured', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
    try {
      expect(await agentConfigPath({}, directory)).toBe(
        join(directory, '.config/athlete-panel/agent.json'),
      );
      const custom = join(directory, 'custom.json');
      expect(await agentConfigPath({ ATHLETE_PANEL_AGENT_CONFIG: custom }, directory)).toBe(custom);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('accepts HTTPS and loopback HTTP without permitting credential-bearing or non-HTTP URLs', () => {
    expect(instanceOrigin('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(instanceOrigin('https://training.example/')).toBe('https://training.example');
    for (const url of [
      'http://training.example',
      'ftp://localhost',
      'file:///etc/passwd',
      'https://user:password@training.example',
      'https://training.example/path',
      'https://training.example/?token=secret',
      'https://training.example/#secret',
    ])
      expect(() => instanceOrigin(url)).toThrow();
  });
  it('writes and replaces credentials atomically with private permissions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
    try {
      const file = join(directory, 'agent.json');
      await writeFile(file, 'old credential', { mode: 0o644 });
      await savePrivateFile(file, 'synthetic replacement');
      expect(await readFile(file, 'utf8')).toBe('synthetic replacement');
      if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
      await expect(savePrivateFile(directory, 'cannot replace directory')).rejects.toThrow();
      expect(await readFile(file, 'utf8')).toBe('synthetic replacement');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reads a saved connection back and revokes it on disconnect on every platform', async () => {
    const home = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
    const url = 'http://127.0.0.1:3000';
    const config = instanceConfigPath(url, home);
    // Only the downloadable build offers disconnect.
    vi.stubGlobal('ATHLETE_PANEL_AGENT_RELEASE', '0.0.0');
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.resetModules();
      const release = await import('../../scripts/lib/agent-client');
      await release.savePrivateFile(config, JSON.stringify({ url, token: 'A'.repeat(43) }));
      await release.runAgentCli(['disconnect', '--url', url]);
      expect(fetch).toHaveBeenCalledWith(
        `${url}/api/agent/connect-cancel`,
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `Bearer ${'A'.repeat(43)}` }),
        }),
      );
      await expect(stat(config)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await rm(home, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a connection file that other accounts can read',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
      const file = join(directory, 'agent.json');
      await writeFile(file, '{}');
      await chmod(file, 0o644);
      vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', file);
      try {
        await expect(runAgentCli(['context', '--out', '-'])).rejects.toThrow('chmod 600');
      } finally {
        vi.unstubAllEnvs();
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
});

describe('agent CLI server errors', () => {
  it('rejects retired enrollment flags before starting a connection', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
    vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', join(directory, 'missing.json'));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(runAgentCli(['connect', '--log-weights', '2026-02-30'])).rejects.toThrow(
        /unknown option/i,
      );
      await expect(
        runAgentCli(['connect', '--log-weights', '2026-12-02', '--log-workout', '2026-12-02']),
      ).rejects.toThrow(/unknown option/i);
      await expect(runAgentCli(['context', '--log-workout', '2026-12-02'])).rejects.toThrow(
        /unknown option/i,
      );
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await rm(directory, { recursive: true, force: true });
    }
  });

  const workoutId = '00000000-0000-4000-8000-000000000119';
  const proposalBody = {
    idempotencyKey: '00000000-0000-4000-8000-000000000120',
    contextDigest: '0'.repeat(64),
    summary: 'Rename the Zwift ride',
    requirements: { zwiftWorkoutIds: [workoutId] },
    commands: [
      { action: 'workout.update', id: workoutId, expectedRevision: 1, values: { title: 'Tempo' } },
    ],
  };

  async function proposeWithServerError(error: unknown, flags: string[] = [], status = 400) {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-agent-'));
    const config = join(directory, 'agent.json');
    const proposal = join(directory, 'proposal.json');
    await savePrivateFile(
      config,
      JSON.stringify({ url: 'http://127.0.0.1:3000', token: 'A'.repeat(43) }),
    );
    await writeFile(proposal, JSON.stringify(proposalBody));
    vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', config);
    const fetch = vi.fn(async () => Response.json({ error }, { status }));
    vi.stubGlobal('fetch', fetch);
    try {
      const thrown = await runAgentCli(['propose', ...flags, '--file', proposal]).catch(
        (err: Error) => err,
      );
      return { thrown, fetch };
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  }

  it('points to the saved checkout origin on a retired grant without reconnecting or retrying', async () => {
    const { thrown, fetch } = await proposeWithServerError({ code: 'invalid_grant' }, [], 401);
    expect(thrown).toMatchObject({
      code: 'invalid_grant',
      message: expect.stringContaining('pnpm agent connect --url http://127.0.0.1:3000'),
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:3000/api/agent/propose',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('requires an explicit output file and rejects invalid library downloads before writing anything', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-download-'));
    const config = join(directory, 'agent.json'),
      file = join(directory, 'copy.pdf');
    await savePrivateFile(
      config,
      JSON.stringify({ url: 'http://127.0.0.1:3000', token: 'A'.repeat(43) }),
    );
    vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', config);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const args = ['file-download', '--id', workoutId, '--revision', '1'];
    try {
      await expect(runAgentCli(args)).rejects.toThrow('--out');
      await expect(runAgentCli([...args, '--out', '-'])).rejects.toThrow('--out');
      expect(fetch).not.toHaveBeenCalled();
      const headers = { 'Content-Type': 'application/pdf', 'X-File-SHA256': '0'.repeat(64) };
      fetch
        .mockResolvedValueOnce(new Response('broken', { headers }))
        .mockResolvedValueOnce(
          new Response('not a file', { headers: { 'Content-Type': 'text/html' } }),
        )
        .mockResolvedValueOnce(new Response(new Uint8Array(20 * 1024 * 1024 + 1), { headers }));
      for (const message of [
        'Incomplete library download',
        'Invalid library download',
        'exceeds 20 MiB',
      ]) {
        await expect(runAgentCli([...args, '--out', file])).rejects.toThrow(message);
        await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('prints the path and message of each validation issue', async () => {
    const { thrown } = await proposeWithServerError({
      code: 'validation',
      message: 'Check the submitted values.',
      details: [
        { path: ['commands', 0, 'values', 'title'], message: 'Too small' },
        { path: ['summary'], message: 'Required' },
      ],
    });
    expect(thrown).toMatchObject({
      message:
        'Check the submitted values.\n  commands.0.values.title: Too small\n  summary: Required',
    });
  });

  it.each([
    { flags: ['--check'], endpoint: 'propose-check' },
    { flags: [], endpoint: 'propose' },
  ])(
    'posts only to $endpoint with a 60-second timeout and reports Zwift field errors',
    async ({ flags, endpoint }) => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      try {
        const { thrown, fetch } = await proposeWithServerError(
          {
            code: 'zwift_incompatible',
            message: 'Workout needs a timed ending.',
            details: [
              {
                path: ['workouts', workoutId, 'steps', '1', 'steps', '0', 'endsOnLapButton'],
                message: 'Choose a timed ending.',
              },
              { path: ['profile', 'ftpWatts'], message: 'Set your cycling FTP.' },
            ],
          },
          flags,
        );
        expect(timeout).toHaveBeenCalledExactlyOnceWith(60_000);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(
          'http://127.0.0.1:3000/api/agent/' + endpoint,
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify(proposalBody),
            signal: timeout.mock.results[0]!.value,
          }),
        );
        expect(thrown).toMatchObject({
          code: 'zwift_incompatible',
          message: [
            'Workout needs a timed ending.',
            `  workouts.${workoutId}.steps.1.steps.0.endsOnLapButton: Choose a timed ending.`,
            '  profile.ftpWatts: Set your cycling FTP.',
          ].join('\n'),
        });
      } finally {
        timeout.mockRestore();
      }
    },
  );

  it('prints only the message for other errors', async () => {
    const { thrown } = await proposeWithServerError({
      code: 'stale_context',
      message: 'The context changed.',
      details: { changed: ['plans'] },
    });
    expect(thrown).toMatchObject({ message: 'The context changed.' });
  });
});
