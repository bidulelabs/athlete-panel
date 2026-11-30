import { expect, type Page } from '@playwright/test';

export function firstCalendarWeek(page: Page) {
  return page.locator('[data-week-start]').first();
}

export async function calendarDateOption(page: Page, date: string) {
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date', exact: true });
  const year = picker.getByLabel('Calendar year');
  await year.fill(date.slice(0, 4));
  await year.press('Tab');
  await picker.getByLabel('Calendar month').selectOption(String(Number(date.slice(5, 7)) - 1));
  const label = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(
    new Date(date + 'T12:00:00Z'),
  );
  return picker.getByRole('button', { name: label, exact: true });
}

export async function goToCalendarDate(page: Page, date: string) {
  await (await calendarDateOption(page, date)).click();
  await expect(page.locator('[data-date="' + date + '"]')).toBeFocused();
}
