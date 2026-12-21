import { expect, type Page } from '@playwright/test';

export async function openPlanDetails(page: Page, title: string) {
  await page.getByRole('button', { name: /^Your plans/ }).click();
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
}

export async function expectPlanAbsent(page: Page, title: string) {
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeHidden();
  const picker = page.getByRole('button', { name: /^Your plans/ });
  await expect(
    picker.or(page.getByRole('button', { name: 'Create your first plan' })),
  ).toBeVisible();
  if (await picker.isVisible()) {
    await picker.click();
    await expect(page.locator('.plans-list')).toBeVisible();
    await expect(page.getByRole('button', { name: `Open ${title}`, exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
  }
}

export async function openPlanActions(page: Page) {
  const trigger = page.getByRole('button', { name: 'Plan actions', exact: true });
  await expect(
    trigger.or(page.getByRole('button', { name: 'Create your first plan' })),
  ).toBeVisible();
  if (await trigger.isVisible()) await trigger.click();
}

export async function openPlanHistory(page: Page) {
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
}
