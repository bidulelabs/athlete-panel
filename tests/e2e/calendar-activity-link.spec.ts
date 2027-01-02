import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { WorkspaceState } from '@athlete-panel/contracts';
import { appleBatch, appleUuid, appleWorkout } from '../fixtures/apple-health';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const recordedOn = '2024-07-10';
const plannedOn = '2024-07-09';
const mutationRoute = '**/api/plugins/training/mutate';

async function uploadRecording(page: Page, baseURL: string, uuid: string, date: string) {
  const tokenResponse = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL },
    data: {},
  });
  expect(tokenResponse.ok()).toBe(true);
  const { token } = await tokenResponse.json();
  const upload = await page.request.post('/api/apple-health/workouts', {
    headers: { Authorization: `Bearer ${token}` },
    data: appleBatch({
      allenamenti: [
        appleWorkout(1, { uuid, inizio: `${date}T07:00:00Z`, fine: `${date}T07:45:00Z` }),
      ],
    }),
  });
  expect(upload.status(), await upload.text()).toBe(204);
  const read = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
  const { state } = (await read.json()) as { state: WorkspaceState };
  return state.activities.find((item) => item.externalId === `apple-health:${uuid}`)!;
}

async function deleteWorkouts(
  page: Page,
  baseURL: string,
  from: string,
  to: string,
  ids: string[],
) {
  // Each command can renumber a workout sharing the day, so read the revision again before the next.
  const current = async (id: string) => {
    const read = await page.request.get(`/api/workspace?from=${from}&to=${to}`);
    const { state } = (await read.json()) as { state: WorkspaceState };
    return state.workouts.find((item) => item.id === id);
  };
  for (const id of ids) {
    const workout = await current(id);
    if (!workout) continue;
    if (workout.completion)
      await ownerCommand(page, baseURL, {
        action: workout.completion.activityId ? 'workout.unlink' : 'workout.clearCompletion',
        id,
        expectedRevision: workout.revision,
      });
    await ownerCommand(page, baseURL, {
      action: 'workout.delete',
      id,
      expectedRevision: (await current(id))!.revision,
    });
  }
}

async function countMutations(page: Page) {
  let count = 0;
  await page.route(mutationRoute, (route) => {
    count++;
    return route.continue();
  });
  return () => count;
}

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
    ride = randomUUID();
  await signIn(page, 'light');
  const activity = await uploadRecording(page, baseURL!, appleUuid(7101), recordedOn);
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
        sportSubgroup: values.id === run ? 'street_running' : null,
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

    const mutations = await countMutations(page);
    await dragOnto(page, activityCard, rideCard);
    await expect(
      recordedDay.getByText('Link an activity with the same sport group.', { exact: true }),
    ).toBeVisible();
    await expect(rideCard).not.toHaveAttribute('data-link-target');
    await page.mouse.up();
    expect(mutations()).toBe(0);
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
    expect(mutations()).toBe(1);
    await expect(activityCard).toHaveCount(0);
    // The pair keeps one card, on the planned day, naming the day it was performed.
    const runOn = (date: string) =>
      page.locator(`[data-date="${date}"] [data-scheduled-workout="${run}"]`);
    await expect(runOn(recordedOn)).toHaveCount(0);
    await expect(runOn(plannedOn)).toBeVisible();
    await expect(runCard).toContainText('Performed 10 Jul');

    await runCard.click();
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    await inspector.getByRole('button', { name: 'More actions' }).click();
    await page
      .getByRole('dialog', { name: 'More actions' })
      .getByRole('button', { name: 'Unlink activity' })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Unlink activity', exact: true })
      .click();
    await expect(activityCard).toBeVisible();
    await expect(runCard).not.toContainText('Performed');
    await page.keyboard.press('Escape');
    await expect(inspector).toHaveCount(0);

    // The opposite gesture moves the workout onto the recorded day, again leaving one card.
    await dragOnto(page, runCard, activityCard);
    await expect(activityCard).toHaveAttribute('data-link-target', 'true');
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: 'is now linked to' })).toHaveText(
      `${activity.title} is now linked to Tempo run moved a day. Tempo run moved a day is now on 10 Jul.`,
    );
    await expect(activityCard).toHaveCount(0);
    await expect(runOn(recordedOn)).toBeVisible();
    await expect(runCard).not.toContainText('Performed');
    await expect(runOn(plannedOn)).toHaveCount(0);
    expect(mutations()).toBe(3);
  } finally {
    await deleteWorkouts(page, baseURL!, plannedOn, recordedOn, [run, ride]);
  }
});

