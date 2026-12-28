import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  activityComparisonResultSchema,
  activityEvidenceRequest,
  benchmarkPageSchema,
  type ActivityComparisonOption,
} from '@athlete-panel/contracts';
import { seedActivityComparisons } from '../support/activity-comparisons';
import { climb, climbQuery } from '../fixtures/activity-comparisons';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { signIn } from '../support/browser-login';
import { cli, standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import postgres from 'postgres';

test.beforeAll(seedActivityComparisons);
for (const theme of ['light', 'dark']) {
  test(
    'inspects matching bounds and reverses the baseline with the keyboard in ' + theme,
    async ({ page }, info) => {
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, theme);
      await page.goto('/activities?q=North%20ridge%20ride');
      await page
        .getByRole('row')
        .filter({ hasText: 'North ridge ride' })
        .getByRole('button', { name: /View/ })
        .click();
      const compare = page.getByRole('button', { name: 'Compare', exact: true });
      await compare.press('Enter');
      const dialog = page.locator('.ac-dialog');
      await expect(dialog).toContainText('30s faster');
      await expect(dialog).toContainText('5% less elapsed time');
      await expect(
        dialog.getByRole('img', { name: /Detected stop · Baseline · 1.00 km · 0:20/ }),
      ).toBeVisible();
      await expect(dialog).toContainText('10s less moving time and 20s less stop time');
      const size = () =>
        dialog.evaluate(
          (d) =>
            d.scrollWidth <= d.clientWidth &&
            d.getBoundingClientRect().left >= -1 &&
            d.getBoundingClientRect().right <= innerWidth + 1,
        );
      expect(await size()).toBe(true);
      await dialog.getByRole('button', { name: 'Interval', exact: true }).press('Enter');
      const slider = dialog.getByRole('slider');
      await slider.press('Home');
      for (let i = 0; i < 10; i++) await slider.press('ArrowRight');
      await dialog.getByRole('button', { name: 'Set start' }).press('Enter');
      await slider.press('End');
      for (let i = 0; i < 10; i++) await slider.press('ArrowLeft');
      await dialog.getByRole('button', { name: 'Set end' }).press('Enter');
      await expect(dialog.getByRole('table')).toContainText('0.25–1.75 km');
      expect(await size()).toBe(true);
      await dialog.getByRole('button', { name: 'Apply interval' }).click();
      await dialog.getByText('Section details', { exact: false }).first().press('Enter');
      await dialog.getByRole('button', { name: 'Use miles' }).click();
      await expect(dialog).toContainText('0.16–1.09 mi');
      await dialog.getByRole('button', { name: 'Full section' }).press('Enter');
      await expect(dialog).toContainText('30s faster');
      await dialog.getByRole('button', { name: 'Swap baseline' }).press('Enter');
      await expect(dialog).toContainText('30s slower');
      await expect(dialog).toContainText('5.3% more elapsed time');
      await expect(
        dialog.getByRole('img', { name: /Detected stop · Compared · 0.62 mi · 0:20/ }),
      ).toBeVisible();
      await dialog.getByText('Sensors & coverage', { exact: false }).first().press('Enter');
      await expect(dialog).toContainText('190 W');
      await dialog.getByRole('button', { name: 'Change activity' }).click();
      await expect(dialog.getByLabel('Baseline recording')).toBeVisible();
      await expect(dialog.getByLabel('Primary measurement')).toBeHidden();
      await dialog.getByLabel('Match by').selectOption('confirmed section');
      await dialog.getByText('Advanced options', { exact: false }).first().press('Enter');
      await expect(dialog.getByLabel('Primary measurement')).toBeVisible();
      await expect(dialog.getByLabel('Length (m)')).toHaveValue('2000');
      expect(await size()).toBe(true);
      await dialog.getByRole('button', { name: 'Compare sections' }).click();
      await expect(dialog.getByRole('heading', { name: 'Confirmed section' })).toBeVisible();
      await expect(dialog).toContainText('30s slower');
      await dialog.getByRole('button', { name: 'Interval', exact: true }).click();
      const bounds = (await dialog.locator('.ac-plot').boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 8, bounds.y + 20);
      await page.mouse.down();
      await page.mouse.move(bounds.x + (7 * bounds.width) / 8, bounds.y + 20, { steps: 10 });
      await page.mouse.up();
      await expect(dialog.getByRole('table')).toContainText('0.16–1.09 mi');
      await page.keyboard.press('Escape');
      await expect(compare).toBeFocused();
    },
  );
}
test('standalone agent reopens owner evidence and respects sensor opt-outs across profiles and resets', async ({
  page,
  baseURL,
}) => {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  } finally {
    await sql.end();
  }
  await signIn(page, 'light');
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Compare recorded climbs');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]!);
    const summary = page.getByRole('region', { name: 'Access summary' });
    await expect(summary).toContainText('Power, Heart rate, Cadence');
    await expect(summary.locator('.sample-access')).toContainText('Exact GPS coordinates shared');
    await expect(summary.locator('.sample-access')).toBeVisible();
    await page.getByRole('radio', { name: /^Plan/ }).check();
    await expect(summary).not.toContainText('Activity comparisons');
    await page.getByRole('radio', { name: /^Full coaching/ }).check();
    await expect(summary).toContainText('Power, Heart rate, Cadence');
    await page.getByText('Access boundaries').click();
    const selection = page.waitForRequest((r) =>
      r.url().endsWith('/api/plugins/activity-records/activity-comparison-options'),
    );
    await page.getByRole('checkbox', { name: 'All recordings in shared dates' }).uncheck();
    expect((await selection).postDataJSON()).toEqual({ page: 1, to: demoProfileDate() });
    await expect(page.getByRole('checkbox', { name: /North ridge ride/ })).toBeVisible();
    for (const title of [/North ridge ride/, /Saturday hills/]) {
      await page.getByRole('checkbox', { name: title }).check();
      await page
        .getByRole('checkbox', { name: /^Power on/ })
        .last()
        .uncheck();
    }
    for (const power of await page.getByRole('checkbox', { name: /^Power on/ }).all())
      await power.uncheck();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    expect(pairing.output()).toContain('Use activity-comparison-options');
    expect(pairing.output()).toContain('Use strength-history');
    await expect(page.locator('.permission-receipt')).toContainText('Exact GPS coordinates shared');
    await page.getByRole('button', { name: 'View connected agents' }).click();
    const connectionRow = page
      .locator('.agent-connection-row')
      .filter({ hasText: 'Compare recorded climbs' })
      .first();
    await connectionRow.getByRole('button', { name: 'Access details' }).click();
    await expect(connectionRow).toContainText('Exact GPS coordinates shared');
    const discovery = JSON.parse(await agent.success('history', 'discover'));
    expect(discovery.scope.activityComparisons.recordings).toHaveLength(2);
    for (const source of discovery.scope.activityComparisons.recordings)
      expect(source.sensors).not.toContain('power');
    const file = join(agent.home, 'query.json');
    await writeFile(file, JSON.stringify({ sport: 'cycling' }));
    const options: ActivityComparisonOption[] = JSON.parse(
      await agent.success('activity-comparison-options', '--file', 'query.json'),
    ).options;
    const query = climbQuery([0, 1].map((i) => options.find((v) => v.id === climb(i).option.id)!));
    const { id, revision } = query.sources[0]!;
    await writeFile(
      file,
      JSON.stringify({ id, revision, streams: ['heartRate'], window: { from: 5, to: 35 } }),
    );
    const samples = JSON.parse(await agent.success('activity-samples', '--file', 'query.json'));
    expect(samples.summary.whole.heartRate).toEqual({ averageBpm: 145, coveredSeconds: 30 });
    expect(samples.gps).toBeUndefined();
    await writeFile(file, JSON.stringify(query));
    const view = activityComparisonResultSchema.parse(
      JSON.parse(await agent.success('activity-comparison', '--file', 'query.json')),
    );
    expect(JSON.stringify(view)).not.toMatch(/externalId|latitude|longitude|power|watts/i);
    expect(view.matches[0]).toMatchObject({ status: 'exact', improved: true });
    expect(view.result.pairs[0].rows.slice(0, 3)).toMatchObject([
      { metric: 'elapsed', delta: -30, percent: -5 },
      { metric: 'moving', delta: -10 },
      { metric: 'stops', delta: -20 },
    ]);
    expect(view.evidence.protocol).toBeUndefined();
    expect(view.evidence.query.sources).toEqual(query.sources);
    expect(JSON.parse(await agent.success('history', 'discover')).reviewToken).toBe(
      discovery.reviewToken,
    );
    expect(await agent.success('connect', '--no-open')).toContain('Already connected');
    await writeFile(file, JSON.stringify({ id: randomUUID(), revision, streams: ['gps'] }));
    const denied = agent.invoke('activity-samples', '--file', 'query.json');
    expect(await denied.done).not.toBe(0);
    expect(denied.output()).toContain('approved history and comparison selection');
    expect(denied.output()).not.toMatch(/latitude|longitude/i);
    const refreshed = JSON.parse(await agent.success('history', 'discover', '--restart'));
    expect(refreshed.scope.activityComparisons).toEqual(discovery.scope.activityComparisons);
    await page.goto(view.ownerPath);
    await expect(page.locator('.ac-dialog')).toContainText('30s faster');
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});

