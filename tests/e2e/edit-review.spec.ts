import { editWorkout, expandExercise } from './record-details';
import { openPlanDetails } from './plan-picker';
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import type { Workout } from '@athlete-panel/contracts';
import { addDays, localDate } from '../../packages/ui/src/calendar-dates';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const compare = (page: Page) => page.getByRole('region', { name: 'Compare changes' });
const today = () => localDate(new Date(), 'Europe/Paris');

async function stored(page: Page, id: string) {
  const response = await page.request.get(
    '/api/workspace?from=' + today() + '&to=' + today() + '&workouts=all',
  );
  expect(response.ok()).toBe(true);
  return ((await response.json()).state.workouts as Workout[]).find((row) => row.id === id);
}

const test = base.extend<{ workout: { id: string; title: string } }>({
  workout: async ({ page, baseURL }, use) => {
    const id = randomUUID();
    await use({ id, title: 'Review ' + id.slice(0, 8) });
    const row = await stored(page, id);
    if (!row) return;
    if (row.completion)
      await ownerCommand(page, baseURL!, {
        action: 'workout.clearCompletion',
        id,
        expectedRevision: row.revision,
      });
    await ownerCommand(page, baseURL!, {
      action: 'workout.delete',
      id,
      expectedRevision: row.revision + (row.completion ? 1 : 0),
    });
  },
});

async function openCompletion(page: Page, baseURL: string, workout: { id: string; title: string }) {
  await signIn(page, 'dark');
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: {
      ...workout,
      sport: 'fitness_equipment',
      exercises: [{ name: 'Carry', id: 'slot-1' }],
      schedule: { kind: 'independent', date: today() },
    },
  });
  await ownerCommand(page, baseURL, {
    action: 'workout.complete',
    id: workout.id,
    expectedRevision: 1,
    values: { status: 'completed', performedDate: today(), notes: 'Original' },
  });
  await page.reload();
  await button(page, 'Open ' + workout.title).click();
  await button(page, 'Edit log').click();
  await button(page, 'Review log').click();
}

async function reviewCompletion(page: Page) {
  await button(page, 'Save completion').click();
  await button(page, 'Reload saved data').click();
  await expect(compare(page)).toBeVisible();
}

test('review reads a status button change made after the rejected save', async ({
  page,
  baseURL,
  workout,
}) => {
  await openCompletion(page, baseURL!, workout);
  await page.getByLabel('Completion notes').fill('My notes');
  await page.getByText('Reason', { exact: true }).click();
  await page.getByLabel('Completion reason').fill('Shortened session');
  await ownerCommand(page, baseURL!, {
    action: 'workout.update',
    id: workout.id,
    expectedRevision: 2,
    values: { notes: 'New prescription' },
  });
  await button(page, 'Save completion').click();
  await expect(button(page, 'Reload saved data')).toBeVisible();
  await page.getByLabel('Completion status').selectOption('partial');
  await button(page, 'Reload saved data').click();
  await expect(compare(page)).toContainText('Your draft · partial');
  await button(page, 'Save reviewed changes').click();
  await expect(compare(page)).toBeHidden();
  await expect(page.locator('.completion-receipt')).toHaveText(
    'Saved · Partial · Duration unknown · Manual',
  );
  expect((await stored(page, workout.id))?.completion).toMatchObject({
    notes: 'My notes',
    status: 'partial',
    reason: 'Shortened session',
  });
});

