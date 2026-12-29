import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

it('replaces only the selected profile after approval of the matching request', async () => {
  const home = await mkdtemp(join(tmpdir(), 'athlete-panel-reconnect-'));
  const fetch = vi.fn();
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('ATHLETE_PANEL_AGENT_RELEASE', 'test');
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  try {
    vi.resetModules();
    const { instanceConfigPath, runAgentCli, savePrivateFile } =
      await import('../../scripts/lib/agent-client');
    const a = { url: 'https://training.example', token: 'A'.repeat(43) };
    const b = { url: 'https://other.example', token: 'B'.repeat(43) };
    const profile = instanceConfigPath(a.url);
    for (const saved of [a, b]) {
      const path = instanceConfigPath(saved.url);
      await savePrivateFile(path, JSON.stringify(saved));
      await savePrivateFile(path + '.history-review.json', 'review for ' + saved.url);
    }
    const args = ['connect', '--url', a.url, '--no-open', '--label', 'My coach'];
    const expiresAt = '2099-01-01T00:00:00Z';
    const grant = {
      id: randomUUID(),
      label: 'My coach',
      expiresAt,
      version: 2,
      history: {
        from: null,
        to: '2026-10-12',
        includeNotes: false,
        categories: ['training'],
        weekStartsOn: 1,
      },
      planning: null,
    };
    for (const outcome of ['cancelled', 'mismatched', 'approved']) {
      const id = randomUUID();
      const token = outcome[0]!.repeat(43);
      fetch.mockClear();
      fetch
        .mockResolvedValueOnce(Response.json({ error: { code: 'invalid_grant' } }, { status: 401 }))
        .mockResolvedValueOnce(
          Response.json({ id, token, code: '1234-ABCD', expiresAt, pollIntervalSeconds: 2 }),
        )
        .mockResolvedValueOnce(
          Response.json({
            id: outcome === 'mismatched' ? randomUUID() : id,
            label: grant.label,
            expiresAt,
            ...(outcome === 'cancelled'
              ? { status: 'cancelled', grant: null }
              : { status: 'approved', role: 'Analyse', grant }),
          }),
        );
      if (outcome === 'approved') {
        await runAgentCli(args);
        expect(JSON.parse(await readFile(profile, 'utf8'))).toEqual({
          url: a.url,
          token,
          expiresAt,
          grantId: grant.id,
        });
        expect(fetch).toHaveBeenCalledTimes(3);
      } else {
        fetch.mockResolvedValueOnce(Response.json({ ok: true }));
        await expect(runAgentCli(args)).rejects.toThrow(
          outcome === 'cancelled' ? 'cancelled' : 'different request',
        );
        expect(fetch).toHaveBeenLastCalledWith(
          a.url + '/api/agent/connect-cancel',
          expect.objectContaining({
            headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
          }),
        );
        expect(await readFile(profile, 'utf8')).toBe(JSON.stringify(a));
        expect(await readFile(profile + '.history-review.json', 'utf8')).toBe(
          'review for ' + a.url,
        );
      }
      expect(fetch.mock.calls.slice(0, 3).map(([url, options]) => [url, options.method])).toEqual([
        [a.url + '/api/agent/access', 'GET'],
        [a.url + '/api/agent/connect', 'POST'],
        [a.url + '/api/agent/connect', 'GET'],
      ]);
      for (const [, options] of fetch.mock.calls.slice(0, 3))
        expect(options.headers['X-Athlete-Panel-Protocol']).toBe('1');
      expect(log.mock.calls.flat().join(' ')).not.toContain(token);
      expect(await readFile(instanceConfigPath(b.url), 'utf8')).toBe(JSON.stringify(b));
      expect(await readFile(instanceConfigPath(b.url) + '.history-review.json', 'utf8')).toBe(
        'review for ' + b.url,
      );
    }
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
    await rm(home, { recursive: true, force: true });
  }
}, 15000);

it('reads source information only from the selected instance and rejects stale or unsafe results', async () => {
  const home = await mkdtemp(join(tmpdir(), 'athlete-panel-source-'));
  const url = 'https://training.example';
  const token = 'A'.repeat(43);
  const build = { version: '1.2.3', kind: 'commit', revision: 'a'.repeat(40) };
  const fetch = vi.fn(async () => Response.json(build));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('ATHLETE_PANEL_AGENT_RELEASE', build.version);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  try {
    vi.resetModules();
    const { instanceConfigPath, runAgentCli, savePrivateFile } =
      await import('../../scripts/lib/agent-client');
    await savePrivateFile(instanceConfigPath(url), JSON.stringify({ url, token }));
    const file = join(home, 'info.json');
    const args = ['source-info', '--url', url, '--out', file];
    await expect(runAgentCli(['source-info'])).rejects.toThrow('--url');
    await expect(runAgentCli([...args, '--file', 'unused'])).rejects.toThrow('no filters');
    expect(fetch).not.toHaveBeenCalled();
    await runAgentCli(args);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url + '/api/agent/source-info',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
      }),
    );
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(build);
    await rm(file);
    for (const invalid of [
      { ...build, revision: 'main' },
      { ...build, revision: 'a'.repeat(12) },
      { ...build, repository: 'https://untrusted.example' },
      { ...build, kind: 'source', revision: 'a'.repeat(64) },
    ]) {
      fetch.mockResolvedValueOnce(Response.json(invalid));
      await expect(runAgentCli(args)).rejects.toThrow('Invalid source information');
    }
    fetch.mockResolvedValueOnce(Response.json({ ...build, version: '1.2.4' }));
    await expect(runAgentCli(args)).rejects.toThrow('Refresh the setup guide');
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
    await rm(home, { recursive: true, force: true });
  }
});

it('rejects a misplaced standalone profile before any request and disconnects only the chosen instance', async () => {
  const home = await mkdtemp(join(tmpdir(), 'athlete-panel-origins-'));
  const fetch = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('ATHLETE_PANEL_AGENT_RELEASE', 'test');
  vi.stubEnv('HOME', home);
  try {
    // Load the standalone branch after setting its build constant and temporary home.
    const { instanceConfigPath, runAgentCli, savePrivateFile } =
      await import('../../scripts/lib/agent-client');
    const a = { url: 'https://training.example', token: 'A'.repeat(43) };
    const b = { url: 'https://demo.example', token: 'B'.repeat(43) };
    const profileA = instanceConfigPath(a.url, home);
    const profileB = instanceConfigPath(b.url, home);
    expect(instanceConfigPath(a.url)).toBe(profileA);
    await savePrivateFile(profileA, JSON.stringify(a));
    await savePrivateFile(profileB, JSON.stringify(a));
    await expect(runAgentCli(['disconnect', '--url', b.url])).rejects.toThrow(
      'belongs to another instance',
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(await readFile(profileB, 'utf8')).toBe(JSON.stringify(a));

    await savePrivateFile(profileB, JSON.stringify(b));
    await savePrivateFile(profileB + '.history-review.json', 'synthetic review');
    await runAgentCli(['disconnect', '--url', a.url]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      a.url + '/api/agent/connect-cancel',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer ' + a.token }),
      }),
    );
    await expect(readFile(profileA)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(profileB, 'utf8')).toBe(JSON.stringify(b));
    expect(await readFile(profileB + '.history-review.json', 'utf8')).toBe('synthetic review');
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(home, { recursive: true, force: true });
  }
});
