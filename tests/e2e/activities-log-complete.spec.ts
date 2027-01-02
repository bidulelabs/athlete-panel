import { test, expect, type Page } from '@playwright/test';
import {
  activitySchema,
  emptyWorkspace,
  profileSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import { calendarId } from '../fixtures/calendar';
import { switchTheme } from './theme';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

const missingWorkoutId = calendarId(8001);
const manualWorkoutId = calendarId(8002);

async function openActivities(page: Page) {
  const state = emptyWorkspace();
  state.profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    displayName: 'Alex (synthetic)',
    timezone: 'Europe/Paris',
    weekStartsOnPreference: 'monday',
    units: 'metric',
  });
  state.workouts = [
    workoutSchema.parse({
      id: missingWorkoutId,
      revision: 1,
      title: 'Planned long run',
      sport: 'running',
      schedule: { kind: 'independent', date: '2030-01-04' },
      durationSeconds: 5400,
    }),
    workoutSchema.parse({
      id: manualWorkoutId,
      revision: 1,
      title: 'Gym strength session',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      schedule: { kind: 'independent', date: '2030-01-08' },
      durationSeconds: 3600,
      completion: {
        source: 'manual',
        activityId: null,
        status: 'completed',
        performedDate: '2030-01-08',
        durationSeconds: 3300,
        distanceMeters: null,
      },
    }),
    workoutSchema.parse({
      id: calendarId(8003),
      revision: 1,
      title: 'Planned tempo ride',
      sport: 'cycling',
      schedule: { kind: 'independent', date: '2030-01-07' },
      durationSeconds: 3600,
      completion: {
        source: 'garmin',
        activityId: calendarId(8101),
        status: 'completed',
        performedDate: '2030-01-07',
        durationSeconds: 3600,
        distanceMeters: 30000,
      },
    }),
  ];
  state.activities = [
    ['Linked tempo ride', 8101, 'cycling', 'road_biking', '2030-01-07'],
    ['Unlinked watch run', 8102, 'running', 'street_running', '2030-01-09'],
  ].map(([title, id, sport, sportSubgroup, localDate]) =>
    activitySchema.parse({
      id: calendarId(id as number),
      revision: 1,
      provider: 'garmin',
      externalId: `synthetic-log-complete-${id}`,
      title,
      sport,
      sportSubgroup,
      sportResolution: 'resolved',
      startedAt: `${localDate}T09:00:00Z`,
      localDate,
      dateSource: 'provider',
      durationSeconds: 3600,
      distanceMeters: 10000,
      elevationMeters: null,
      averageHeartRateBpm: null,
    }),
  );
  await page.clock.setFixedTime(new Date('2030-01-10T12:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state } });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await page.goto('/activities');
  await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible();
}

for (const theme of ['dark', 'light'] as const) {
  test(`Activities says what is missing and lists manual sessions in ${theme}`, async ({
    page,
  }, info) => {
    await openActivities(page);
    if (theme === 'light') await switchTheme(page, info.project.name, 'light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const status = page.getByRole('region', { name: 'Log completeness', exact: true });
    await expect(status.locator('p').first()).toHaveText(
      '1 planned session has nothing recorded · 1 imported session is not linked.',
    );

    const manualRow = page.getByRole('row').filter({ hasText: 'Gym strength session' });
    await expect(manualRow).toContainText('Manual');
    await expect(manualRow).toContainText('Logged manually');
    await expect(manualRow.getByText('55m', { exact: true })).toBeVisible();
    await expect(manualRow.getByText('Not recorded', { exact: true })).toBeVisible();
    await manualRow.getByRole('button', { name: 'View Gym strength session', exact: true }).click();
    const detail = page.locator('.imported-activity-dialog');
    await expect(detail.getByRole('link', { name: 'View workout' })).toHaveAttribute(
      'href',
      `/calendar?date=2030-01-08&workout=${manualWorkoutId}`,
    );
    await detail.getByRole('button', { name: 'Close dialog' }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Linked tempo ride' })).toContainText(
      'Linked',
    );

    const missing = status.getByRole('button', {
      name: '1 planned session has nothing recorded',
      exact: true,
    });
    await expect(status.getByRole('link', { name: 'Planned long run' })).toBeHidden();
    await missing.click();
    await expect(status.getByRole('link', { name: 'Planned long run' })).toHaveAttribute(
      'href',
      `/calendar?date=2030-01-04&workout=${missingWorkoutId}`,
    );

    await status
      .getByRole('button', { name: '1 imported session is not linked', exact: true })
      .click();
    await expect(page).toHaveURL(/\/activities\?link=unlinked$/);
    await expect(page.getByRole('button', { name: /^View / })).toHaveCount(1);
    await expect(page.getByRole('row').filter({ hasText: 'Unlinked watch run' })).toBeVisible();
    await expect(manualRow).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear filters', exact: true }).first().click();
    await expect(page).toHaveURL(/\/activities$/);
    await expect(manualRow).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