for (const committed of [false, true]) {
  test(
    'reviewed retry reuses all commands and key after ' +
      (committed ? 'a lost response' : 'a dropped request'),
    async ({ page, baseURL, workout }) => {
      await openCompletion(page, baseURL!, workout);
      await page.getByLabel('Completion notes').fill('My notes');
      await button(page, 'Back to sets').click();
      await expandExercise(page.getByRole('dialog', { name: 'Log completion' }), /Carry/);
      await page.getByLabel(/Weight used/).fill('18');
      await button(page, 'Review log').click();
      await ownerCommand(page, baseURL!, {
        action: 'workout.complete',
        id: workout.id,
        expectedRevision: 2,
        values: {
          status: 'partial',
          reason: 'Reduced',
          notes: 'Other notes',
          performedDate: '2022-10-10',
        },
      });
      await reviewCompletion(page);
      const notes = compare(page).getByLabel('Keep for Notes');
      await notes.selectOption('draft');
      const requests: string[] = [];
      await page.route('**/api/plugins/training/mutate', async (route) => {
        requests.push(route.request().postData()!);
        if (requests.length > 1) return route.continue();
        if (committed) expect((await route.fetch()).ok()).toBe(true);
        await route.fulfill({ status: 502, body: 'Gateway timeout' });
      });
      await button(page, 'Save reviewed changes').click();
      await expect(compare(page)).toContainText('may have been saved');
      await expect(notes).toHaveValue('draft');
      await expect(notes).toBeDisabled();
      await button(page, 'Reload saved data').click();
      await expect(compare(page).getByRole('status')).toContainText('Saved data reloaded');
      expect(requests).toHaveLength(1);
      await button(page, 'Retry reviewed save').click();
      await expect(compare(page)).toBeHidden();
      await expect(page.locator('.completion-receipt')).toHaveText(
        'Saved · Partial · Duration unknown · Manual',
      );
      expect(requests).toHaveLength(2);
      expect(requests[1]).toBe(requests[0]);
      expect(JSON.parse(requests[0]!).commands).toMatchObject([
        {
          action: 'workout.complete',
          expectedRevision: 3,
          values: { status: 'partial', performedDate: '2022-10-10' },
        },
        { action: 'workout.logStrengthLoads', expectedRevision: 3 },
      ]);
      await page.reload();
      await button(page, 'Open ' + workout.title).click();
      await button(page, 'Edit log').click();
      await expandExercise(page.getByRole('dialog', { name: 'Log completion' }), /Carry/);
      await expect(page.getByLabel(/Weight used/)).toHaveValue('18');
      await button(page, 'Review log').click();
      await expect(page.getByLabel('Completion notes')).toHaveValue('My notes');
      expect((await stored(page, workout.id))?.revision).toBe(4);
    },
  );
}

test('conflicting performed dates include the year and accept the saved date', async ({
  page,
  baseURL,
  workout,
}) => {
  await openCompletion(page, baseURL!, workout);
  await page.getByLabel('Performed date').fill('2023-10-10');
  await page.getByLabel('Completion notes').fill('Keep me');
  await ownerCommand(page, baseURL!, {
    action: 'workout.complete',
    id: workout.id,
    expectedRevision: 2,
    values: { status: 'completed', performedDate: '2022-10-10' },
  });
  await reviewCompletion(page);
  await expect(compare(page)).toContainText('Saved · 10 Oct 2022');
  await expect(compare(page)).toContainText('Your draft · 10 Oct 2023');
  await compare(page).getByLabel('Keep for Performed date').selectOption('saved');
  await button(page, 'Save reviewed changes').click();
  await expect(compare(page)).toBeHidden();
  expect((await stored(page, workout.id))?.completion).toMatchObject({
    performedDate: '2022-10-10',
    notes: 'Keep me',
  });
});

for (const keep of ['saved', 'draft'] as const) {
  test(
    'a stale skip reviews newly reported feedback and keeps the ' + keep + ' choice',
    async ({ page, baseURL, workout }) => {
      await openCompletion(page, baseURL!, workout);
      await page.getByLabel('Completion status').selectOption('skipped');
      const other = await page.context().newPage();
      try {
        await other.goto('/calendar?date=' + today() + '&workout=' + workout.id);
        await button(other, 'Edit log').click();
        await button(other, 'Review log').click();
        await other.getByText('Feeling, discomfort & limitations').click();
        await button(other, 'Hard').click();
        await button(other, 'Mild').click();
        await button(other, 'Save completion').click();
        await expect(button(other, 'Edit log')).toBeVisible();
      } finally {
        await other.close();
      }
      await reviewCompletion(page);
      const review = compare(page);
      const save = button(page, 'Save reviewed changes');
      await expect(review).toContainText('Saved · Feeling · hard / Discomfort · mild');
      await expect(review).toContainText('Your draft · Not set');
      await expect(save).toBeDisabled();
      await review.getByLabel('Keep for Feedback').selectOption('saved');
      await expect(save).toBeDisabled();
      if (keep === 'saved') await review.getByLabel('Keep for Status').selectOption('saved');
      else await review.getByLabel('Keep for Feedback').selectOption('draft');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(review).toBeHidden();
      const completion = (await stored(page, workout.id))?.completion;
      expect(completion?.status).toBe(keep === 'saved' ? 'completed' : 'skipped');
      if (keep === 'saved')
        expect(completion?.feedback).toMatchObject({ feeling: 'hard', discomfort: 'mild' });
      else expect(completion?.feedback).toBeUndefined();
    },
  );
}

test('a remote skip blocks a new effort until the owner reconciles the measurements', async ({
  page,
  baseURL,
  workout,
}) => {
  await openCompletion(page, baseURL!, workout);
  await button(page, 'Effort 7 of 10').click();
  await page.getByLabel('Completion notes').fill('Cancelled');
  await ownerCommand(page, baseURL!, {
    action: 'workout.complete',
    id: workout.id,
    expectedRevision: 2,
    values: { status: 'skipped', performedDate: today() },
  });
  await reviewCompletion(page);
  const save = button(page, 'Save reviewed changes');
  await expect(compare(page)).toContainText('cannot keep recorded measurements');
  await expect(save).toBeDisabled();
  const status = compare(page).getByLabel('Keep for Status');
  await status.selectOption('draft');
  await expect(save).toBeEnabled();
  await status.selectOption('saved');
  await expect(save).toBeDisabled();
  await compare(page).getByLabel('Keep for Perceived effort').selectOption('saved');
  await save.click();
  await expect(compare(page)).toBeHidden();
  expect((await stored(page, workout.id))?.completion).toMatchObject({
    status: 'skipped',
    rpe: null,
    notes: 'Cancelled',
  });
});

