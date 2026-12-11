import { goToCalendarDate } from './calendar-picker';
import { test, expect, type Page } from '@playwright/test';
import { calendarId } from '../fixtures/calendar';
import { weeklyFixture } from '../fixtures/weekly';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(new Date('2030-01-09T12:00:00Z'));
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), state: weeklyFixture() },
    });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await goToCalendarDate(page, '2030-01-07');
}

async function openDuplicateWeek(page: Page) {
  await openCalendar(page);
  const week = page.locator('.calendar-week').first();
  await week.getByRole('button', { name: /^Expand summary/ }).click();
  await week.getByRole('button', { name: 'Duplicate week', exact: true }).click();
  return page.getByRole('dialog', { name: 'Duplicate week', exact: true });
}

test('duplicates the planned week onto the next week in one save', async ({ page }) => {
  const dialog = await openDuplicateWeek(page);
  await expect(dialog.getByLabel('Duplicate to the week of')).toHaveValue('2030-01-14');
  await expect(dialog).toContainText(/4 workouts will be added to 14.+20 Jan 2030/);
  const saved: { action: string; id: string; values: { title: string; schedule: unknown } }[][] =
    [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    saved.push(route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await dialog.getByRole('button', { name: 'Duplicate week', exact: true }).click();
  await expect(dialog).toContainText(/Duplicated 4 workouts to 14.+20 Jan 2030/);
  expect(saved).toHaveLength(1);
  expect(saved[0]!.map((command) => command.action)).toEqual(Array(4).fill('workout.duplicate'));
  expect(saved[0]!.map((command) => command.values.title)).toEqual([
    'Steady endurance ride',
    'Short easy run',
    'Skipped run',
    'Pending ride',
  ]);
  expect(saved[0]!.map((command) => command.values.schedule)).toEqual([
    { kind: 'plan', planId: calendarId(1), day: 8 },
    { kind: 'independent', date: '2030-01-15' },
    { kind: 'independent', date: '2030-01-16' },
    { kind: 'independent', date: '2030-01-17' },
  ]);
  await dialog.getByRole('button', { name: 'Show that week', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.calendar-day').first()).toHaveAttribute('data-date', '2030-01-14');
});

test('refuses to duplicate a week onto itself', async ({ page }) => {
  const dialog = await openDuplicateWeek(page);
  await dialog.getByLabel('Duplicate to the week of').fill('2030-01-09');
  await expect(dialog).toContainText('Choose a different week');
  await expect(dialog.getByRole('button', { name: 'Duplicate week', exact: true })).toBeDisabled();
});

test('offers no duplication for a week without planned workouts', async ({ page }) => {
  await openCalendar(page);
  const week = page.locator('.calendar-week').nth(1);
  await week.getByRole('button', { name: /^Expand summary/ }).click();
  await expect(week.getByRole('button', { name: 'Show details' })).toBeVisible();
  await expect(week.getByRole('button', { name: 'Duplicate week', exact: true })).toHaveCount(0);
});
