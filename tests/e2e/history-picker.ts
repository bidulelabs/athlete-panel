import { expect, type Page } from '@playwright/test';

export async function chooseHistoryDate(page: Page, date: string) {
  await page.getByRole('button', { name: /^Choose history dates/ }).click();
  await page.getByLabel('Jump to date', { exact: true }).fill(date);
  await page.getByRole('button', { name: 'Show period', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'History date picker' })).not.toBeVisible();
  await expect(page.getByRole('button', { name: /^Choose history dates/ })).toBeFocused();
}
