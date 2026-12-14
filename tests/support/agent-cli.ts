import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import pkg from '../../package.json' with { type: 'json' };

const { version } = pkg;

export async function cli(origin: string, config: string, args: string[]) {
  return run(['--import', 'tsx', 'scripts/agent.ts', ...args], resolve('.'), {
    ...process.env,
    ATHLETE_PANEL_AGENT_CONFIG: config,
    APP_ORIGIN: origin,
  });
}

function run(args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (data) => {
    output += data.toString();
  });
  child.stderr.on('data', (data) => {
    output += data.toString();
  });
  const done = new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { child, done, output: () => output };
}

// Fetch the same public assets as a signed-out agent. Do not inherit checkout
// dependencies, the developer's home, database configuration or pnpm's PATH.
export async function standaloneAgent(origin: string) {
  const base = origin + '/agent-setup/';
  async function asset(file: string) {
    const response = await fetch(base + file, { redirect: 'error' });
    expect(response.status, file).toBe(200);
    return response.text();
  }
  const cli = await asset('athlete-panel.mjs');
  const guide = await asset('start.md');
  expect(guide).toContain('Athlete Panel v' + version);
  expect(guide).toContain(createHash('sha256').update(cli).digest('hex'));
  const files = ['start.md', 'planning.md', 'coaching.md', 'contracts.json', 'athlete-panel.mjs'];
  for (const text of [guide, await asset('planning.md'), await asset('coaching.md')]) {
    expect(text).not.toMatch(/pnpm agent|AGENTS\.md|\.\.\/|\{\{/);
    for (const match of text.matchAll(/\]\(([^)#]+)/g)) expect(files).toContain(match[1]);
  }
  const schemas = JSON.parse(await asset('contracts.json'));
  expect(schemas.agentProposal.properties.commands).toBeDefined();
  expect(schemas.agentCommands.items).toBeDefined();
  const home = await mkdtemp(join(tmpdir(), 'athlete-panel-standalone-'));
  await writeFile(join(home, 'athlete-panel.mjs'), cli);
  const invoke = (...args: string[]) =>
    run(['athlete-panel.mjs', '--url', origin, ...args], home, {
      HOME: home,
      USERPROFILE: home,
      NODE_ENV: 'test',
      PATH: '',
    });
  async function success(...args: string[]) {
    const result = invoke(...args);
    const code = await result.done;
    expect(code, result.output()).toBe(0);
    return result.output();
  }
  return {
    invoke,
    success,
    async propose(title: string) {
      await success('context', '--out', 'context.json');
      const { contextDigest, scope } = JSON.parse(
        await readFile(join(home, 'context.json'), 'utf8'),
      );
      const proposal = {
        contextDigest,
        idempotencyKey: randomUUID(),
        summary: title,
        commands: [
          {
            action: 'workout.create',
            values: {
              title,
              sport: 'cycling',
              durationSeconds: 1800,
              schedule: { kind: 'independent', date: scope.from },
            },
          },
        ],
      };
      await writeFile(join(home, 'proposal.json'), JSON.stringify(proposal));
      await success('propose', '--check', '--file', 'proposal.json');
      const submitted = await success('propose', '--file', 'proposal.json');
      const { id } = JSON.parse(submitted);
      expect(id).toBeTruthy();
      return id as string;
    },
    dispose: () => rm(home, { recursive: true, force: true }),
  };
}

export async function checkSetupDialog(page: Page, origin: string, capture: string) {
  const dialog = page.getByRole('dialog', { name: 'Connect your agent' });
  await expect(page.locator('link[rel="help"][title="Athlete Panel agent setup"]')).toHaveAttribute(
    'href',
    '/agent-setup/start.md',
  );
  await expect(dialog).toContainText('Connect to Athlete Panel v' + version);
  await expect(dialog).toContainText(origin + '/agent-setup/start.md');
  await expect(dialog.getByRole('button', { name: 'Copy instructions' })).toBeEnabled();
  await page.screenshot({ path: `.runtime/browser/${capture}.png`, animations: 'disabled' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value;
        },
      },
    });
  });
  await dialog.getByRole('button', { name: 'Copy instructions' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-copied',
    `Connect to Athlete Panel v${version} using the setup instructions at ${origin}/agent-setup/start.md`,
  );
  await dialog.getByText('Connect manually in a terminal').click();
  await expect(dialog.getByRole('link', { name: /Download the CLI/ })).toHaveAttribute(
    'href',
    '/agent-setup/athlete-panel.mjs',
  );
  await expect(dialog).toContainText('node athlete-panel.mjs --url ' + origin + ' connect');
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Done' }).click();
}
