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
  await expect(
    currentWeek.getByRole('button', { name: 'Open Easy miles', exact: true }),
  ).toBeVisible({ timeout: 15000 });
}
