import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { signIn, ownerCommand } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';

for (const theme of ['light', 'dark']) {
  test(
    'race history keeps filters and focus, retries and confirms editions in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID(),
        title = 'Summit Trail ' + id.slice(0, 6);
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date: '2024-06-02', title, kind: 'race' },
      });
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: {
          id: randomUUID(),
          date: '2024-06-08',
          title: 'River Run',
          kind: 'race',
          raceType: 'road',
        },
      });
      await page.goto('/races?race=' + id + '&tab=season');
      await page.getByRole('button', { name: /^Past \d/ }).click();
      await page.route(
        '**/api/plugins/race-analysis/race-history',
        (route) => route.fulfill({ status: 503, body: '{}' }),
        { times: 1 },
      );
      await page.getByText('Open race history', { exact: true }).click();
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect(page.getByRole('button', { name: title })).toBeVisible();
      if (info.project.name === 'mobile')
        await page
          .locator('summary')
          .filter({ hasText: /^Filters ·/ })
          .click();
      await page.getByLabel('Race name', { exact: true }).fill(title);
      await page.getByRole('combobox', { name: 'Race type', exact: true }).selectOption('trail');
      await page.getByRole('combobox', { name: 'Missing', exact: true }).selectOption('result');
      await page.getByRole('button', { name: 'Apply filters' }).press('Enter');
      const row = page.locator('article.rh-row');
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('No result');
      await expect
        .poll(() => page.evaluate(() => document.body.scrollWidth - innerWidth))
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: '.runtime/browser/race-history-' + info.project.name + '-' + theme + '.png',
        fullPage: true,
        scale: 'css',
      });
      const period = page.getByText(/^All races in this period/);
      await period.click();
      await expect(page.getByRole('region', { name: 'Period totals' })).toBeVisible();
      await period.click();
      const review = row.getByRole('button', { name: 'Add review' });
      await review.press('Enter');
      await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await page.getByRole('button', { name: 'Back to race history' }).click();
      await expect(review).toBeFocused();
      await expect(page.getByLabel('Race name', { exact: true })).toHaveValue(title);
      await row.getByText('Editions', { exact: true }).click();
      await row.getByRole('button', { name: 'Confirm edition' }).click();
      const modal = page.getByRole('dialog');
      await modal.getByLabel('Course variant').fill('Short');
      await modal.getByLabel(/Course distance/).fill('12');
      await modal.getByRole('button', { name: 'Confirm edition' }).click();
      await expect(row).toContainText('Short');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(row).toContainText('Editions');
      if (info.project.name === 'mobile')
        await page
          .locator('summary')
          .filter({ hasText: /^Filters ·/ })
          .click();
      await page.getByLabel('Race name', { exact: true }).fill('unknown-' + id);
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page.getByText('No races match these filters')).toBeVisible();
    },
  );
}
test('owner opts in and standalone agent reads only the selected race', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = randomUUID(),
    title = 'Bridge Run ' + id.slice(0, 6);
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id, date: '2024-07-14', title, kind: 'race' },
  });
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  } finally {
    await sql.end();
  }
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Race history browser');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    const read = page.getByRole('checkbox', { name: 'Read race history', exact: true });
    await expect(read).not.toBeChecked();
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await read.check();
    for (const label of [
      'Recorded activities',
      'Health measurements',
      'Plans, workouts and completion',
      'Current profile, goals, events and injuries',
    ])
      await page.getByRole('checkbox', { name: label, exact: true }).uncheck();
    await page.getByLabel('First race date').fill('2024-01-01');
    await page.getByLabel('Last race date').fill('2024-12-31');
    await page.getByRole('checkbox', { name: /All races in these dates/ }).uncheck();
    await page
      .getByRole('group', { name: 'Race history', exact: true })
      .getByRole('checkbox', { name: title })
      .check();
    await page.getByRole('checkbox', { name: /Read result metrics/ }).check();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    await expect(page.locator('.permission-receipt')).toContainText(title);
    expect(pairing.output()).toContain('race-history');
    const results = JSON.parse(await agent.success('race-history'));
    expect(results.access).toEqual({
      raceHistory: true,
      raceResults: true,
      activities: false,
      manual: false,
    });
    expect(results.rows.map((r: { id: string }) => r.id)).toEqual([id]);
    await page.goto(results.ownerPath);
    await expect(page.locator('article.rh-row')).toHaveCount(1);
    await expect(page.locator('article.rh-row')).toContainText(title);
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});
