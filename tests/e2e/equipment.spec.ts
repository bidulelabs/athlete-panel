import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { signIn } from './race-helpers';

async function undo(page: Page, baseURL: string, id: string) {
  const response = await page.request.post('/api/plugins/training/undo', {
    headers: { Origin: baseURL },
    data: { id, idempotencyKey: randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
for (const theme of ['light', 'dark'])
  test(
    'Equipment settings save a location and preserve the draft in ' + theme,
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      await page.goto('/settings?tab=coaching');
      await page.getByRole('button', { name: 'Add training location' }).click();
      await page.getByLabel('Location name').fill('Home');
      await page.getByLabel('Search equipment').fill('dumb');
      await page
        .getByRole('combobox', { name: 'Add equipment', exact: true })
        .selectOption('dumbbells');
      await page.getByRole('combobox', { name: 'Weight type' }).selectOption('adjustable');
      await page.getByLabel('Quantity').fill('2');
      await page.getByLabel('Minimum per item').fill('2');
      await page.getByLabel('Maximum per item').fill('24');
      await page.getByLabel('Weight increment').fill('2');
      await page
        .getByRole('combobox', { name: 'Preference at this location' })
        .selectOption('preferred');
      await page.screenshot({
        path: '.runtime/gear-settings-' + test.info().project.name + '-' + theme + '.png',
        fullPage: true,
      });
      await page.getByRole('tab', { name: 'Profile & zones' }).click();
      await page.getByRole('tab', { name: 'Coaching', exact: true }).click();
      await expect(page.getByLabel('Maximum per item')).toHaveValue('24');
      const saving = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
      await page.getByRole('button', { name: 'Save preferences' }).click();
      const saved = await (await saving).json();
      try {
        await expect(page.getByText('Preferences saved.')).toBeVisible();
        await page.reload();
        await expect(page.getByRole('button', { name: 'Edit Home' })).toBeVisible();
        await expect(page.getByText(/2 × 2 (kg|lb)/)).toBeVisible();
        await page.getByRole('button', { name: 'Edit Home' }).click();
        await page.getByRole('button', { name: 'Duplicate location' }).click();
        await expect(page.getByLabel('Location name')).toHaveValue('Home copy');
        await page.getByRole('combobox', { name: 'Equipment list' }).selectOption('bodyweight');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      } finally {
        await undo(page, baseURL!, saved.id);
      }
    },
  );
