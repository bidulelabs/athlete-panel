import { navigate } from './navigation';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { chooseHistoryDate } from './history-picker';
import { signIn } from './race-helpers';

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

async function appleUpload(page: Page, baseURL: string) {
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL },
    data: {},
  });
  const { token } = await pair.json();
  return async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
}

const activitiesLoaded = (page: Page) =>
  expect(page.getByRole('region', { name: 'Activity summary' })).toBeVisible();

test('Activities opens on the last 30 days and keeps its range apart from Calendar', async ({
  page,
  baseURL,
}) => {
  const date = daysAgo(12);
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'hiking',
    inizio: `${date}T10:00:00Z`,
    fine: `${date}T12:00:00Z`,
    durata_s: 7200,
  });
  await signIn(page, 'light');
  const upload = await appleUpload(page, baseURL!);
  try {
    await upload({ allenamenti: [watch] });
    await page.goto('/calendar');
    await goToCalendarDate(page, '2025-03-10');
    const calendarWeek = await firstCalendarWeek(page).getAttribute('data-week-start');

    await navigate(page, 'Activities');
    await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible();
    const hike = page.getByRole('button', { name: 'View Hiking', exact: true });
    await expect(page.getByRole('radio', { name: '30 days', exact: true })).toBeChecked();
    await expect(hike).toBeVisible();
    const range = page.locator('.history-range');
    const defaultRange = await range.textContent();

    await page.getByRole('textbox', { name: 'Search activities' }).fill('hiking');
    await expect(hike).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(range).toHaveText(defaultRange!);

    await page.getByRole('radio', { name: '7 days', exact: true }).click();
    await expect(page.getByRole('radio', { name: '7 days', exact: true })).toBeChecked();
    await activitiesLoaded(page);
    await expect(hike).toHaveCount(0);
    await page.getByRole('radio', { name: '90 days', exact: true }).click();
    await expect(hike).toBeVisible();

    await chooseHistoryDate(page, '2025-03-10');
    await expect(range).toContainText('2025');
    await activitiesLoaded(page);
    await expect(hike).toHaveCount(0);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(hike).toBeVisible();

    await navigate(page, 'Calendar');
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', calendarWeek!);
  } finally {
    await upload({ eliminati: [watch.uuid] });
  }
});

test('Activities blocks editing the old activity while its read reloads after a saved sport change, then shows Try again when the read fails', async ({
  page,
  baseURL,
}) => {
  const date = daysAgo(3);
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'hiking',
    inizio: `${date}T10:00:00Z`,
    fine: `${date}T12:00:00Z`,
    durata_s: 7200,
  });
  let failActivitiesRead = false;
  let releaseActivitiesRead = () => {};
  const activitiesReadHeld = new Promise<void>((resolve) => (releaseActivitiesRead = resolve));
  await page.route(/\/api\/workspace\?/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const days = (Date.parse(query.get('to')!) - Date.parse(query.get('from')!)) / 86400000;
    if (failActivitiesRead && days === 29) {
      await activitiesReadHeld;
      await route.abort();
    } else await route.continue();
  });
  await signIn(page, 'light');
  const upload = await appleUpload(page, baseURL!);
  try {
    await upload({ allenamenti: [watch] });
    await page.goto('/activities');
    await page.getByRole('button', { name: 'View Hiking', exact: true }).click();
    const more = page
      .getByRole('dialog', { name: 'Hiking', exact: true })
      .getByRole('button', { name: 'More actions' });
    await more.click();
    const actions = page.getByRole('dialog', { name: 'More actions' });
    await actions.getByRole('button', { name: 'Correct sport' }).click();
    const editor = page.getByRole('dialog', { name: 'Edit sport' });
    await editor
      .getByRole('combobox', { name: 'Sport group', exact: true })
      .selectOption('winter_sports');
    await editor
      .getByRole('combobox', { name: 'Sport subgroup', exact: true })
      .selectOption('backcountry_skiing');
    failActivitiesRead = true;
    await editor.getByRole('button', { name: 'Save sport' }).click();
    await expect(editor).toBeHidden();
    await expect(actions).toBeHidden();
    // The old record is still visible while the refreshed date range is pending.
    await more.click();
    await expect(actions.getByRole('button', { name: 'Correct sport' })).toBeDisabled();
    await expect(actions.getByRole('button', { name: 'Link a workout' })).toBeDisabled();
    releaseActivitiesRead();
    await expect(
      page.getByText('Unable to load activities for these dates. Try again.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^View / })).toHaveCount(0);
    failActivitiesRead = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Ski touring', exact: true })).toBeVisible();
  } finally {
    releaseActivitiesRead();
    await upload({ eliminati: [watch.uuid] });
  }
});