test('a remote strength load blocks applying a stale weight even with no other conflicts', async ({
  page,
  baseURL,
  workout,
}) => {
  await openCompletion(page, baseURL!, workout);
  await button(page, 'Back to sets').click();
  await expandExercise(page.getByRole('dialog', { name: 'Log completion' }), /Carry/);
  await page.getByLabel(/Weight used/).fill('19');
  await button(page, 'Review log').click();
  await ownerCommand(page, baseURL!, {
    action: 'workout.logStrengthLoads',
    id: workout.id,
    expectedRevision: 2,
    loads: [{ exerciseId: 'slot-1', exerciseName: 'Carry', load: { weightKg: 20 } }],
  });
  await reviewCompletion(page);
  await expect(compare(page)).toContainText('The recording or strength results changed');
  await expect(button(page, 'Save reviewed changes')).toBeDisabled();
  await button(page, 'Use saved version').click();
  await expect(compare(page)).toBeHidden();
  expect((await stored(page, workout.id))?.completion?.strengthLoads?.['slot-1']?.weightKg).toBe(
    20,
  );
});

test('a removed workout keeps the draft available for copying', async ({
  page,
  baseURL,
  workout,
}) => {
  await signIn(page, 'light');
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: { ...workout, sport: 'running', schedule: { kind: 'independent', date: today() } },
  });
  await page.reload();
  await button(page, 'Open ' + workout.title).click();
  await editWorkout(page);
  await page.getByLabel('Workout description').fill('Unpublished notes');
  await ownerCommand(page, baseURL!, {
    action: 'workout.update',
    id: workout.id,
    expectedRevision: 1,
    values: { notes: 'Changed' },
  });
  await button(page, 'Save workout').click();
  await expect(button(page, 'Reload saved data')).toBeVisible();
  await ownerCommand(page, baseURL!, {
    action: 'workout.delete',
    id: workout.id,
    expectedRevision: 2,
  });
  await button(page, 'Reload saved data').click();
  await expect(page.getByRole('alert')).toContainText('This workout was removed');
  await expect(page.getByLabel('Workout description')).toHaveValue('Unpublished notes');
  await expect(compare(page)).toHaveCount(0);
  expect(await stored(page, workout.id)).toBeUndefined();
});

for (const plan of [false, true]) {
  test(
    'direct save outside the ' + (plan ? 'plan' : 'calendar') + ' clears the inspector selection',
    async ({ page, baseURL, workout }) => {
      await signIn(page, 'light');
      const planId = randomUUID();
      const name = 'Training ' + planId.slice(0, 8);
      if (plan)
        await ownerCommand(page, baseURL!, {
          action: 'plan.create',
          values: { id: planId, title: name, startDate: today() },
        });
      const schedule = plan
        ? { kind: 'plan', planId, day: 1 }
        : { kind: 'independent', date: today() };
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: { ...workout, sport: 'running', schedule },
      });
      await page.goto(plan ? '/plans' : '/calendar');
      if (plan) await openPlanDetails(page, name);
      const card = button(page, 'Open ' + workout.title);
      await card.click();
      await editWorkout(page);
      if (plan) await page.getByRole('radio', { name: 'Calendar date' }).click();
      const moved = addDays(today(), 90);
      await page.getByLabel('Scheduled date').fill(moved);
      await button(page, 'Save workout').click();
      await expect(page.getByRole('dialog', { name: 'Edit workout' })).toBeHidden();
      await expect(button(page, 'Close workout details')).toHaveCount(0);
      await expect(card).toHaveCount(0);
      if (plan) {
        await expect(button(page, 'Add first workout')).toBeVisible();
        await ownerCommand(page, baseURL!, {
          action: 'workout.update',
          id: workout.id,
          expectedRevision: 2,
          values: { schedule },
        });
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      } else await goToCalendarDate(page, moved);
      await expect(card).toBeVisible();
      await expect(button(page, 'Close workout details')).toHaveCount(0);
      if (plan) {
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id: workout.id,
          expectedRevision: 3,
        });
        await ownerCommand(page, baseURL!, {
          action: 'plan.delete',
          id: planId,
          expectedRevision: 1,
        });
      }
    },
  );
}
