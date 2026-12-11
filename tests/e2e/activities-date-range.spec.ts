import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { chooseHistoryDate } from './history-picker';
import { signIn } from './race-helpers';

async function navigate(page: Page, name: string, heading = name) {
  const opener = page.getByRole('button', { name: 'Open navigation' });
  if (await opener.isVisible()) await opener.click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

test('Activities opens on the last 30 days and keeps its range apart from Calendar', async ({
  page,
  baseURL,
}, info) => {
  const date = daysAgo(12);
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'hiking',
    inizio: `${date}T10:00:00Z`,
    fine: `${date}T12:00:00Z`,
    durata_s: 7200,
  });
  await signIn(page, 'light');
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL! },
    data: {},
  });
  const { token } = await pair.json();
  const upload = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
  try {
    await upload({ allenamenti: [watch] });
    await page.goto('/calendar');
    await goToCalendarDate(page, '2025-03-10');
    const calendarWeek = await firstCalendarWeek(page).getAttribute('data-week-start');

    await navigate(page, 'Activities');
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
    await expect(hike).toHaveCount(0);
    await page.getByRole('radio', { name: '90 days', exact: true }).click();
    await expect(hike).toBeVisible();

    await chooseHistoryDate(page, '2025-03-10');
    await expect(range).toContainText('2025');
    await expect(hike).toHaveCount(0);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(hike).toBeVisible();

    await navigate(page, 'Calendar', 'Training calendar');
    if (info.project.name !== 'mobile')
      await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', calendarWeek!);
  } finally {
    await upload({ eliminati: [watch.uuid] });
  }
});
