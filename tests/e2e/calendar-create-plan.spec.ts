import { openPlanActions } from './plan-picker';
import { emptyWorkspace, profileSchema, workoutSchema } from '@athlete-panel/contracts';
import { expect, test, type Page } from '@playwright/test';
import { goToCalendarDate } from './calendar-picker';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

function workspaceWithWorkouts(workouts: ReturnType<typeof workoutSchema.parse>[]) {
  const state = emptyWorkspace();
  state.profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    displayName: 'Alex Morgan',
    timezone: 'Europe/Paris',
    weekStartsOnPreference: 'monday',
  });
  state.workouts = workouts;
  return state;
}

async function openCalendarWithState(page: Page, state: ReturnType<typeof workspaceWithWorkouts>) {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    await route.fulfill({
      response,
      json: { ...envelope, state, hasWorkouts: state.workouts.length > 0 },
    });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await goToCalendarDate(page, '2030-01-08');
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const theme of ['light', 'dark']) {
  test(
    `an empty calendar offers to create a plan (${theme})`,
    { tag: '@smoke' },
    async ({ page }) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await openCalendarWithState(page, workspaceWithWorkouts([]));
      const create = page.getByRole('link', { name: 'Create a plan', exact: true });
      await expect(create).toHaveAttribute('href', '/plans?create=1');
      await create.click();
      const dialog = page.getByRole('dialog', { name: 'Create a training plan' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('Start date')).toHaveValue('');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(new URL(page.url()).search).toBe('');
    },
  );
}

test('a week with nothing planned offers a plan that starts that week', async ({ page }) => {
  await openCalendarWithState(
    page,
    workspaceWithWorkouts([
      workoutSchema.parse({
        id: '20000000-0000-4000-8000-000000000001',
        revision: 1,
        schedule: { kind: 'independent', date: '2030-01-15' },
        title: 'Hill repeats',
        sport: 'running',
        durationSeconds: 3600,
      }),
    ]),
  );
  const emptyWeek = page.locator('[data-week-start="2030-01-07"]');
  await emptyWeek.locator('.week-summary-toggle').click();
  const create = emptyWeek.getByRole('link', { name: 'Create a plan', exact: true });
  await expect(create).toHaveAttribute('href', '/plans?create=1&startDate=2030-01-07');

  const plannedWeek = page.locator('[data-week-start="2030-01-14"]');
  await plannedWeek.locator('.week-summary-toggle').click();
  await expect(plannedWeek.locator('.week-summary-body')).toBeVisible();
  await expect(plannedWeek.getByRole('link', { name: 'Create a plan', exact: true })).toHaveCount(
    0,
  );

  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Create a training plan' });
  await expect(dialog.getByLabel('Start date')).toHaveValue('2030-01-07');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Create plan', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'Create a training plan' }).getByLabel('Start date'),
  ).toHaveValue('');
});
