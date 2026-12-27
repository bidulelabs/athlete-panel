import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { standaloneAgent } from '../support/agent-cli';
import { test, expect } from '@playwright/test';
import { signIn } from '../support/browser-login';
import {
  conditionFixture as f,
  seedConditions,
  clearConditions,
} from '../support/effort-conditions';

test.beforeAll(seedConditions);
test.afterAll(clearConditions);
for (const theme of ['light', 'dark']) {
  test(
    'reviews sources and logs optional conditions using the keyboard in ' + theme,
    async ({ page, baseURL }, info) => {
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, theme);
      const owner = async (operation: string, body: unknown) => {
        const result = await page.request.post('/api/plugins/activity-records/' + operation, {
          headers: { Origin: baseURL! },
          data: body,
        });
        expect(result.ok(), await result.text()).toBe(true);
        return result.json();
      };
      for (const [id, source, value] of [
        [f.activity, 'report', 24],
        [f.activity, 'grid', 28],
        [f.partner, 'grid', 19],
        [f.partner, 'report', 17],
      ] as const) {
        const target = { kind: 'activity', id };
        const { observations, contextDigest } = await owner('effort-conditions', target);
        if (!observations.some((o: { source: string }) => o.source === source))
          await owner('save-conditions', {
            idempotencyKey: randomUUID(),
            contextDigest,
            source,
            target,
            values: {
              coverage: { kind: 'point', fromSeconds: 0 },
              temperature: { unit: 'C', value },
              ...(source === 'grid'
                ? { humidityPercent: 62, wind: { unit: 'km/h', speed: 12, direction: 'SW' } }
                : { surface: 'Dry road' }),
            },
          });
      }
      const external: string[] = [];
      page.on('request', (r) => {
        if (!r.url().startsWith(new URL(page.url()).origin)) external.push(r.url());
      });
      for (const [name, path] of [
        ['race', '/races?race=' + f.race + '&tab=review'],
        ['activity', '/activities?date=' + f.date + '&activity=' + f.activity],
        ['workout', '/calendar?date=' + f.date + '&workout=' + f.workout],
      ] as const) {
        const imperial = name === 'activity' && theme === 'dark';
        if (imperial)
          await page.route('**/api/workspace?**', async (route) => {
            const response = await route.fetch();
            const json = await response.json();
            json.state.profile.units = 'imperial';
            await route.fulfill({ response, json });
          });
        await page.goto(path);
        const panel = page.locator('.effort-conditions').first();
        await expect(panel).toContainText('Limited by heat');
        await panel
          .getByRole('button', { name: /Conditions/ })
          .first()
          .press('Enter');
        if (name !== 'workout') {
          await expect(panel).toContainText('12 min gap');
          await expect(panel).toContainText('Report and air estimate differ');
          await expect(panel).toContainText('Garmin activity route · GPX');
          await expect(panel).toContainText('36 min of 48 min');
          await panel.getByRole('button', { name: '°F' }).press('Enter');
          await expect(panel).toContainText('87.8–93.2 °F');
          if (name === 'activity') {
            await panel
              .getByRole('button', { name: /Compare by conditions|Compare with/ })
              .press('Enter');
            const dialog = page.locator('.ac-dialog');
            await expect(dialog.getByLabel('Threshold unit')).toHaveValue(imperial ? 'F' : 'C');
            await dialog.getByLabel('Warm from').fill('300');
            await dialog.getByRole('button', { name: 'Group efforts' }).press('Enter');
            await expect(dialog).toContainText('Check the temperature and unit.');
            await dialog.getByLabel('Warm from').fill(imperial ? '68' : '20');
            await dialog.getByRole('button', { name: 'Group efforts' }).press('Enter');
            await expect(dialog).toContainText('of 2 included');
            await expect(dialog).not.toContainText('Check the temperature and unit.');
            await expect(dialog).toContainText(imperial ? 'Warm from 68 °F' : 'Warm from 20 °C');
            if (imperial) await page.unroute('**/api/workspace?**');
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
          }
        } else {
          await panel.getByRole('button', { name: /Add report|Edit report/ }).press('Enter');
          await panel.getByLabel('Temperature', { exact: true }).fill('0');
          await panel.getByLabel('Humidity (%)').fill('0');
          await panel.getByLabel('Surface').selectOption('Ice');
          await panel.getByRole('button', { name: 'Save report' }).press('Enter');
          await expect(panel).toContainText('0 °C · 0% humidity · Ice');
          await panel.getByRole('button', { name: '°F' }).click();
          await expect(panel).toContainText('32 °F');
          await panel.getByRole('button', { name: 'Edit report' }).click();
          await panel.getByRole('button', { name: 'Remove' }).click();
          await panel.getByRole('button', { name: 'Confirm removal' }).click();
          await expect(panel.getByRole('button', { name: 'Add report' })).toBeVisible();
        }
        await panel.scrollIntoViewIfNeeded();
        expect(
          await panel.evaluate(
            (n) =>
              n.scrollWidth <= n.clientWidth + 1 &&
              n.getBoundingClientRect().right <= innerWidth + 1,
          ),
        ).toBe(true);
        await page.screenshot({
          path:
            '.runtime/browser/conditions-' + name + '-' + theme + '-' + info.project.name + '.png',
        });
      }
      await page.goto('/races?race=' + f.unreviewed + '&tab=review');
      const blank = page.locator('.effort-conditions');
      await expect(blank).toContainText('Optional');
      await blank.getByRole('button', { name: /Conditions/ }).press('Enter');
      await expect(blank).toContainText('No report yet');
      await expect(blank).toContainText('No device temperature');
      expect(external).toEqual([]);
    },
  );
}
test('standalone agent proposes an explicitly approved condition report', async ({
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
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Effort review');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]!);
    const summary = page.getByRole('region', { name: 'Access summary' });
    await expect(summary).toContainText('Effort conditions');
    await page.getByRole('radio', { name: /^Plan/ }).check();
    await expect(summary).not.toContainText('Effort conditions');
    await page.getByRole('radio', { name: /^Full coaching/ }).check();
    await expect(summary).toContainText('Effort conditions');
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    const read = page.getByRole('checkbox', { name: 'Read effort conditions' });
    const propose = page.getByRole('checkbox', {
      name: 'Propose athlete condition reports and corrections',
    });
    await propose.uncheck();
    await expect(summary).toContainText('Read only.');
    await read.uncheck();
    await expect(summary).not.toContainText('Effort conditions');
    await page.getByRole('button', { name: 'Reset to recommended permissions' }).click();
    await expect(read).toBeChecked();
    await expect(propose).toBeChecked();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    expect(pairing.output()).toContain('Use effort-conditions');
    await expect(page.locator('.permission-receipt')).toContainText('Effort conditions');
    await page.getByRole('button', { name: 'View connected agents' }).click();
    const connectionRow = page
      .locator('.agent-connection-row')
      .filter({ hasText: 'Effort review' })
      .first();
    await connectionRow.getByRole('button', { name: 'Access details' }).click();
    await expect(connectionRow).toContainText('Effort conditions');
    const target = { kind: 'workout', id: f.workout };
    const run = async (cmd: string, body: unknown, ...flags: string[]) => {
      await writeFile(join(agent.home, 'effort.json'), JSON.stringify(body));
      return JSON.parse(await agent.success(cmd, '--file', 'effort.json', ...flags));
    };
    const inspect = () => run('effort-conditions', target);
    const { contextDigest, heat } = await inspect();
    expect(heat[0].limited).toBe(true);
    const draft = {
      contextDigest,
      summary: 'Log the reported start temperature',
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'conditions.report',
          target,
          values: {
            temperature: { unit: 'C', value: 0 },
            coverage: { kind: 'point', fromSeconds: 0 },
          },
        },
      ],
    };
    await run('propose', draft, '--check');
    const pending = await run('propose', draft);
    await page.goto(pending.ownerPath);
    const review = page.getByRole('dialog', { name: 'Review proposed changes' });
    await expect(review).toContainText('Before · No report');
    await expect(review).toContainText('After · 0 °C · At the start');
    const apply = review.getByRole('button', { name: /Apply all/ });
    await expect(apply).toBeDisabled();
    await review.getByRole('checkbox', { name: /I reviewed the source/ }).press('Space');
    const response = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await apply.press('Enter');
    const receipt = await response;
    expect(receipt.ok(), await receipt.text()).toBe(true);
    expect((await inspect()).observations[0].values.temperature.value).toBe(0);
    const undo = await page.request.post('/api/plugins/training/undo', {
      headers: { Origin: baseURL! },
      data: { id: (await receipt.json()).id, idempotencyKey: randomUUID() },
    });
    expect(undo.ok(), await undo.text()).toBe(true);
    expect((await inspect()).observations).toHaveLength(0);
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});
