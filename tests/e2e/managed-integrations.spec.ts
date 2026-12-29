import { test, expect } from '@playwright/test';
import { addDays } from '../../packages/ui/src/calendar-dates';
import { rideFit } from '../fixtures/igpsport';
import { signIn } from './race-helpers';

test('a slow activation poll finishes before the next status poll starts', async ({ page }) => {
  await signIn(page, 'light');
  let published = false;
  let inFlight = 0;
  let peak = 0;
  await page.route('**/api/workspace?**', async (route) => {
    // Only simulate the three-week workspace read. The offline calendar independently
    // fetches five weeks from the same endpoint and can run alongside a status poll.
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from');
    if (!from || params.get('to') !== addDays(from, 20)) return route.continue();
    const enabled = published;
    if (enabled) peak = Math.max(peak, ++inFlight);
    try {
      const response = await route.fetch();
      const envelope = await response.json();
      const provider = envelope.plugins.find((plugin: { id: string }) => plugin.id === 'igpsport');
      Object.assign(provider, { enabled, desiredEnabled: true, pending: !enabled });
      Object.assign(provider.managed, {
        activated: enabled,
        phase: enabled ? 'idle' : 'queued',
        managerAvailable: true,
      });
      // Simulate a successful response slower than the 1.5 second activation poll.
      if (enabled) await new Promise((resolve) => setTimeout(resolve, 2100));
      await route.fulfill({ response, json: envelope });
    } finally {
      if (enabled) inFlight--;
    }
  });
  await page.goto('/plugins');
  const row = page.locator('.plugin-row').filter({ hasText: 'iGPSPORT import' });
  await expect(row).toContainText('Enabling');
  published = true;
  await expect(row).toContainText('Enabled', { timeout: 10000 });
  expect(peak).toBe(1);
});

for (const theme of ['light', 'dark']) {
  test(`enables an integration without a connection and disables it in another tab in ${theme}`, async ({
    page,
    context,
  }, info) => {
    const source = info.project.name === 'mobile' ? 'COROS' : 'iGPSPORT';
    const id = source.toLowerCase();
    await context.addInitScript(
      (value) => localStorage.setItem('athlete-panel-theme', value),
      theme,
    );
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
    await page.goto('/settings?tab=activity-sources');
    const control = page.getByRole('button', {
      name: new RegExp(`^(Re-enable|Set up) ${source}$`),
    });
    await expect(control).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const tab = await context.newPage();
    await tab.goto('/plugins');
    const row = tab.locator('.plugin-row').filter({ hasText: source + ' import' });
    await expect(row).toContainText(/Available|Disabled/);
    const upload = await page.request.post('/api/plugins/' + id + '/uploads/fit', {
      headers: { Origin: new URL(page.url()).origin },
    });
    expect(upload.status()).toBe(404);
    const again = (await control.innerText()).includes('Re-enable');
    const manage = page.getByRole('button', { name: 'Manage ' + source, exact: true });
    if (again) {
      await control.click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Re-enable', exact: true })
        .click();
      await expect(row).toContainText('Enabled', { timeout: 15000 });
      await expect(
        manage.or(page.getByRole('button', { name: 'Set up ' + source, exact: true })),
      ).toBeVisible({ timeout: 15000 });
    }
    // Other scenarios may clear the owner's saved choices between runs.
    if (!again || !(await manage.isVisible())) {
      await control.click();
      const setup = page.getByRole('dialog', { name: 'Set up ' + source });
      await expect(setup.getByRole('radio', { name: /Import FIT files/ })).toBeChecked();
      const cancel = setup.getByRole('button', { name: 'Cancel' });
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(setup.getByRole('button', { name: 'Continue' })).toBeInViewport({ ratio: 1 });
      await cancel.click();
      await expect(control).toBeFocused();
      await expect(row).toContainText(again ? 'Enabled' : 'Available');
      await control.click();
      await setup.getByRole('button', { name: 'Continue' }).click();
      const form = page.getByRole('dialog', { name: source + ' setup' });
      await expect(form.getByRole('heading', { name: /Import FIT files/ })).toBeVisible({
        timeout: 15000,
      });
      await form.getByRole('button', { name: 'Done' }).click();
      await page.reload();
    }
    await expect(manage).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-source="' + id + '"]')).toContainText('File import');
    await expect(row).toContainText('Enabled');
    await manage.click();
    const saved = page.getByRole('dialog', { name: source, exact: true });
    await expect(saved).toHaveAccessibleDescription('File import');
    await expect(saved.getByRole('button', { name: 'Open ' + source })).toHaveAttribute(
      'data-variant',
      'default',
    );
    await expect(saved.getByRole('button', { name: /Disconnect|Pause imports/ })).toHaveCount(0);
    await saved.getByRole('button', { name: /Import FIT files/ }).click();
    const files = page.getByRole('dialog', { name: source + ' setup' });
    await expect(files.getByRole('button', { name: 'Open ' + source })).toHaveAttribute(
      'data-variant',
      'outline',
    );
    await expect(files.getByRole('heading', { name: /Import FIT files/ })).toBeVisible();
    await files.getByRole('button', { name: 'Done' }).click();
    await expect(manage).toBeFocused();
    if (id === 'igpsport') {
      const send = () =>
        page.request.post('/api/plugins/igpsport/uploads/fit', {
          headers: { Origin: new URL(page.url()).origin },
          multipart: {
            file: {
              name: 'training.fit',
              mimeType: 'application/octet-stream',
              buffer: Buffer.from(rideFit()),
            },
            metadata: '{}',
          },
        });
      const first = await send();
      expect(first.ok()).toBe(true);
      const repeated = await send();
      expect(await repeated.json()).toMatchObject({
        outcome: 'unchanged',
        activityId: (await first.json()).activityId,
      });
    }

    await tab.goto('/' + id);
    await expect(tab.getByRole('heading', { name: new RegExp(source) }).first()).toBeVisible();
    await tab.goto('/plugins');
    await row.getByRole('button', { name: 'Disable', exact: true }).click();
    await tab
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Disable', exact: true })
      .click();
    await expect(row).toContainText('Disabled', { timeout: 15000 });
    await expect(control).toBeVisible();
    await page.goto('/' + id);
    await expect(page.getByRole('button', { name: 'Manage plugins' })).toBeVisible();
  });
}
