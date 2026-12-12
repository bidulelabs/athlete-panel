import { expect, test } from '@playwright/test';
import { signIn } from './race-helpers';

test('the calendar footer without a timezone links to Settings', async ({ page }) => {
  await signIn(page, 'light');
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.profile = null;
    await route.fulfill({ response, json: body });
  });
  await page.goto('/calendar');

  const footer = page.locator('.calendar-footer');
  const link = footer.getByRole('link', { name: 'Set your timezone in profile' });
  await expect(link).toHaveAttribute('href', '/settings?tab=profile');
  await link.click();
  await expect(page.getByLabel('Timezone', { exact: true })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the calendar footer with a timezone shows it without a link', async ({ page }) => {
  await signIn(page, 'dark');
  await page.goto('/calendar');

  const footer = page.locator('.calendar-footer');
  await expect(footer).toContainText('Calendar timezone ·');
  await expect(footer.getByRole('link')).toHaveCount(0);
});
