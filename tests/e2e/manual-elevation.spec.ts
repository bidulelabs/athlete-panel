import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const weekStart = '2019-03-03';
const performedDate = '2019-03-06';

test('an elevation gain logged by hand counts in the week summary and the sport table', async ({
  page,
  baseURL,
}) => {
  const id = randomUUID();
  const title = `Hill run ${id.slice(0, 8)}`;
  await signIn(page, 'light');
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: {
      id,
      title,
      sport: 'running',
      schedule: { kind: 'independent', date: performedDate },
      durationSeconds: 3000,
    },
  });
  try {
    await goToCalendarDate(page, weekStart);
    await page.getByRole('button', { name: title }).click();
    await page.getByRole('button', { name: 'Log workout', exact: true }).click();
    const completion = page.getByRole('dialog', { name: 'Log completion', exact: true });
    await completion.getByLabel('Performed date').fill(performedDate);
    await completion.getByLabel('Actual duration · minutes').fill('50');
    await completion.getByLabel('Actual distance · km').fill('8');
    await completion.getByLabel('Actual elevation gain · m').fill('600');
    await completion.getByRole('button', { name: 'Save completion' }).click();
    await expect(completion).not.toBeVisible();
    const inspector = page
      .getByRole('complementary', { name: 'Workout details' })
      .or(page.getByRole('dialog', { name: 'Workout details' }));
    await expect(inspector.getByText('Ascent', { exact: true })).toBeVisible();
    await expect(inspector.getByRole('definition').filter({ hasText: '600 m' })).toBeVisible();
    await page.getByRole('button', { name: 'Close workout details' }).click();

    const week = page.locator('.calendar-week').first();
    await expect(week).toHaveAttribute('data-week-start', weekStart);
    await week.getByRole('button', { name: /^Expand summary/ }).click();
    await week.getByRole('button', { name: 'Show details', exact: true }).click();
    await week.getByText('Sleep, HRV and elevation coverage', { exact: true }).click();
    await expect(week.getByRole('region', { name: 'Recorded elevation gain' })).toContainText(
      '600 m',
    );
    const sportRow = week
      .getByRole('table', { name: 'Training by Garmin group and subgroup' })
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'Running', exact: true }) });
    await expect(sportRow).toContainText('600 m');

    await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
    await page.getByRole('button', { name: 'Edit completion', exact: true }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Log completion', exact: true })
        .getByLabel('Actual elevation gain · m'),
    ).toHaveValue('600');
  } finally {
    const { state } = await page.evaluate(async (date) => {
      const response = await fetch(`/api/workspace?from=${date}&to=${date}`);
      return response.json();
    }, performedDate);
    const workout = state.workouts.find((row: { id: string }) => row.id === id);
    await ownerCommand(page, baseURL!, {
      action: 'workout.clearCompletion',
      id,
      expectedRevision: workout.revision,
    });
    await ownerCommand(page, baseURL!, {
      action: 'workout.delete',
      id,
      expectedRevision: workout.revision + 1,
    });
  }
});
