import { test, expect } from '@playwright/test';
import { courseRace } from '../fixtures/race-analysis';
import { createRace, signIn } from './race-helpers';

const raceDay = courseRace().date;
const calendarDay = (date: string) => `[data-date="${date}"]`;

test('Open calendar on Races opens the week of the race', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);

  await page.goto(`/races?race=${raceId}`);
  await expect(page.locator(calendarDay(raceDay))).toHaveCount(0);
  const calendar = page.getByRole('link', { name: 'Open calendar', exact: true });
  const toolbar = page.locator('.season-tools');
  await expect(toolbar.getByRole('button', { name: 'Race history', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('link', { name: /calendar/i })).toHaveCount(0);
  await expect(
    page.locator('.race-selector').getByRole('link', { name: 'Open calendar', exact: true }),
  ).toBeVisible();
  await expect(calendar).toHaveAttribute('href', '/calendar?date=' + raceDay);
  await page.getByRole('tab', { name: 'Season planner', exact: true }).click();
  await expect(
    page.locator('.season-preview').getByRole('link', { name: 'Open calendar', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /^Open calendar/ })).toHaveCount(1);
  await calendar.click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${raceDay}$`));
  await expect(page.locator(calendarDay(raceDay))).toBeVisible();
});

test('a week of the Preparation table opens that week in the calendar', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);

  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
  await page.getByText('Week by week', { exact: true }).click();
  const weeks = page.getByRole('table').filter({ hasText: 'Week of' });
  await weeks.locator('tbody tr').last().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?date=${raceDay.slice(0, 4)}-`));
  await expect(page.locator(calendarDay(raceDay))).toBeVisible();
});