test('Analyse does not advertise private recording comparisons in the standalone client', async ({
  page,
  baseURL,
}) => {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  } finally {
    await sql.end();
  }
  await signIn(page, 'light');
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Strength without recordings');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]!);
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    expect(pairing.output()).toContain('Use strength-history');
    expect(pairing.output()).not.toContain('Use activity-comparison-options');
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});
async function assessRecordedBenchmark(
  run: (cmd: string, body: unknown) => Promise<unknown>,
  id: string,
  grantId: string,
) {
  const catalogue = benchmarkPageSchema.parse(await run('benchmarks', {}));
  expect(catalogue.definitions.some((d) => d.id === id)).toBe(true);
  expect(catalogue.results).toBeUndefined();
  const page = benchmarkPageSchema.parse(await run('benchmarks', { benchmarkId: id }));
  const { attempts, previousId, latestId } = page.results!;
  const refs = [previousId, latestId].map(
    (attemptId) => attempts.find((a) => a.eligible && a.ref.attemptId === attemptId)!.ref,
  );
  const comparison = activityComparisonResultSchema.parse(
    await run('activity-comparison', { attempts: refs }),
  );
  expect(comparison.matches[0]).toMatchObject({ status: 'exact', improved: true });
  expect(comparison.evidence.protocol).toMatchObject({
    attempts: refs,
    protocolRevision: expect.stringMatching(/^[0-9a-f]{64}$/),
    stamp: expect.any(String),
  });
  expect(comparison.result.pairs[0].rows.find((r) => r.metric === 'elapsed')).toMatchObject({
    baseline: 600,
    value: 570,
    unit: 's',
    delta: -30,
    percent: -5,
  });
  for (const interval of comparison.intervals) {
    expect(interval.bounds).toEqual({ axis: 'meters', from: 0, to: 2000 });
    expect(interval.stats).toMatchObject({ movingSeconds: null, stoppedSeconds: null });
  }
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    expect(await sql`select 1 from host.proposals where grant_id=${grantId}`).toHaveLength(0);
    expect(
      await sql`select 1 from agent_bridge.planning_reads where grant_id=${grantId}`,
    ).toHaveLength(0);
  } finally {
    await sql.end();
  }
  return { page, comparison };
}
for (const theme of ['light', 'dark']) {
  test(
    'compares a recorded benchmark and explicitly approves a cited repeat in ' + theme,
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      const owner = async (path: string, data: unknown) => {
        const response = await page.request.post('/api/plugins/' + path, {
          headers: { Origin: baseURL! },
          data,
        });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
      };
      const id = randomUUID();
      const commands: unknown[] = [
        {
          action: 'benchmark.define',
          id,
          name: 'Measured climb',
          sport: 'cycling',
          protocol: {
            metric: 'climbTime',
            timing: 'elapsed',
            direction: 'lower',
            unit: 's',
            distanceMeters: 2000,
            confirmation: 'same climb',
          },
        },
      ];
      for (const i of [0, 1]) {
        const activityId = climb(i).option.id;
        const { source } = await owner('training/benchmarks', { activityId });
        commands.push({
          action: 'benchmark.attach',
          id,
          expectedRevision: 1,
          attemptId: randomUUID(),
          sourceRevision: source.revision,
          source: { activityId, confirmedClimb: true },
        });
      }
      await owner('training/mutate', { commands, idempotencyKey: randomUUID() });
      const { token, grant } = await owner('agent-bridge/grant', {
        label: 'Benchmark intervals',
        version: 2,
        history: {
          from: '2020-01-01',
          to: demoProfileDate(),
          weekStartsOn: 1,
          categories: ['training', 'activities'],
          activityComparisons: { recordings: 'all', sensors: [] },
          benchmarks: { results: true, define: false, link: false, schedule: true },
        },
        planning: { from: '2096-08-01', to: '2096-08-31' },
      });
      const dir = await mkdtemp(join(tmpdir(), 'compare-protocol-'));
      try {
        await page.goto('/activities?q=North%20ridge%20ride');
        await page.getByRole('button', { name: 'View North ridge ride' }).click();
        await page.getByRole('link', { name: 'Compare recorded attempts' }).press('Enter');
        await expect(page.locator('.ac-dialog')).toContainText('Same benchmark protocol · v1');
        await expect(page.locator('.ac-dialog')).toContainText('30s faster');
        const config = join(dir, 'agent.json'),
          file = join(dir, 'request.json'),
          out = join(dir, 'result.json');
        await writeFile(config, JSON.stringify({ token, url: baseURL }), { mode: 0o600 });
        const run = async (cmd: string, body: unknown, flags: string[] = []) => {
          await writeFile(file, JSON.stringify(body));
          const op = await cli(baseURL!, config, [cmd, ...flags, '--file', file, '--out', out]);
          expect(await op.done, op.output()).toBe(0);
          return JSON.parse(await readFile(out, 'utf8'));
        };
        const { page: benchmark, comparison } = await assessRecordedBenchmark(run, id, grant.id);
        await page.goto(comparison.ownerPath);
        await expect(page.locator('.ac-dialog')).toContainText('5% less elapsed time');

        // Only a follow-up asks to schedule a retest. Refresh both evidence and destination.
        const current = activityComparisonResultSchema.parse(
          await run('activity-comparison', activityEvidenceRequest(comparison.evidence)),
        );
        expect(current.evidence).toEqual(comparison.evidence);
        const { contextDigest, definitions } = benchmarkPageSchema.parse(
          await run('benchmarks', { benchmarkId: id }),
        );
        expect(contextDigest).toBe(benchmark.contextDigest);
        const draft = {
          contextDigest,
          idempotencyKey: randomUUID(),
          summary: 'Repeat the climb in August.',
          activityEvidence: current.evidence,
          commands: [
            {
              action: 'benchmark.schedule',
              id,
              expectedRevision: definitions[0].revision,
              tests: [{ date: '2096-08-07', attemptId: randomUUID(), workoutId: randomUUID() }],
            },
          ],
        };
        await run('propose', draft, ['--check']);
        const pending = await run('propose', draft);
        await page.goto(pending.ownerPath);
        const review = page.getByRole('dialog', { name: 'Review proposed changes' });
        await expect(review).toContainText('Schedule tests on 2096-08-07');
        await expect(review).toContainText('Same benchmark protocol · v1');
        await expect(
          review.getByRole('link', { name: 'Inspect activity comparison' }),
        ).toHaveAttribute('href', comparison.ownerPath);
        const apply = review.getByRole('button', { name: /Apply all/ });
        await expect(apply).toBeDisabled();
        await review
          .getByRole('checkbox', { name: /I reviewed the activity comparison/ })
          .press('Space');
        const response = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
        await apply.press('Enter');
        const receipt = await response;
        expect(receipt.ok(), await receipt.text()).toBe(true);
        await owner('training/undo', {
          id: (await receipt.json()).id,
          idempotencyKey: randomUUID(),
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
        await owner('agent-bridge/revoke', { id: grant.id });
      }
    },
  );
}
