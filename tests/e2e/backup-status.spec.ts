import { expect, test } from '@playwright/test';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

for (const theme of ['light', 'dark']) {
  for (const storage of ['local', 'remote-mount']) {
    test(`backup protection: ${storage}, ${theme}`, async ({ page }, info) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await page.goto('/login');
      await page.getByLabel('Password', { exact: true }).fill(password!);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Training calendar', exact: true }),
      ).toBeVisible();
      let failed = false;
      await page.route('**/api/workspace?*', async (route) => {
        const response = await route.fetch(),
          body = await response.json();
        const now = new Date().toISOString();
        body.operational = [
          { key: 'worker', value: { state: 'healthy', lastSeen: now } },
          { key: 'backupAttempt', value: { state: failed ? 'failed' : 'succeeded' } },
          { key: 'lastBackup', value: { completedAt: now, verifiedAt: now, storage } },
        ];
        await route.fulfill({ response, json: body });
      });
      await page.goto('/plugins');
      const local = 'Local backup verified; off-server copy not configured';
      const remote = 'Verified backup on registered remote storage';
      await expect(
        page.getByText(storage === 'local' ? local : remote, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(storage === 'local' ? remote : local, { exact: true }),
      ).toHaveCount(0);
      const information = page.getByText(
        'Local backups do not protect against losing this server.',
        { exact: false },
      );
      const troubleshooting = page.getByText(
        'Check the backup service, its logs, separate encryption key and configured destination.',
        { exact: false },
      );
      await expect(troubleshooting).toHaveCount(0);
      if (storage === 'local') {
        await expect(information).toBeVisible();
        await expect(information).not.toHaveAttribute('role', /alert|status/);
      } else await expect(information).toHaveCount(0);
      const status = page
        .locator('.section-block')
        .filter({ has: page.getByRole('heading', { name: 'Instance status', exact: true }) });
      await status.screenshot({
        path: info.outputPath('backup-protection.png'),
        animations: 'disabled',
      });
      failed = true;
      await page.reload();
      await expect(page.getByText('Last backup attempt failed', { exact: true })).toBeVisible();
      await expect(troubleshooting).toBeVisible();
      await expect(information).toHaveCount(0);
    });
  }
}

test('Instance status shows dates as day, short month, year and time', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    body.operational = [
      { key: 'worker', value: { state: 'healthy', lastSeen: '2026-12-05T14:24:11Z' } },
    ];
    await route.fulfill({ response, json: body });
  });
  await page.goto('/plugins');
  await expect(
    page.locator('.operational-status dd').filter({ hasText: /^\d{1,2} Dec 2026, \d{2}:\d{2}$/ }),
  ).toHaveCount(1);
});
