import { type Page } from '@playwright/test';

export async function openAccountMenu(page: Page) {
  await page.getByRole('button', { name: /^Account menu/ }).click();
}

export async function switchTheme(page: Page, projectName: string, theme: 'light' | 'dark') {
  if (projectName === 'mobile') {
    await page.getByRole('button', { name: 'Change color theme', exact: true }).click();
    return;
  }
  await openAccountMenu(page);
  await page.getByRole('button', { name: `Switch to ${theme} mode`, exact: true }).click();
}
