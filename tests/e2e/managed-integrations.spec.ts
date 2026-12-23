import { rideFit } from '../fixtures/igpsport';
import { test, expect } from '@playwright/test';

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
      name: new RegExp(`^(Re-enable|Enable) ${source}$`),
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
    await control.click();
    if (again) await page.getByRole('button', { name: 'Re-enable', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Add ' + source, exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(row).toContainText('Enabled');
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
    await page.screenshot({
      path: `.runtime/browser/managed-${info.project.name}-${theme}.png`,
      scale: 'css',
    });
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
