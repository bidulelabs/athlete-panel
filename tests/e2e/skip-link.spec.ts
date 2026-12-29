import { expect, test, type Page } from '@playwright/test';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}

test(
  'the skip link is the first stop, shows on focus and moves focus into the page',
  { tag: '@smoke' },
  async ({ page }) => {
    await signIn(page);
    const skipLink = page.getByRole('link', { name: 'Skip to main content', exact: true });
    await expect(skipLink).not.toBeInViewport();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport({ ratio: 1 });
    const addressBefore = page.url();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main')).toBeFocused();
    expect(page.url()).toBe(addressBefore);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(true);
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
  },
);

test('the navigation marks the open page and follows a page change', async ({ page }) => {
  await signIn(page);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const calendar = nav.getByRole('link', { name: 'Calendar', exact: true });
  const charts = nav.getByRole('link', { name: 'Progress', exact: true });
  const season = nav.getByRole('link', { name: 'Season', exact: true });
  await expect(calendar).toHaveAttribute('aria-current', 'page');
  await expect(charts).not.toHaveAttribute('aria-current');
  await expect(season).not.toHaveAttribute('aria-current');
  await charts.click();
  await expect(page.getByRole('heading', { name: 'Charts', exact: true })).toBeVisible();
  await expect(charts).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Training', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(calendar).not.toHaveAttribute('aria-current');
});
