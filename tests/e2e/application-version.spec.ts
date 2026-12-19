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

async function readWorkspace(page: Page) {
  const response = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25');
  expect(response.ok()).toBe(true);
  return response.json();
}

for (const theme of ['light', 'dark']) {
  test(`running web version in Settings and Plugins, ${theme}`, async ({ page }, info) => {
    await page.addInitScript((theme) => localStorage.setItem('athlete-panel-theme', theme), theme);
    await signIn(page);
    const workspace = await readWorkspace(page);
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
        await expect(directory.getByRole('link')).toHaveCount(5);
        await expect(directory.getByRole('link', { name: /^Plugins/ })).toHaveAttribute(
          'href',
          '/plugins',
        );
        await expect(directory.getByRole('link', { name: /^Coaching/ })).toHaveAttribute(
          'href',
          '/settings?tab=coaching',
        );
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

test('Settings wraps long names and versions without pushing links offscreen', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page);
  const name = 'W'.repeat(255);
  const version = `1.2.3-${'a'.repeat(100)}`;
  const workspace = await readWorkspace(page);
  workspace.state.profile.displayName = name;
  workspace.applicationVersion.version = version;
  await page.route('**/api/workspace?*', (route) => route.fulfill({ json: workspace }));
  await page.goto('/settings');
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  for (const text of [name, version]) {
    const row = sections.getByRole('link').filter({ hasText: text });
    await expect(row).toBeVisible();
    expect(await row.evaluate((link) => link.scrollWidth <= link.clientWidth)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.screenshot({
      path: info.outputPath(`long-settings-${theme}.png`),
      animations: 'disabled',
      fullPage: true,
      scale: 'css',
    });
  }

  const owner = page.locator('.owner-row');
  await expect(owner).toContainText(name);
  expect(await owner.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
});

for (const path of ['/plugins', '/settings?tab=app-status']) {
  test(`App status retries a failed first workspace load at ${path}`, async ({ page }) => {
    await signIn(page);
    const workspace = await readWorkspace(page);
    await page.clock.install();
    let failed = true;
    let reads = 0;
    await page.route('**/api/workspace?*', (route) => {
      if (failed)
        return route.fulfill({ status: 500, json: { error: { message: 'Temporary failure' } } });
      reads++;
      // Omit the session expiry header so the offline calendar doesn't start its own range read.
      return route.fulfill({ json: workspace });
    });
    await page.goto(path);
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByText('Application version', { exact: true })).toHaveCount(0);
    failed = false;
    await page.clock.fastForward(31_000);
    await expect(page.getByText('Application version', { exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);

    reads = 0;
    delete workspace.applicationVersion;
    await page.clock.fastForward(31_000);
    await expect(page.getByText('Version unavailable', { exact: true })).toBeVisible();
    expect(reads).toBe(1);
  });
}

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
    const workspace = { ...(await readWorkspace(page)), operational: scenario.operational };
    await page.route('**/api/workspace?*', (route) => route.fulfill({ json: workspace }));
    await page.goto('/settings?tab=app-status');
    const help = page.getByRole('region', { name: 'Recovery help' });
    await expect(help).toContainText(scenario.expected);
    await expect(help).not.toContainText(scenario.absent);
  });
}
