import { test, expect } from '@playwright/test';

test('Athlete Panel identity fits login and navigation and keeps the existing theme', async ({
  page,
  context,
}, info) => {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');
  await page.addInitScript(() => {
    localStorage.setItem('athlete-panel-theme', 'light');
  });
  await page.goto('/login');
  await expect(page).toHaveTitle('Athlete Panel · Your training workspace');
  await expect(page.locator('.brand')).toContainText('Athlete Panel');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === 'athlete_panel_session' && cookie.httpOnly,
    ),
  ).toBe(true);
  await expect(page).toHaveTitle('Calendar · Athlete Panel');
  const opener = page.getByRole('button', { name: 'Open navigation' });
  if (await opener.isVisible()) await opener.click();
  const brand = page.locator('.sidebar .brand, .navigation-sheet .brand');
  await expect(brand).toHaveText('Athlete Panel.');
  expect(await brand.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(brand).toBeInViewport();
  await page.screenshot({
    path: `.runtime/product-identity/brand-${info.project.name}.png`,
    animations: 'disabled',
  });
});

test('every page names itself in the browser tab', async ({ page }) => {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveTitle('Calendar · Athlete Panel');
  for (const [path, title] of [
    ['/plans', 'Training plans'],
    ['/settings', 'Settings'],
    ['/plugins', 'Plugins'],
  ]) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${title} · Athlete Panel`);
  }
  const opener = page.getByRole('button', { name: 'Open navigation' });
  if (await opener.isVisible()) await opener.click();
  await page
    .locator('.sidebar, .navigation-sheet')
    .getByRole('link', { name: 'Training plans', exact: true })
    .click();
  await expect(page).toHaveTitle('Training plans · Athlete Panel');
});

test('an unavailable page goes back to the default browser tab title', async ({ page }) => {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveTitle('Calendar · Athlete Panel');
  await page.goto('/nowhere');
  await expect(
    page.getByRole('heading', { name: 'This workspace is not available' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Athlete Panel · Your training workspace');
  await page.getByRole('button', { name: 'Manage plugins' }).click();
  await expect(page).toHaveTitle('Plugins · Athlete Panel');
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'This workspace is not available' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Athlete Panel · Your training workspace');
});
