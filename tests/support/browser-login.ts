import { expect, type Page } from '@playwright/test';

export async function signIn(page: Page, theme: string) {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error('Synthetic E2E_PASSWORD required.');
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
