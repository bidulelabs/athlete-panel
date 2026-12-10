import { expect, test } from '@playwright/test';
import { signIn } from './race-helpers';

const dayBefore = (days: number) =>
  new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

test('Add workout starts on the sport of most recent workouts, cycling without any', async ({
  page,
}) => {
  await signIn(page, 'light');
  let recentWorkouts: 'swimming' | 'none' = 'swimming';
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.workouts =
      recentWorkouts === 'none'
        ? []
        : body.state.workouts.map((workout: Record<string, unknown>, index: number) => ({
            ...workout,
            kind: 'workout',
            sport: 'swimming',
            sportSubgroup: null,
            steps: [],
            exercises: [],
            completion: null,
            schedule: { kind: 'independent', date: dayBefore(2 + index) },
          }));
    await route.fulfill({ response, json: body });
  });
  await page.goto('/calendar');
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Sport group')).toHaveValue('swimming');
  await page.keyboard.press('Escape');

  recentWorkouts = 'none';
  await page.goto('/calendar');
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Sport group')).toHaveValue('cycling');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
