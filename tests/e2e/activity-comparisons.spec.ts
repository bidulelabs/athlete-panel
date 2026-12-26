import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActivityComparison, ActivityComparisonOption } from '@athlete-panel/contracts';
import { seedActivityComparisons } from '../support/activity-comparisons';
import { climb, climbQuery } from '../fixtures/activity-comparisons';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { signIn } from '../support/browser-login';
import { standaloneAgent } from '../support/agent-cli';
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
    await page.getByRole('radio', { name: /^Plan/ }).check();
    await expect(summary).not.toContainText('Activity comparisons');
    await page.getByRole('radio', { name: /^Full coaching/ }).check();
    await expect(summary).toContainText('Power, Heart rate, Cadence');
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    await page.getByText('Recordings and sensor averages', { exact: true }).click();
    const selection = page.waitForRequest((r) =>
      r.url().endsWith('/api/plugins/activity-records/activity-comparison-options'),
    );
    await page.getByRole('checkbox', { name: 'All recordings in shared dates' }).uncheck();
    expect((await selection).postDataJSON()).toEqual({ page: 1, to: demoProfileDate() });
    await expect(page.getByRole('checkbox', { name: /North ridge ride/ })).toBeVisible();
    const power = page.getByRole('checkbox', { name: 'Compare power', exact: true });
    await power.uncheck();
    await page.getByRole('button', { name: 'Reset to recommended permissions' }).click();
    await expect(power).toBeChecked();
    await page
      .getByRole('checkbox', { name: 'Share recorded strength loads and repetitions' })
      .uncheck();
    await power.uncheck();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    expect(pairing.output()).toContain('Use activity-comparison-options');
    expect(pairing.output()).not.toContain('Use strength-history');
    await expect(page.locator('.permission-receipt')).toContainText('Heart rate, Cadence');
    await page.getByRole('button', { name: 'View connected agents' }).click();
    await expect(
      page.locator('.agent-connection-row').filter({ hasText: 'Compare recorded climbs' }).first(),
    ).toContainText('Heart rate, Cadence');
    const file = join(agent.home, 'query.json');
    await writeFile(file, JSON.stringify({ sport: 'cycling' }));
    const options: ActivityComparisonOption[] = JSON.parse(
      await agent.success('activity-comparison-options', '--file', 'query.json'),
    ).options;
    const query = climbQuery([0, 1].map((i) => options.find((v) => v.id === climb(i).option.id)!));
    await writeFile(file, JSON.stringify(query));
    const view: ActivityComparison = JSON.parse(
      await agent.success('activity-comparison', '--file', 'query.json'),
    );
    expect(JSON.stringify(view)).not.toMatch(/externalId|latitude|longitude|power|watts/i);
    expect(view.result.pairs[0].rows[0].delta).toBe(-30);
    await page.goto(view.ownerPath);
    await expect(page.locator('.ac-dialog')).toContainText('30s faster');
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});

test('strength history alone does not advertise activity comparisons in the standalone CLI', async ({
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
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Recorded activities', exact: true }).uncheck();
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
