import { expect, test, type Page } from '@playwright/test';
import { applicationVersionSchema } from '@athlete-panel/contracts';
import rootPackage from '../../package.json' with { type: 'json' };
import { sourceDigest } from '../../scripts/lib/source-files';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}

for (const theme of ['light', 'dark']) {
  test(`running web version in Settings and Plugins, ${theme}`, async ({ page }, info) => {
    await page.addInitScript((theme) => localStorage.setItem('athlete-panel-theme', theme), theme);
    await signIn(page);
    const response = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25');
    expect(response.ok()).toBe(true);
    const workspace = await response.json();
    const version = applicationVersionSchema.parse(workspace.applicationVersion);
    expect(version.version).toBe(rootPackage.version);
    // The completed build must leave the same source identity for the next build.
    if (version.kind === 'source') expect(version.revision).toBe(await sourceDigest(process.cwd()));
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
        await expect(page.getByRole('heading', { name: 'App status', exact: true })).toBeFocused();
        await expect(page.getByRole('heading', { name: 'Recovery help' })).toBeVisible();
        await page.getByRole('link', { name: 'Back to Settings' }).press('Enter');
        await expect(appStatus).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/settings\?tab=app-status$/);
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

test('Plugins retries a failed first workspace load while the owner is signed in', async ({
  page,
}) => {
  await signIn(page);
  await page.clock.install();
  await page.route('**/api/workspace?*', (route) =>
    route.fulfill({ status: 500, json: { error: { message: 'Temporary failure' } } }),
  );
  await page.goto('/plugins');
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByText('Application version', { exact: true })).toHaveCount(0);
  await page.unroute('**/api/workspace?*');
  await page.clock.fastForward(31_000);
  await expect(page.getByText('Application version', { exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
});

const setupAdvice = 'Configure a backup destination on your server';
const recoveryAdvice =
  'Keep the backup key and application encryption key separately from the archive';

for (const scenario of [
  {
    name: 'without a recorded backup',
    operational: [],
    expected: setupAdvice,
    absent: recoveryAdvice,
  },
  {
    name: 'after a successful backup',
    operational: [{ key: 'lastBackup', value: { completedAt: '2026-12-10T12:00:00Z' } }],
    expected: recoveryAdvice,
    absent: setupAdvice,
  },
]) {
  test(`App status gives recovery help ${scenario.name}`, async ({ page }) => {
    await signIn(page);
    const response = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25');
    expect(response.ok()).toBe(true);
    const workspace = { ...(await response.json()), operational: scenario.operational };
    await page.route('**/api/workspace?*', (route) => route.fulfill({ json: workspace }));
    await page.goto('/settings?tab=app-status');
    const help = page.getByRole('region', { name: 'Recovery help' });
    await expect(help).toContainText(scenario.expected);
    await expect(help).not.toContainText(scenario.absent);
  });
}
