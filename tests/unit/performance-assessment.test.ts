import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { expect, it, vi } from 'vitest';
import { runAgentCli, savePrivateFile } from '../../scripts/lib/agent-client';

const reference = resolve(
  '.agents/skills/athlete-panel-training-coaching/references/performance-assessment.md',
);

it('routes both entry points and generated adapters to the same assessment', async () => {
  for (const root of ['.agents', '.claude'])
    for (const name of ['coaching', 'planning']) {
      const file = resolve(root, 'skills/athlete-panel-training-' + name, 'SKILL.md');
      const links = [...(await readFile(file, 'utf8')).matchAll(/\]\(([^)]+)\)/g)];
      expect(links.map(([, path]) => resolve(dirname(file), path))).toContain(reference);
    }
});

it('uses available read operations before the separate draft and check sequence', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runAgentCli(['--help']);
    const help = log.mock.calls.flat().join('\n');
    const operations = new Set(
      [...help.matchAll(/^pnpm agent ([\w-]+)/gm)].map(([, verb]) => verb),
    );
    const guide = await readFile(reference, 'utf8');
    const [reads, draft] = guide.split('## Only on a separate request');
    const commands = (section: string) =>
      [...section.matchAll(/`([^`\n]+)`/g)]
        .map(([, text]) => text.split(' '))
        .filter(([verb, arg]) => operations.has(verb) || arg?.startsWith('--'));
    const steps = commands(reads);
    expect(steps.slice(0, 2).map((args) => args.slice(0, 2))).toEqual([
      ['history', 'discover'],
      ['history', 'summary'],
    ]);
    const allowed = [
      'history',
      'coaching-history',
      'race-overview',
      'strength-history',
      'benchmarks',
      'activity-comparison-options',
      'activity-comparison',
      'race-history',
      'race-comparison',
    ];
    expect(new Set(steps.map(([verb]) => verb))).toEqual(new Set(allowed));
    for (const verb of allowed) expect(operations.has(verb), verb).toBe(true);
    expect(steps.findIndex(([verb]) => verb === 'race-history')).toBeLessThan(
      steps.findIndex(([verb]) => verb === 'race-comparison'),
    );
    expect(steps.filter(([verb]) => verb === 'benchmarks')).toEqual([
      ['benchmarks', '--file', 'definitions.json'],
      ['benchmarks', '--file', 'results.json'],
    ]);
    expect(steps.filter(([verb]) => verb.startsWith('activity-comparison'))).toEqual([
      ['activity-comparison-options', '--file', 'options.json'],
      ['activity-comparison', '--file', 'comparison.json'],
      ['activity-comparison', '--file', 'attempts.json'],
    ]);
    expect(reads).toContain('matches[].improved');
    expect(reads).toContain('result.pairs[].id');
    expect(draft).toContain('activityEvidence');
    expect(draft).toContain('evidence.protocol');
    expect(commands(draft)).toEqual([
      ['context'],
      ['propose', '--check', '--file', 'proposal.json'],
      ['propose', '--file', 'proposal.json'],
    ]);
  } finally {
    log.mockRestore();
  }
});

it('reads decisions with a scoped GET and refuses unsupported filters before contacting the server', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'assessment-'));
  const config = join(dir, 'agent.json');
  const url = 'https://training.example';
  const fetch = vi.fn(async () => Response.json([]));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', config);
  try {
    await savePrivateFile(config, JSON.stringify({ url, token: 'A'.repeat(43) }));
    await expect(runAgentCli(['coaching-history', '--from', '2026-01-01'])).rejects.toThrow(
      'filters',
    );
    expect(fetch).not.toHaveBeenCalled();
    const out = join(dir, 'decisions.json');
    await runAgentCli(['coaching-history', '--out', out]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url + '/api/agent/coaching-history',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer ' + 'A'.repeat(43) }),
      }),
    );
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});
