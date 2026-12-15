import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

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
