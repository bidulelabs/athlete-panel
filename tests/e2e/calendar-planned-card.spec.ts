import { expect, test } from '@playwright/test';
import { workoutSchema } from '@athlete-panel/contracts';
import { goToCalendarDate } from './calendar-picker';
import { calendarFixture, calendarId as id } from '../fixtures/calendar';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

test('a planned card shows no status badge while completed and rest cards keep theirs', async ({
  page,
}) => {
  const state = calendarFixture();
  state.health = [];
  state.notes = [];
  state.injuries = [];
  state.events = [];
  const workout = (n: number, title: string, date: string, extra = {}) =>
    workoutSchema.parse({
      id: id(n),
      revision: 1,
      title,
      sport: 'running',
      schedule: { kind: 'independent', date },
      durationSeconds: 2700,
      distanceMeters: 8000,
      ...extra,
    });
  state.workouts.push(
    workout(101, 'Upcoming run', '2030-01-07'),
    workout(102, 'Finished run', '2030-01-08', {
      completion: {
        status: 'completed',
        source: 'manual',
        activityId: null,
        performedDate: '2030-01-08',
        durationSeconds: 2400,
        distanceMeters: 7500,
      },
    }),
    workout(103, 'Rest day', '2030-01-09', {
      kind: 'rest',
      sport: null,
      durationSeconds: null,
      distanceMeters: null,
    }),
  );
  await page.clock.setFixedTime(new Date('2030-01-13T12:00:00Z'));
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state } });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await goToCalendarDate(page, '2030-01-06');
  const planned = page.getByRole('button', { name: 'Open Upcoming run', exact: true });
  await expect(planned).toContainText('Planned 45m');
  await expect(planned.locator('.workout-status')).toHaveCount(0);
  await expect(planned).toHaveAccessibleDescription(/Planned 45m/);
  await expect(
    page.getByRole('button', { name: 'Open Finished run', exact: true }).locator('.workout-status'),
  ).toHaveText('Completed');
  await expect(
    page.getByRole('button', { name: 'Open Rest day', exact: true }).locator('.workout-status'),
  ).toHaveText('Rest');
});
