import { firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { test, expect, type Page } from '@playwright/test';
import { calendarId } from '../fixtures/calendar';
import { weeklyFixture } from '../fixtures/weekly';
import type { WorkspaceState } from '@athlete-panel/contracts';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

// "Show that week" can render the new dates before the workspace refresh finishes.
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

const onDates =
  (...dates: string[]) =>
  (state: WorkspaceState) => {
    state.workouts.forEach((workout, index) => {
      workout.schedule = { kind: 'independent', date: dates[index]! };
    });
  };

type Calendar = { sundayWeeks?: boolean; date?: string; edit?: (state: WorkspaceState) => void };

async function openCalendar(page: Page, { sundayWeeks = false, date, edit }: Calendar = {}) {
  await page.clock.setFixedTime(new Date('2030-01-09T12:00:00Z'));
  const state = weeklyFixture();
  if (sundayWeeks) state.profile!.weekStartsOnPreference = 'sunday';
  edit?.(state);
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state } });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await goToCalendarDate(page, date ?? (sundayWeeks ? '2030-01-06' : '2030-01-07'));
}

async function openDuplicateWeek(page: Page, calendar: Calendar = {}, weekIndex = 0) {
  await openCalendar(page, calendar);
  const week = page.locator('.calendar-week').nth(weekIndex);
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

test('lists the workouts that land before their plan starts and says so after saving', async ({
  page,
}) => {
  const dialog = await openDuplicateWeek(page);
  await dialog.getByLabel('Duplicate to the week of').fill('2029-12-31');
  await expect(dialog).toContainText(/3 workouts will be added to 31 Dec 2029/);
  await expect(dialog).toContainText('These cannot be placed in that week');
  await expect(dialog).toContainText('Steady endurance ride (2030-01-07): This plan starts on');
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await dialog.getByRole('button', { name: 'Duplicate week', exact: true }).click();
  await expect(dialog).toContainText(/Duplicated 3 workouts to .*1 workout could not be placed\./);
});

test('copies a week that starts on Sunday onto the next Sunday week', async ({ page }) => {
  const dialog = await openDuplicateWeek(page, { sundayWeeks: true });
  await expect(dialog.getByLabel('Duplicate to the week of')).toHaveValue('2030-01-13');
  await expect(dialog).toContainText(/4 workouts will be added to 13.+19 Jan 2030/);
  await dialog.getByLabel('Duplicate to the week of').fill('2030-01-12');
  await expect(dialog).toContainText('Choose a different week');
  await expect(dialog.getByRole('button', { name: 'Duplicate week', exact: true })).toBeDisabled();
});

test('keeps the week it saves to while the save is pending', async ({ page }) => {
  const dialog = await openDuplicateWeek(page);
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await delayed;
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  try {
    await dialog.getByRole('button', { name: 'Duplicate week', exact: true }).click();
    await expect(dialog.getByLabel('Duplicate to the week of')).toBeDisabled();
  } finally {
    release();
  }
  await expect(dialog).toContainText(/Duplicated 4 workouts to 14.+20 Jan 2030/);
  await dialog.getByRole('button', { name: 'Show that week', exact: true }).click();
  await expect(page.locator('.calendar-day').first()).toHaveAttribute('data-date', '2030-01-14');
});

for (const sundayWeeks of [false, true]) {
  test(`opens on the last week of the calendar with ${sundayWeeks ? 'Sunday' : 'Monday'} weeks`, async ({
    page,
  }) => {
    const edit = onDates('9999-12-21', '9999-12-22', '9999-12-23', '9999-12-24');
    const dialog = await openDuplicateWeek(page, { sundayWeeks, date: '9999-12-11', edit }, -1);
    const date = dialog.getByLabel('Duplicate to the week of');
    const submit = dialog.getByRole('button', { name: 'Duplicate week', exact: true });
    await expect(dialog).toContainText('Choose a date between 0001-01-07 and 9999-12-11');
    await expect(submit).toBeDisabled();
    await date.fill('9999-12-30');
    await expect(dialog).toContainText('Choose a date between 0001-01-07 and 9999-12-11');
    await expect(submit).toBeDisabled();
    await date.fill('9999-12-04');
    await expect(dialog).toContainText('4 workouts will be added');
    await expect(submit).toBeEnabled();
  });
}

test('shows the first week of the calendar after copying into it', async ({ page }) => {
  const edit = onDates('0001-01-16', '0001-01-17', '0001-01-18', '0001-01-19');
  const dialog = await openDuplicateWeek(page, { date: '0001-01-15', edit });
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '0001-01-15');
  await dialog.getByLabel('Duplicate to the week of').fill('0001-01-07');
  await expect(dialog).toContainText('4 workouts will be added');
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await dialog.getByRole('button', { name: 'Duplicate week', exact: true }).click();
  await expect(dialog).toContainText('Duplicated 4 workouts');
  await dialog.getByRole('button', { name: 'Show that week', exact: true }).click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '0001-01-01');
});

for (const [sourceDay, workoutDates, prefilled] of [
  ['0001-01-07', ['0001-01-02', '0001-01-03', '0001-01-04', '0001-01-05'], '0001-01-08'],
  ['9999-12-06', ['9999-12-07', '9999-12-08', '9999-12-09', '9999-12-10'], ''],
] as const) {
  test(`prefills the next week only when it is a supported date: ${sourceDay}`, async ({
    page,
  }) => {
    const dialog = await openDuplicateWeek(page, {
      date: sourceDay,
      edit: onDates(...workoutDates),
    });
    await expect(dialog.getByLabel('Duplicate to the week of')).toHaveValue(prefilled);
  });
}
