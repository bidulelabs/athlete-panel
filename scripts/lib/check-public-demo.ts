import { expect, type Page } from '@playwright/test';

export async function checkPublicDemo(page: Page, origin: string) {
  const health = await page.request.get(origin + '/api/health', { maxRedirects: 0 });
  expect(health.status()).toBe(200);
  await page.goto(origin);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.url() === origin + '/api/auth/login' && r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Enter Demo', exact: true }).click(),
  ]);
  if (response.status() !== 200) throw new Error(`Enter Demo returned HTTP ${response.status()}.`);
  await expect(page).toHaveURL(origin + '/calendar', { timeout: 15000 });
  const currentWeek = page.locator('[data-week-start]').filter({ has: page.locator('.is-today') });
  const easyMiles = currentWeek.getByRole('button', { name: 'Open Easy miles', exact: true });
  await expect(easyMiles).toBeVisible({ timeout: 15000 });

  const openNav = page.locator('.mobile-bar').getByRole('button', { name: /^Account menu/ });
  const mobileNav = await openNav.isVisible();
  if (mobileNav) await openNav.click();
  const nav = page.getByRole('navigation', { name: mobileNav ? 'Workspace' : 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Trainer', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Printable week', exact: true })).toHaveCount(0);
  if (mobileNav) await page.keyboard.press('Escape');
  const account = page.getByRole('button', { name: /^Account menu/ });
  await expect(account).toHaveAccessibleName(/Shared public demo/);
  await account.click();
  await expect(page.getByText('Shared public demo · Sample data')).toBeVisible();
  await expect(page.getByText('Your server. Your data.')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await easyMiles.click();
  const details = page.getByRole('complementary', { name: 'Workout details' });
  await expect(details).toBeVisible();
  // The demo ride moves into history as the week progresses.
  if (await details.getByText(/^(Completed|Partial|Skipped)$/).count())
    await details.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('button', { name: 'Preview ride', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download ZWO', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ride on trainer', exact: true })).toBeVisible();
}
