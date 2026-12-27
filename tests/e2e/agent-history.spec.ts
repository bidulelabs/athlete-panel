import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays } from '../../plugins/training/dates';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { annualId, seedAnnualReview } from '../fixtures/annual-review';
const password = process.env.E2E_PASSWORD!;
const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.beforeEach(async () => {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
});
test.afterAll(() => sql.end());
test('historical browser approval explains read-only access, shares all prior history and supports CLI review in both themes', async ({
  page,
  baseURL,
}, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'history-browser-')),
    config = join(directory, 'agent.json');
  const terminal = spawn(
    process.execPath,
    ['--import', 'tsx', 'scripts/agent.ts', 'connect', '--no-open', '--url', baseURL!],
    {
      env: { ...process.env, ATHLETE_PANEL_AGENT_CONFIG: config },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  terminal.stdout.on('data', (data) => (output += data.toString()));
  terminal.stderr.on('data', (data) => (output += data.toString()));
  const done = new Promise<number | null>((resolve) => terminal.once('exit', resolve));
  try {
    await expect.poll(() => output).toContain('Open:');
    await page.goto(output.match(/Open: (http[^\s]+)/)![1]!);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page
      .getByLabel('Approval code', { exact: true })
      .fill(output.match(/Approval code: ([A-F0-9-]+)/)![1]!);
    await expect(page.getByRole('radio', { name: /Full coaching/ })).toBeChecked();
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    const today = demoProfileDate();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      'All available history through today',
    );
    await expect(page.getByRole('combobox')).toHaveCount(1);
    await expect(page.getByText('Read only. No proposals.', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await page.screenshot({
        path: `.runtime/browser/history-approval-${info.project.name}-${theme}.png`,
        fullPage: true,
        animations: 'disabled',
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await done).toBe(0);
    const saved = JSON.parse(await readFile(config, 'utf8'));
    expect(output).not.toContain(saved.token);
    const headers = { Authorization: `Bearer ${saved.token}` };
    for (const [operation, body] of [
      ['history-details', { id: randomUUID() }],
      ['history-page', { before: randomUUID() }],
    ] as const) {
      const deniedAudit = await fetch(`${baseURL}/api/plugins/training/${operation}`, {
        method: 'POST',
        headers: { ...headers, Origin: baseURL!, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(deniedAudit.status).toBe(401);
    }
    expect((await page.request.get('/api/agent/context', { headers })).status()).toBe(403);
    const history = await page.request.post('/api/agent/history-summary', {
      headers,
      data: { period: 'month' },
    });
    expect(history.ok(), await history.text()).toBe(true);
    expect((await history.json()).scope).toMatchObject({
      from: null,
      to: today,
      includeNotes: false,
    });
    const runCli = async (args: string[]) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/agent.ts', ...args], {
        env: { ...process.env, ATHLETE_PANEL_AGENT_CONFIG: config },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let text = '';
      child.stdout.on('data', (data) => (text += data.toString()));
      child.stderr.on('data', (data) => (text += data.toString()));
      const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
      expect(text).not.toContain(saved.token);
      expect(code, text).toBe(0);
    };
    await runCli(['history', '--out', join(directory, 'overview.json')]);
    await runCli([
      'history',
      'records',
      '--category',
      'activities',
      '--out',
      join(directory, 'details.json'),
    ]);
    const savedReview = JSON.parse(await readFile(`${config}.history-review.json`, 'utf8'));
    expect(JSON.parse(await readFile(join(directory, 'details.json'), 'utf8')).reviewToken).toBe(
      savedReview.review.reviewToken,
    );
    const overview = JSON.parse(await readFile(join(directory, 'overview.json'), 'utf8'));
    expect(overview.summaries.length).toBeGreaterThan(0);
    expect(overview.scope.from).toBeNull();
    expect(overview.summaries.at(-1).to).toBe(today);
    expect(overview.nextCursor).toBeNull();

    const revoked = await page.request.post('/api/plugins/agent-bridge/revoke', {
      headers: { Origin: baseURL! },
      data: { id: saved.grantId },
    });
    expect(revoked.ok()).toBe(true);
    expect(
      (
        await page.request.post('/api/agent/history-records', {
          headers,
          data: { category: 'activities' },
        })
      ).status(),
    ).toBe(401);
  } finally {
    if (terminal.exitCode === null) {
      terminal.kill('SIGTERM');
      await done;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
test('one annual proposal stays pending until owner acknowledgement and applies atomically', async ({
  page,
  request,
  baseURL,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const owner = (operation: string, data: unknown) =>
    page.request.post(`/api/plugins/${operation}`, { headers: { Origin: baseURL! }, data });
  const fixture = await sql.begin((tx) => seedAnnualReview(tx, '2027-11-01'));
  try {
    const grantResponse = await owner('agent-bridge/grant', {
      label: 'Annual browser',
      version: 2,
      history: null,
      planning: { from: '2027-11-01', to: '2028-11-01', includeNotes: false },
    });
    expect(grantResponse.ok()).toBe(true);
    const { token, grant } = await grantResponse.json();
    const headers = { Authorization: `Bearer ${token}` },
      context = await (await request.get('/api/agent/context', { headers })).json(),
      summary = `Annual review ${info.project.name} ${randomUUID()}`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        commands: fixture.commands,
      },
    });
    expect(proposed.ok()).toBe(true);
    const stored = await proposed.json();
    expect(
      (await request.post('/api/agent/apply', { headers, data: { id: stored.id } })).status(),
    ).toBe(403);
    await page.goto('/agent');
    const reviewStarted = performance.now();
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const dialog = page.getByRole('dialog'),
      apply = dialog.getByRole('button', { name: /^Apply all \d+ changes?$/, exact: true });
    await expect(apply).toBeDisabled();
    await expect(apply).toHaveText('Apply all 1500 changes');
    await expect(dialog.locator('.proposal-apply-scope')).toHaveCount(0);
    await expect(
      dialog.getByText('I have reviewed all 1500 changes and want to apply them.'),
    ).toBeVisible();
    const reviewMs = performance.now() - reviewStarted;
    await expect(dialog.getByRole('region', { name: 'Proposal overview' })).toContainText(
      '500 workouts',
    );
    const month = dialog.locator('details.proposal-month').filter({
      has: page.locator('summary > strong').getByText('November 2027', { exact: true }),
    });
    await expect(dialog.locator('.proposal-week')).toHaveCount(0);
    await month.locator(':scope > summary').click();
    await month.locator('.proposal-week > details > summary').first().click();
    await month.locator('.proposal-diff-summary').first().click();
    await expect(month.getByRole('table').first()).toBeVisible();
    await month.locator(':scope > summary').click();
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await page.screenshot({
        path: `.runtime/browser/annual-review-${info.project.name}-${theme}.png`,
        fullPage: true,
        animations: 'disabled',
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await dialog.getByRole('button', { name: 'Find changes' }).click();
    await dialog.getByRole('combobox', { name: 'Item type', exact: true }).selectOption('workout');
    await expect(dialog.locator('.proposal-filter-result')).toContainText('Showing 1500 of 1500');
    await expect(dialog.locator('.proposal-diff')).toHaveCount(0);
    await expect(dialog.locator('.proposal-month[open]')).toHaveCount(0);
    await expect(month.locator('.proposal-deletions')).toContainText('deletion');
    await month.locator(':scope > summary').click();
    await expect(month.locator('.proposal-week > details[open]')).toHaveCount(0);
    await month.locator('.proposal-week > details > summary').first().click();
    await expect(month.locator('.proposal-diff').first()).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Action', exact: true }).selectOption('update');
    await expect(dialog.locator('.proposal-filter-result')).toContainText('Showing 500 of 1500');
    await expect(dialog.locator('.proposal-diff')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Clear filters' }).click();
    await dialog.getByLabel('Search changes').fill('s');
    await expect(dialog.locator('.proposal-filter-result')).toContainText('Showing 1500 of 1500');
    await expect(dialog.locator('.proposal-diff')).toHaveCount(0);
    for (const width of info.project.name === 'desktop' ? [1440] : [390, 320]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
          document.documentElement.classList.toggle('dark', value === 'dark');
        }, theme);
        await dialog.locator('.proposal-filter-result').scrollIntoViewIfNeeded();
        await expect(apply).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({
          path: `.runtime/browser/annual-broad-filter-${info.project.name}-${width}-${theme}.png`,
          fullPage: true,
          animations: 'disabled',
        });
      }
    }
    await dialog.getByLabel('Search changes').fill('Synthetic new 1');
    await expect(dialog.locator('.proposal-diff')).toHaveCount(111);
    await expect(dialog.locator('.proposal-month:not([open])')).toHaveCount(0);
    await expect(dialog.locator('.proposal-week > details:not([open])')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Clear filters' }).click();
    await expect(dialog.locator('.proposal-week')).toHaveCount(0);
    await dialog.getByLabel('Search changes').fill('Synthetic new 1');
    await expect(dialog.locator('.proposal-diff')).toHaveCount(111);
    await expect(dialog.locator('.proposal-apply-scope')).toContainText(
      'Apply includes all 1500 changes',
    );
    await dialog.getByRole('checkbox').check();
    const applyStarted = performance.now();
    await apply.click();
    await expect(dialog).toHaveCount(0);
    const applyMs = performance.now() - applyStarted;
    const envelope = await (
      await page.request.get('/api/workspace?from=2027-11-01&to=2027-11-07')
    ).json();
    const audit = envelope.changes.find((entry: { summary: string }) => entry.summary === summary);
    expect(audit.affectedCount).toBe(1500);
    expect(audit).not.toHaveProperty('changes');
    const details = await owner('training/history-details', { id: audit.id });
    expect((await details.json()).changes).toHaveLength(1500);
    const undoStarted = performance.now();
    expect(
      (await owner('agent-bridge/undo', { id: audit.id, idempotencyKey: randomUUID() })).ok(),
    ).toBe(true);
    console.log(
      JSON.stringify({
        annualBrowser: info.project.name,
        commands: 1500,
        reviewMs,
        applyMs,
        undoMs: performance.now() - undoStarted,
      }),
    );
    await owner('agent-bridge/revoke', { id: grant.id });
  } finally {
    const ids = [
      fixture.plan.id,
      ...fixture.workouts.map((w) => w.id),
      ...Array.from({ length: 500 }, (_, i) => annualId(3000 + i)),
    ];
    await sql`delete from training.records where id=any(${ids})`;
  }
});

test('one assistant approval keeps the receipt, categories, notes and submitted scopes in agreement', async ({
  page,
  request,
}, info) => {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic combined approval' },
  });
  expect(started.ok()).toBe(true);
  const pending = await started.json();
  try {
    await page.goto(`/agent?connect=${pending.id}`);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    await page.getByLabel('Agent name', { exact: true }).fill('Trail coach');
    const planning = page.getByRole('radio', { name: /Full coaching/ });
    const receipt = page.getByRole('region', { name: 'Access summary' });
    await expect(planning).toBeChecked();
    const access = page.locator('.connection-access');
    await expect(access.getByRole('combobox')).toHaveCount(1);
    await expect(access.getByRole('combobox')).toHaveAccessibleName('Access duration');
    await expect(access.locator('input[type="date"]:visible')).toHaveCount(0);
    const today = demoProfileDate();
    await page.getByRole('radio', { name: /^Plan/ }).check();
    await expect(receipt).toContainText('Private notes are excluded.');
    await expect(receipt).not.toContainText('PDF and image proposals allowed.');
    await expect(receipt).not.toContainText('Race preparation ·');
    await expect(receipt).toContainText('All available history through today');
    await expect(receipt).toContainText('Today and all future dates');
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await expect(receipt).toContainText('Read only. No proposals.');
    await expect(receipt).not.toContainText('future dates');
    await planning.check();
    await expect(receipt).toContainText('Private notes included in history and planning.');
    await expect(receipt).toContainText('PDF and image proposals allowed.');
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(receipt).toContainText('Includes new records while connected.');
    await expect(receipt).toContainText('All past and future workouts');
    await receipt.getByText('Shared permissions', { exact: true }).click();
    const shared = receipt.locator('p').filter({ hasText: 'Shares training' });
    await expect(shared).toBeVisible();
    await expect(shared).toContainText('health, injuries, progress');
    await expect(shared).toContainText('feedback');
    await expect(shared).toContainText('recorded loads and reps');
    await expect(shared).toContainText('preferences');
    await expect(shared).toContainText('your last 10 visible coaching decisions');
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    await page.getByText('Private notes', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Health measurements', exact: true }).uncheck();
    await expect(
      page.getByRole('checkbox', { name: 'Include private notes in history' }),
    ).toBeChecked();
    await page.getByRole('checkbox', { name: 'Include private notes in planning' }).uncheck();
    await page.getByRole('combobox', { name: 'Access duration', exact: true }).selectOption('4');
    await expect(receipt).toContainText('Private notes included in history');
    await expect(receipt).toContainText('private notes excluded');
    await expect(receipt).toContainText('4 hours');
    await expect(receipt).toContainText('Excluded from history · Health');
    await expect(receipt.locator('time')).toHaveAttribute('datetime', /Z$/);
    const approval = page.waitForRequest((r) => r.url().endsWith('/approve-connection'));
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    const submitted = (await approval).postDataJSON();
    expect(submitted).toMatchObject({
      version: 2,
      history: { from: null, to: today, includeNotes: true },
      planning: {
        from: today,
        to: null,
        workoutDates: { from: null, to: null },
        includeNotes: false,
      },
      expiresInHours: 4,
    });
    expect(submitted.history.categories).not.toContain('health');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Access approved for Trail coach' }),
    ).toBeVisible();
    const permissions = page.getByRole('region', { name: 'Approved permissions' });
    await expect(permissions.locator('dd').first()).not.toContainText('Health');
    await permissions.getByText('Shared data details').click();
    await expect(
      permissions.locator('details p').filter({ hasText: 'Historical review:' }),
    ).toContainText(
      `All history through ${today}; ${submitted.history.categories.join(', ')}; private notes included`,
    );
    await expect(
      permissions.locator('details p').filter({ hasText: 'Other planning:' }),
    ).toContainText(
      `From ${today} onward; profile, training, events, injuries; private notes excluded`,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize({ width: 780, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await expect
      .poll(() =>
        page
          .locator('.permission-receipt')
          .evaluate(
            (receipt) =>
              receipt.scrollWidth <= receipt.clientWidth &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
      )
      .toBe(true);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
    await permissions.getByText('Shared data details').click();
    await page.setViewportSize(viewport);
    for (const control of [
      permissions.getByText('Shared data details'),
      page.getByRole('button', { name: 'View connected agents' }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const handoff = page.getByRole('complementary', { name: 'Continue where you started' });
    const handoffBox = (await handoff.boundingBox())!;
    const scopeBox = (await permissions.boundingBox())!;
    if (info.project.name === 'mobile')
      expect(handoffBox.y + handoffBox.height).toBeLessThan(scopeBox.y);
    else expect(handoffBox.x).toBeGreaterThan(scopeBox.x + scopeBox.width);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
        window.scrollTo(0, 0);
      }, theme);
      await page.screenshot({
        path: `.runtime/browser/permission-receipt-${info.project.name}-${theme}.png`,
        fullPage: true,
        animations: 'disabled',
      });
    }
    const headers = { Authorization: 'Bearer ' + pending.token };
    const before = (await (await request.get('/api/agent/access', { headers })).json()).grant;
    await page.getByRole('button', { name: 'View connected agents' }).click();
    const row = page.locator('.agent-connection-row').filter({ hasText: 'Trail coach' }).first();
    const owner = await (await page.request.get(`/api/workspace?from=${today}&to=${today}`)).json();
    const offer = owner.grants.find((item: { id: string }) => item.id === before.id).renewal;
    const renewPath = '/api/plugins/agent-bridge/renew';
    const data = { id: before.id, review: offer.review };
    const origin = new URL(page.url()).origin;
    expect(
      (await request.post(renewPath, { headers: { ...headers, Origin: origin }, data })).status(),
    ).toBe(401);
    expect(
      (
        await page.request.post(renewPath, { headers: { Origin: 'https://another.example' }, data })
      ).status(),
    ).toBe(403);
    await expect(row).toContainText('Excluded from history · Health');
    await row.getByRole('button', { name: 'Renew for 4 hours' }).click();
    await expect(row.getByRole('status')).toContainText('Access renewed');
    const after = (await (await request.get('/api/agent/access', { headers })).json()).grant;
    expect(after).toEqual({
      ...before,
      expiresAt: new Date(Date.parse(before.expiresAt) + 4 * 3600000).toISOString(),
    });
  } finally {
    await request.post('/api/agent/connect-cancel', {
      headers: { Authorization: `Bearer ${pending.token}` },
      data: {},
    });
  }
});

test('limited workout dates survive race selection, approval and the receipt', async ({
  page,
  request,
}) => {
  const today = demoProfileDate();
  const from = addDays(today, -4),
    to = addDays(today, 3);
  const label = 'Limited coaching ' + randomUUID().slice(0, 8);
  const pending = await (await request.post('/api/agent/connect', { data: { label } })).json();
  const headers = { Authorization: 'Bearer ' + pending.token };
  try {
    await page.goto('/agent?connect=' + pending.id);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    await expect(page.getByText('Prepare a race', { exact: true })).toBeHidden();
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.locator('summary').filter({ hasText: 'Workout dates ·' }).click();
    await page.getByRole('checkbox', { name: 'Limit workout dates' }).check();
    await page.getByLabel('Workouts from').fill(from);
    await page.getByLabel('Workouts through').fill(to);
    await page.getByText('Prepare a race', { exact: true }).click();
    const race = page
      .getByRole('group', { name: 'Races to prepare' })
      .getByRole('checkbox')
      .first();
    await race.uncheck();
    await race.check();
    const approval = page.locator('.connection-receipt .workout-coverage dd');
    const range = await approval.nth(1).innerText();
    expect(range).toContain('through');
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    await expect(page.locator('.permission-receipt dd').nth(1)).toContainText(range);
    const context = await request.get('/api/agent/context', { headers });
    expect(context.ok(), await context.text()).toBe(true);
    expect(await context.json()).toMatchObject({
      scope: { workoutDates: { from, to } },
      workoutWindow: { from, to },
    });
    const denied = await request.get('/api/agent/context', {
      headers,
      params: { from: addDays(from, -1), to },
    });
    expect(denied.status()).toBe(403);
    const discover = await request.post('/api/agent/history-discover', { headers, data: {} });
    expect((await discover.json()).scope).toMatchObject({ from, to: today });
    await page.getByRole('button', { name: 'View connected agents' }).click();
    await expect(
      page.locator('.agent-connection-row').filter({ hasText: label }).locator('dd').nth(1),
    ).toHaveText(range);
    const row = page.locator('.agent-connection-row').filter({ hasText: label });
    const edit = row.getByRole('button', { name: 'Edit workout dates' });
    await expect(edit).toBeHidden();
    const details = row.getByRole('button', { name: 'Access details' });
    await details.click();
    await edit.click();
    await expect(row.getByRole('form', { name: 'Edit workout dates' })).toBeFocused();
    await row.getByRole('checkbox', { name: 'Limit workout dates' }).uncheck();
    await expect(row).toContainText('All past and future workouts');
    await expect(row).toContainText('Current workout dates');
    await expect(row).toContainText('New workout dates · All dates');
    await expect(row.getByRole('button', { name: /Renew/ })).toHaveCount(0);
    await row.getByRole('button', { name: 'Cancel' }).click();
    await expect(row.locator('dd').nth(1)).toHaveText(range);
    await expect(edit).toBeFocused();
    await edit.click();
    await row.getByLabel('Workouts from').fill(addDays(from, -1));
    await row.getByRole('button', { name: 'Save workout dates' }).click();
    await expect(edit).toBeFocused();
    const included = await request.get('/api/agent/context', {
      headers,
      params: { from: addDays(from, -1), to },
    });
    expect(included.ok(), await included.text()).toBe(true);
    expect((await included.json()).expiresAt).toBe((await context.json()).expiresAt);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await request.post('/api/agent/connect-cancel', { headers, data: {} });
  }
});
