import { expect, type Page } from '@playwright/test';

export function firstCalendarWeek(page: Page) {
  return page.locator('[data-week-start]').first();
}

export async function expectPhoneDayAtTop(page: Page, date?: string) {
  const day = page.locator(date ? `[data-date="${date}"]` : '.calendar-day[aria-current="date"]');
  await expect(day).toBeInViewport();
  await expect
    .poll(() =>
      day.evaluate((element) => {
        const heading = element.closest('.calendar-week')!.querySelector('.week-summary-heading')!;
        const toolbar = document.querySelector('.calendar-sticky')!;
        const bottom = Math.max(
          heading.getBoundingClientRect().bottom,
          toolbar.getBoundingClientRect().bottom,
        );
        return element.getBoundingClientRect().top - bottom;
      }),
    )
    .toBeCloseTo(8, -1);
}

export async function calendarDateOption(page: Page, date: string) {
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date', exact: true });
  const year = picker.getByLabel('Calendar year');
  await year.fill(date.slice(0, 4));
  await year.press('Tab');
  await picker.getByLabel('Calendar month').selectOption(String(Number(date.slice(5, 7)) - 1));
  // Node and the browser can use different locale data for punctuation in full dates.
  const label = await page.evaluate(
    (day) =>
      new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    date,
  );
  return picker.getByRole('button', { name: label, exact: true });
}

export async function goToCalendarDate(page: Page, date: string) {
  await (await calendarDateOption(page, date)).click();
  await expect(page.locator('[data-date="' + date + '"]')).toBeFocused();
}
