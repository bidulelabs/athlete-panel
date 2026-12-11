import { expect, test } from '@playwright/test';
import { applicationVersionSchema } from '@athlete-panel/contracts';
import rootPackage from '../../package.json' with { type: 'json' };

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

for (const theme of ['light', 'dark']) {
  test(`running web version in Settings and Plugins, ${theme}`, async ({ page }, info) => {
    await page.addInitScript((theme) => localStorage.setItem('athlete-panel-theme', theme), theme);
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    const response = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25');
    expect(response.ok()).toBe(true);
    const workspace = await response.json();
    const version = applicationVersionSchema.parse(workspace.applicationVersion);
    expect(version.version).toBe(rootPackage.version);
    const label = { commit: 'Commit', source: 'Source', 'source-at-startup': 'Source at startup' }[
      version.kind
    ];
    for (const path of ['settings', 'plugins']) {
      await page.goto('/' + path);
      if (path === 'settings') {
        const directory = page.getByRole('navigation', { name: 'Settings sections' });
        await expect(directory.getByRole('link')).toHaveCount(3);
        const appStatus = directory.getByRole('link', { name: /^App status/ });
        await expect(appStatus).toContainText(`v${version.version} · Backups and recovery`);
        await appStatus.focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/settings\?tab=app-status$/);
        await expect(page.getByRole('heading', { name: 'Recovery help' })).toBeVisible();
        await page.reload();
      }
      await expect(page.getByRole('heading', { name: 'App status', exact: true })).toBeVisible();
      const status = page.locator('.operational-status');
      await expect(status.getByText('Application version', { exact: true })).toBeVisible();
      await expect(
        status
          .getByRole('definition')
          .filter({ hasText: `v${version.version} · ${label} ${version.revision.slice(0, 12)}` }),
      ).toBeVisible();
      await expect(status.getByText('Background worker', { exact: true })).toBeVisible();
      await status.screenshot({
        path: info.outputPath(`${path}-${theme}.png`),
        animations: 'disabled',
      });
    }
    const legacyWorkspace = { ...workspace };
    delete legacyWorkspace.applicationVersion;
    await page.route('**/api/workspace?*', (route) => route.fulfill({ json: legacyWorkspace }));
    await page.goto('/settings');
    const appStatus = page.getByRole('link', { name: /^App status/ });
    await expect(appStatus).toContainText('Version unavailable');
    await appStatus.click();
    await expect(page.getByText('Version unavailable', { exact: true })).toBeVisible();
    await expect(page.getByText('Backup protection', { exact: true })).toBeVisible();
  });
}