test('asks before a drop replaces a manual log, and outlines only the card under the pointer', async ({
  page,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  const recordedOn = '2024-07-17';
  const manualDay = '2024-07-16';
  const planStart = '2024-07-18';
  const logged = randomUUID(),
    plan = randomUUID(),
    planRun = randomUUID();
  await signIn(page, 'light');
  const activity = await uploadRecording(page, baseURL!, appleUuid(7102), recordedOn);
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: {
      id: logged,
      title: 'Easy run logged by hand',
      sport: 'running',
      durationSeconds: 1800,
      schedule: { kind: 'independent', date: manualDay },
    },
  });
  await ownerCommand(page, baseURL!, {
    action: 'workout.complete',
    id: logged,
    expectedRevision: 1,
    values: {
      status: 'completed',
      performedDate: manualDay,
      durationSeconds: 1800,
      distanceMeters: 5000,
    },
  });
  await ownerCommand(page, baseURL!, {
    action: 'plan.create',
    values: { id: plan, title: 'Link drag plan', startDate: planStart },
  });
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: {
      id: planRun,
      title: 'First plan run',
      sport: 'running',
      durationSeconds: 2700,
      schedule: { kind: 'plan', planId: plan, day: 1 },
    },
  });
  try {
    await goToCalendarDate(page, recordedOn);
    const recordedDay = page.locator(`[data-date="${recordedOn}"]`);
    const activityCard = recordedDay.locator(`[data-unlinked-activity="${activity.id}"]`);
    const loggedCard = page.locator(`[data-scheduled-workout="${logged}"]`);
    const planRunCard = page.locator(`[data-scheduled-workout="${planRun}"]`);
    await expect(activityCard).toBeVisible();
    const mutations = await countMutations(page);

    await dragOnto(page, activityCard, loggedCard);
    await expect(loggedCard).toHaveAttribute('data-link-target', 'true');
    await expect(activityCard).not.toHaveAttribute('data-link-target');
    await page.mouse.up();
    const dialog = page.getByRole('dialog', { name: 'Review link' });
    await expect(dialog.getByRole('heading', { name: 'Easy run logged by hand' })).toBeVisible();
    await expect(dialog.getByText('measurements replace the manually logged')).toBeVisible();
    await expect(dialog).toContainText('The performed date will be 17 Jul 2024');
    await expect(dialog).toContainText('The scheduled date and recording stay unchanged');
    await dialog.getByRole('button', { name: 'Keep unlinked', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(mutations()).toBe(0);
    await expect(activityCard).toBeVisible();

    // The drop would move this plan workout before its start date, so it is refused with that reason.
    await dragOnto(page, planRunCard, activityCard);
    await expect(activityCard).not.toHaveAttribute('data-link-target');
    await expect(planRunCard).not.toHaveAttribute('data-link-target');
    await expect(recordedDay).toHaveAttribute('data-drop-unavailable', 'true');
    await expect(
      recordedDay.getByText(`This plan starts on ${planStart}.`, { exact: true }),
    ).toBeVisible();
    const addButton = recordedDay.locator('.calendar-day-add');
    const add = (await addButton.boundingBox())!;
    await page.mouse.move(add.x + 10, add.y + add.height / 2, { steps: 4 });
    await page.mouse.move(add.x + 11, add.y + add.height / 2);
    await expect(recordedDay).toHaveAttribute('data-drop-unavailable', 'true');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(mutations()).toBe(0);

    await dragOnto(page, activityCard, loggedCard);
    await page.mouse.up();
    await dialog.getByRole('button', { name: 'Replace & link', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(activityCard).toHaveCount(0);
    expect(mutations()).toBe(1);
    const read = await page.request.get(`/api/workspace?from=${manualDay}&to=${recordedOn}`);
    const { state } = (await read.json()) as { state: WorkspaceState };
    expect(state.workouts.find((item) => item.id === logged)).toMatchObject({
      schedule: { date: manualDay },
      completion: { performedDate: recordedOn, activityId: activity.id },
    });
  } finally {
    await deleteWorkouts(page, baseURL!, manualDay, recordedOn, [logged]);
    await ownerCommand(page, baseURL!, { action: 'plan.delete', id: plan, expectedRevision: 1 });
  }
});

test('completion review blocks an edit after another session links a recording', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = randomUUID();
  const activity = await uploadRecording(page, baseURL!, appleUuid(7103), recordedOn);
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: {
      id,
      title: 'Review recorded run',
      sport: 'running',
      schedule: { kind: 'independent', date: plannedOn },
    },
  });
  try {
    await goToCalendarDate(page, plannedOn);
    await page.getByRole('button', { name: 'Open Review recorded run', exact: true }).click();
    await page.getByRole('button', { name: 'Log workout', exact: true }).click();
    await page.getByLabel('Completion notes').fill('Manual notes');
    await ownerCommand(page, baseURL!, {
      action: 'workout.link',
      id,
      expectedRevision: 1,
      activityId: activity.id,
    });
    await page.getByRole('button', { name: 'Save completion' }).click();
    await page.getByRole('button', { name: 'Reload saved data' }).click();
    const review = page.getByRole('region', { name: 'Compare changes' });
    await expect(review).toContainText('The recording or strength results changed');
    await expect(review.getByRole('button', { name: 'Save reviewed changes' })).toBeDisabled();
    await review.getByRole('button', { name: 'Use saved version' }).click();
    await expect(page.getByRole('button', { name: /Apple Health Linked manually/ })).toBeVisible();
  } finally {
    await deleteWorkouts(page, baseURL!, plannedOn, recordedOn, [id]);
  }
});
