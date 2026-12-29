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

async function checkStandaloneSchemas(schemas: Record<string, unknown>) {
  const reference = JSON.parse(await readFile('docs/reference/contracts.json', 'utf8'));
  for (const key of [
    'agentSourceInfo',
    'history',
    'weeklyReviewQuery',
    'weeklyReview',
    'weeklyPreview',
    'agentCoachingHistory',
    'benchmarkQuery',
    'benchmarkPage',
    'benchmarkAttemptRef',
    'benchmarkCommand',
    'conditionTarget',
    'effortConditions',
    'conditionCommand',
    'conditionGrouping',
    'activitySamplesQuery',
    'activitySamplesResult',
    'activityComparisonRequest',
    'activityComparisonQuery',
    'activityComparisonResult',
    'activityComparisonOptionsQuery',
    'activityComparisonOptions',
  ]) {
    expect(schemas[key], key).toBeDefined();
    expect(schemas[key], key).toEqual(reference[key]);
  }
}

async function checkSetupGuides(guide: string, asset: (file: string) => Promise<string>) {
  expect(guide).toContain('](troubleshooting.md)');
  const troubleshooting = await asset('troubleshooting.md');
  const coaching = await asset('coaching.md');
  const planning = await asset('planning.md');
  const thresholds = await asset('threshold-tests.md');
  expect(thresholds).toContain('node athlete-panel.mjs --url ORIGIN activity-samples');
  expect(guide).toContain('](threshold-tests.md)');
  expect(planning).toContain('race-matches --batch N');
  expect(troubleshooting).toContain('`node athlete-panel.mjs --url ORIGIN source-info`');
  expect(troubleshooting).toContain('](contracts.json)');
  const files = [
    'start.md',
    'planning.md',
    'coaching.md',
    'threshold-tests.md',
    'troubleshooting.md',
    'contracts.json',
    'athlete-panel.mjs',
  ];
  for (const text of [guide, planning, coaching, troubleshooting, thresholds]) {
    expect(text).not.toMatch(/pnpm agent|AGENTS\.md|\.\.\/|\{\{/);
    for (const [, file] of text.matchAll(/\]\(([^)#]+)/g)) {
      if (file.startsWith('references/')) {
        expect(await asset(file)).not.toMatch(/\.\.\/SKILL\.md|\.agents\//);
      } else if (file.startsWith('https://') && text === thresholds) {
        expect([
          'https://uphillathlete.com/aerobic-training/heart-rate-drift/',
          'https://uphillathlete.com/aerobic-training/diy-anaerobic-test/',
        ]).toContain(file);
      } else if (file.startsWith('https://')) {
        expect(text).toBe(troubleshooting);
        expect(file).toBe('https://github.com/bidulelabs/athlete-panel/security/advisories/new');
      } else expect(files).toContain(file);
    }
  }
  expect(coaching).toContain('references/equipment-selection.md');
  expect(coaching).toContain('references/weekly-review.md');
  expect(await asset('references/weekly-review.md')).toContain('../coaching.md');
  expect(coaching).toContain('references/fueling.md');
  expect(await asset('references/fueling.md')).toContain('fuelingEvidence');
  expect(coaching).toContain('references/performance-assessment.md');
  expect(await asset('references/performance-assessment.md')).toContain('../coaching.md');
  expect(await asset('references/equipment-selection.md')).toContain('Check quantity');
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
  const sha256 = createHash('sha256').update(cli).digest('hex');
  expect(guide).toContain(sha256);
  expect(JSON.parse(await asset('cli.json'))).toEqual({ version, sha256 });
  await checkSetupGuides(guide, asset);
  const schemas = JSON.parse(await asset('contracts.json'));
  await checkStandaloneSchemas(schemas);
  expect(schemas.fuelingReview.properties.fuelingEvidence).toBeDefined();
  expect(schemas.history.response.properties.reviewToken).toBeDefined();
  expect(schemas.agentCoachingHistory.maxItems).toBe(10);
  expect(JSON.stringify(schemas.agentCommands)).toContain('equipmentPreferences.update');
  expect(schemas.agentRaceMatches.properties.races).toBeDefined();
  expect(schemas.agentRaceMatches.properties.nextBatch).toBeDefined();
  expect(JSON.stringify(schemas.agentCommands)).toContain('raceLink.set');
  expect(schemas.agentLibraryQuery.properties.search).toBeDefined();
  expect(schemas.agentLibraryResult.properties.items).toBeDefined();
  expect(schemas.agentFileDownload.properties.revision).toBeDefined();
  expect(schemas.agentProposal.properties.libraryRevisions).toBeDefined();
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
    home,
    invoke,
    success,
    async checkSourceInfo(page: Page) {
      const workspace = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25');
      const { applicationVersion: build } = await workspace.json();
      expect(JSON.parse(await success('source-info'))).toEqual(
        build.kind === 'commit' ? build : { version: build.version, kind: build.kind },
      );
      for (const text of [cli, guide, await asset('troubleshooting.md')])
        expect(text).not.toContain(build.revision);
    },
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
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const prompt = `Connect to Athlete Panel v${version} using the setup instructions at ${origin}/agent-setup/start.md`;
  const current = dialog.locator('[aria-current="step"]');
  const screenshot = async (suffix = '') => {
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({
      path: `.runtime/browser/${capture}${suffix}.png`,
      animations: 'disabled',
    });
  };
  await expect(current).toHaveText(/Copy$/);
  const title = dialog.getByRole('heading', { name: 'Copy the setup message' });
  await expect(title).toBeVisible();
  expect(
    await title.evaluate(
      (el) => el.clientHeight <= 2 * parseFloat(getComputedStyle(el).lineHeight),
    ),
  ).toBe(true);
  await expect(dialog.getByText(prompt)).toBeHidden();
  await expect(button('Copy & continue')).toBeEnabled();
  await screenshot();
  await button('Preview message').click();
  await expect(dialog.getByText(prompt)).toBeVisible();
  await expect(dialog).toContainText('Node.js 22.13');
  await button('Preview message').click();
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
  await button('Use a terminal').click();
  await expect(dialog.getByRole('link', { name: /Download the CLI/ })).toHaveAttribute(
    'href',
    '/agent-setup/athlete-panel.mjs',
  );
  const cli = await page.request.get('/agent-setup/athlete-panel.mjs');
  expect(cli.ok()).toBe(true);
  const sha256 = createHash('sha256')
    .update(await cli.body())
    .digest('hex');
  const command = `echo '${sha256}  athlete-panel.mjs' | shasum -a 256 -c - && node athlete-panel.mjs --url ${origin} connect`;
  await expect(dialog.locator('.token-reveal')).toHaveText(command);
  await expect(dialog.getByRole('link', { name: 'setup guide' })).toHaveAttribute(
    'href',
    origin + '/agent-setup/start.md',
  );
  await button('Copy command').click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', command);
  await screenshot('-terminal');
  await button('Previous step').click();
  await button('Copy & continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', prompt);
  await expect(current).toHaveText(/Paste$/);
  await expect(dialog.getByRole('heading', { name: 'Send it to your agent' })).toBeFocused();
  await screenshot('-paste');
  await button('Copy again').click();
  await expect(button('Copied again')).toBeVisible();
  await button('I’ve sent it').click();
  await expect(current).toHaveText(/Approve$/);
  await expect(dialog.getByRole('heading', { name: 'Approve access' })).toBeFocused();
  await screenshot('-approve');
  await button('Previous step').click();
  await expect(current).toHaveText(/Paste$/);
  await button('I’ve sent it').click();
  await button('Close instructions').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Connect an agent', exact: true })).toBeFocused();
}
