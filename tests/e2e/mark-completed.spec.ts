import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const randomDay = (year: number) =>
  `${year}-${String(randomInt(1, 13)).padStart(2, '0')}-${String(randomInt(1, 29)).padStart(2, '0')}`;
const day = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);
const markButton = (page: Page, date: string) =>
  day(page, date).getByRole('button', { name: 'Mark completed', exact: true });

async function createWorkout(
  page: Page,
  baseURL: string,
  title: string,
  date: string,
  values: Record<string, unknown>,
) {
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: { id: randomUUID(), title, schedule: { kind: 'independent', date }, ...values },
  });
}

test('a past run is marked completed from its calendar card and the change can be undone', async ({
  page,
  baseURL,
}) => {
  const title = `Steady run ${randomUUID().slice(0, 8)}`;
  const pastDay = randomDay(randomInt(1990, 2015));
  await signIn(page, 'light');
  await createWorkout(page, baseURL!, title, pastDay, {
    sport: 'running',
    durationSeconds: 2700,
    distanceMeters: 8000,
  });
  await goToCalendarDate(page, pastDay);
  const card = day(page, pastDay).getByRole('button', { name: `Open ${title}`, exact: true });
  await expect(card).toContainText('Planned 45m');
  await markButton(page, pastDay).click();
  await expect(markButton(page, pastDay)).toHaveCount(0);
  await expect(card.locator('.workout-status')).toHaveText('Completed');
  await expect(card).toContainText('Recorded');
  await expect(card).toContainText('45m');
  await expect(card).toContainText('Logged manually');

  await page.goto('/plans');
  await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
  await page
    .locator('.training-history-entry')
    .filter({ hasText: title })
    .first()
    .getByRole('button', { name: 'Undo', exact: true })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: /Undo/ }).click();
  await expect(
    page.locator('.training-history-entry').filter({ hasText: 'Undone' }).first(),
  ).toBeVisible();

  await page.goto('/calendar');
  await goToCalendarDate(page, pastDay);
  await expect(card.locator('.workout-status')).toHaveCount(0);
  await expect(markButton(page, pastDay)).toBeVisible();
});

test('a past strength session is marked completed from the workout inspector', async ({
  page,
  baseURL,
}) => {
  const title = `Gym day ${randomUUID().slice(0, 8)}`;
  const pastDay = randomDay(randomInt(1990, 2015));
  await signIn(page, 'dark');
  await createWorkout(page, baseURL!, title, pastDay, {
    sport: 'fitness_equipment',
    sportSubgroup: 'strength_training',
    durationSeconds: 3600,
  });
  await goToCalendarDate(page, pastDay);
  await day(page, pastDay)
    .getByRole('button', { name: `Open ${title}`, exact: true })
    .click();
  const inspector = page
    .getByRole('complementary', { name: 'Workout details' })
    .or(page.getByRole('dialog', { name: 'Workout details' }));
  await inspector.getByRole('button', { name: 'Mark completed', exact: true }).click();
  await expect(inspector.getByRole('status')).toHaveText('Saved · Completed · 1h · Manual');
  await expect(inspector.getByText('Logged manually', { exact: true })).toBeVisible();
  await expect(
    inspector.getByRole('button', { name: 'Edit completion', exact: true }),
  ).toBeVisible();
  await expect(markButton(page, pastDay)).toHaveCount(0);
});

test('a rest day and a future workout have no Mark completed button', async ({ page, baseURL }) => {
  const rest = `Easy day ${randomUUID().slice(0, 8)}`;
  const future = `Future run ${randomUUID().slice(0, 8)}`;
  const pastDay = randomDay(randomInt(1990, 2015));
  const futureDay = randomDay(randomInt(2090, 2099));
  await signIn(page, 'light');
  await createWorkout(page, baseURL!, rest, pastDay, { kind: 'rest', sport: null });
  await createWorkout(page, baseURL!, future, futureDay, {
    sport: 'running',
    durationSeconds: 1800,
  });
  await goToCalendarDate(page, pastDay);
  await expect(page.getByRole('button', { name: `Open ${rest}`, exact: true })).toBeVisible();
  await expect(markButton(page, pastDay)).toHaveCount(0);
  await goToCalendarDate(page, futureDay);
  await expect(page.getByRole('button', { name: `Open ${future}`, exact: true })).toBeVisible();
  await expect(markButton(page, futureDay)).toHaveCount(0);
});

test('a refused save shows its error under the card, keeps the workout planned and can be retried', async ({
  page,
  baseURL,
}) => {
  const title = `Refused run ${randomUUID().slice(0, 8)}`;
  const pastDay = randomDay(randomInt(1990, 2015));
  await signIn(page, 'light');
  await createWorkout(page, baseURL!, title, pastDay, { sport: 'running', durationSeconds: 1800 });
  await goToCalendarDate(page, pastDay);
  const card = day(page, pastDay).getByRole('button', { name: `Open ${title}`, exact: true });
  await page.route('**/api/plugins/training/mutate', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: '{"error":{"code":"INVALID_COMPLETION","message":"Synthetic refusal"}}',
    }),
  );
  await markButton(page, pastDay).click();
  await expect(day(page, pastDay).locator('.error-message')).toContainText('Synthetic refusal');
  await expect(card.locator('.workout-status')).toHaveCount(0);
  await expect(markButton(page, pastDay)).toBeEnabled();
  await page.unroute('**/api/plugins/training/mutate');
  await markButton(page, pastDay).click();
  await expect(card.locator('.workout-status')).toHaveText('Completed');
  await expect(day(page, pastDay).locator('.error-message')).toHaveCount(0);
});
