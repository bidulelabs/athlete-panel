import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { WorkspaceState } from '@athlete-panel/contracts';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const recordedOn = '2024-07-10';
const plannedOn = '2024-07-09';
const mutationRoute = '**/api/plugins/training/mutate';

async function dragOnto(page: Page, source: Locator, target: Locator) {
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + 15, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 29, from.y + 12, { steps: 4 });
  await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 6 });
  await page.mouse.move(to.x + 21, to.y + to.height / 2);
}

test('links an activity and a planned workout by dropping one on the other, then unlinks', async ({
  page,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  const run = randomUUID(),
    ride = randomUUID(),
    recording = randomUUID();
  await signIn(page, 'light');
  const tokenResponse = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL! },
    data: {},
  });
  expect(tokenResponse.ok()).toBe(true);
  const { token } = await tokenResponse.json();
  const upload = await page.request.post('/api/apple-health/workouts', {
    headers: { Authorization: `Bearer ${token}` },
    data: appleBatch({
      allenamenti: [
        appleWorkout(1, {
          uuid: recording,
          inizio: `${recordedOn}T07:00:00Z`,
          fine: `${recordedOn}T07:45:00Z`,
        }),
      ],
    }),
  });
  expect(upload.status(), await upload.text()).toBe(204);
  const read = await page.request.get(`/api/workspace?from=${recordedOn}&to=${recordedOn}`);
  const { state } = (await read.json()) as { state: WorkspaceState };
  const activity = state.activities.find(
    (item) => item.externalId === `apple-health:${recording}`,
  )!;
  for (const values of [
    { id: run, title: 'Tempo run moved a day', sport: 'running', date: plannedOn },
    { id: ride, title: 'Recovery ride', sport: 'cycling', date: recordedOn },
  ])
    await ownerCommand(page, baseURL!, {
      action: 'workout.create',
      values: {
        id: values.id,
        title: values.title,
        sport: values.sport,
        durationSeconds: 2700,
        schedule: { kind: 'independent', date: values.date },
      },
    });
  try {
    await goToCalendarDate(page, recordedOn);
    const recordedDay = page.locator(`[data-date="${recordedOn}"]`);
    const activityCard = recordedDay.locator(`[data-unlinked-activity="${activity.id}"]`);
    const runCard = page.locator(`[data-scheduled-workout="${run}"]`);
    const rideCard = page.locator(`[data-scheduled-workout="${ride}"]`);
    await expect(activityCard).toBeVisible();
    await expect(activityCard).toHaveAttribute('draggable', 'true');

    let mutationCount = 0;
    await page.route(mutationRoute, (route) => {
      mutationCount++;
      return route.continue();
    });
    await dragOnto(page, activityCard, rideCard);
    await expect(
      recordedDay.getByText(
        'Link an activity with the same sport group and the prescribed subgroup.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(rideCard).not.toHaveAttribute('data-link-target');
    await page.mouse.up();
    expect(mutationCount).toBe(0);
    await expect(activityCard).toBeVisible();

    const serverRefusal = 'This activity is already linked to another workout.';
    await page.route(
      mutationRoute,
      (route) =>
        route.fulfill({
          status: 409,
          json: { error: { code: 'ALREADY_LINKED', message: serverRefusal } },
        }),
      { times: 1 },
    );
    await dragOnto(page, activityCard, runCard);
    await page.mouse.up();
    const refusalAlert = page.getByRole('alert').filter({ hasText: serverRefusal });
    await expect(refusalAlert).toBeVisible();
    await expect(activityCard).toHaveAttribute('draggable', 'false');
    await page.getByRole('button', { name: 'Reload saved data', exact: true }).click();
    await expect(refusalAlert).toHaveCount(0);
    await expect(activityCard).toHaveAttribute('draggable', 'true');

    await dragOnto(page, activityCard, runCard);
    await expect(runCard).toHaveAttribute('data-link-target', 'true');
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: 'is now linked to' })).toHaveText(
      `${activity.title} is now linked to Tempo run moved a day.`,
    );
    expect(mutationCount).toBe(1);
    await expect(activityCard).toHaveCount(0);
    const actualCard = recordedDay.getByRole('button', {
      name: 'Open actual Tempo run moved a day',
      exact: true,
    });
    await expect(actualCard).toBeVisible();

    await actualCard.click();
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    await inspector.getByRole('button', { name: 'Unlink activity' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Unlink activity', exact: true })
      .click();
    await expect(activityCard).toBeVisible();
    await expect(actualCard).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(inspector).toHaveCount(0);

    await dragOnto(page, runCard, activityCard);
    await expect(activityCard).toHaveAttribute('data-link-target', 'true');
    await page.mouse.up();
    await expect(actualCard).toBeVisible();
    await expect(activityCard).toHaveCount(0);
    await expect(runCard).toBeVisible();
    expect(mutationCount).toBe(3);
  } finally {
    const after = await page.request.get(`/api/workspace?from=${plannedOn}&to=${recordedOn}`);
    const { state: saved } = (await after.json()) as { state: WorkspaceState };
    for (const workout of saved.workouts.filter((item) => item.id === run || item.id === ride)) {
      const linked = Boolean(workout.completion?.activityId);
      if (linked)
        await ownerCommand(page, baseURL!, {
          action: 'workout.unlink',
          id: workout.id,
          expectedRevision: workout.revision,
        });
      await ownerCommand(page, baseURL!, {
        action: 'workout.delete',
        id: workout.id,
        expectedRevision: workout.revision + Number(linked),
      });
    }
  }
});
