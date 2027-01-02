import { openRecordActions, done } from './record-details';
import { openPlanHistory } from './plan-picker';
import { randomInt, randomUUID } from 'node:crypto';
import type { Workout } from '@athlete-panel/contracts';
import { expect, test, type Page } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';

// Let Playwright intercept the actual save, including in mobile WebKit.
test.use({ serviceWorkers: 'block' });

const mutatePath = '**/api/plugins/training/mutate';
const randomDay = (year: number) =>
  `${year}-${String(randomInt(1, 13)).padStart(2, '0')}-${String(randomInt(1, 29)).padStart(2, '0')}`;
const past = () => randomDay(randomInt(1990, 2015));

async function createWorkout(
  page: Page,
  baseURL: string,
  date: string,
  values: Record<string, unknown> = {},
) {
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: {
      id,
      title: 'Steady hill run',
      sport: 'running',
      durationSeconds: 2700,
      distanceMeters: 8000,
      plannedElevationGainMeters: 220,
      schedule: { kind: 'independent', date },
      ...values,
    },
  });
  const card = page.locator(`[data-scheduled-workout="${id}"]`);
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  const button = (name: string) => inspector.getByRole('button', { name, exact: true });
  const read = async () => {
    const result = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    const { state } = await result.json();
    return (state.workouts as Workout[]).find((item) => item.id === id)!;
  };
  return {
    id,
    card,
    inspector,
    read,
    quick: button('Complete as planned'),
    log: button('Log workout'),
    edit: button('Edit completion'),
    close: button('Close workout details'),
    receipt: inspector.getByRole('status'),
    async open() {
      await page.goto(`/calendar?date=${date}`);
      await card.click();
    },
    async undo() {
      await button('Undo').click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
      await expect(inspector.getByRole('status')).toHaveText('Change undone');
      await expect(button('Undo')).toHaveCount(0);
    },
    async cleanup() {
      const saved = await read();
      if (saved.completion)
        await ownerCommand(page, baseURL, {
          action: 'workout.clearCompletion',
          id,
          expectedRevision: saved.revision,
        });
      await ownerCommand(page, baseURL, {
        action: 'workout.delete',
        id,
        expectedRevision: saved.revision + Number(Boolean(saved.completion)),
      });
    },
  };
}

async function completeOnce(
  page: Page,
  run: Awaited<ReturnType<typeof createWorkout>>,
  isMobile: boolean,
  inspectActions: boolean,
) {
  const { card, quick, log, receipt } = run;
  let writes = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(mutatePath, async (route) => {
    writes++;
    await gate;
    await route.continue();
  });
  try {
    if (isMobile) await quick.tap();
    else await quick.press('Enter');
    await expect(receipt).toHaveText('Saving…');
    await expect(quick).toBeDisabled();
    await expect(log).toBeDisabled();
    await page.keyboard.press('Enter');
    if (inspectActions) {
      const actions = await openRecordActions(page);
      await expect(
        actions.getByRole('button', { name: 'Edit workout', exact: true }),
      ).toBeDisabled();
      await done(actions);
    }
    await expect(card).toHaveAttribute('data-status', 'planned');
  } finally {
    release();
  }
  await expect(receipt).toHaveText('Saved · Completed · 45m · Manual');
  expect(writes).toBe(1);
  await page.unroute(mutatePath);
}

for (const theme of ['light', 'dark']) {
  test(`inspector saves once, edits actuals and undoes each change in ${theme}`, async ({
    page,
    baseURL,
    isMobile,
  }) => {
    if (!isMobile) await page.setViewportSize({ width: 1600, height: 960 });
    await signIn(page, theme);
    const date = (await page
      .locator('.calendar-day[aria-current="date"]')
      .getAttribute('data-date'))!;
    const run = await createWorkout(page, baseURL!, date, {
      notes: 'Keep a steady rhythm on the climb. Walk down and recover fully. '.repeat(12),
    });
    const optional = await createWorkout(page, baseURL!, date, {
      title: 'Optional mobility',
      sport: 'fitness_equipment',
      durationSeconds: 900,
      distanceMeters: null,
      plannedElevationGainMeters: null,
    });
    const { card, quick, log, edit, receipt, read, inspector } = run;
    const planned = await read();
    try {
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(card).toContainText('Planned 45m');
      await expect(
        page.locator('.calendar-today-banner, .calendar-day .completion-actions'),
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /^(Mark completed|Complete as planned|Open session)$/ }),
      ).toHaveCount(0);
      if (isMobile) await card.tap();
      else await card.press('Enter');
      if (!isMobile) await page.evaluate(() => window.scrollTo(0, 0));
      for (const action of [quick, log]) {
        await expect(action).toBeInViewport({ ratio: 1 });
        expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      const inspectActions = theme === 'dark';
      await completeOnce(page, run, isMobile, inspectActions);
      const clear = page.getByRole('button', { name: 'Clear completion' });
      await expect(quick).toHaveCount(0);
      await expect(
        inspectActions ? inspector.getByRole('button', { name: 'More actions' }) : edit,
      ).toBeFocused();
      const actions = await openRecordActions(page);
      await expect(clear).toHaveCount(0);
      await done(actions);
      await expect(card.locator('.workout-status')).toHaveText('Completed');
      await expect(card).toContainText('Logged manually');
      await expect(optional.card).toHaveAttribute('data-status', 'planned');
      expect(await read()).toMatchObject({
        revision: planned.revision + 1,
        completion: {
          status: 'completed',
          performedDate: date,
          durationSeconds: 2700,
          distanceMeters: 8000,
          elevationGainMeters: 220,
          source: 'manual',
        },
      });
      await run.undo();
      await expect(quick).toBeEnabled();
      await expect(card).toHaveAttribute('data-status', 'planned');
      expect((await read()).completion).toBeNull();
      await log.click();
      const dialog = page.getByRole('dialog', { name: 'Log completion' });
      const duration = dialog.getByLabel('Actual duration · minutes');
      const save = dialog.getByRole('button', { name: 'Save completion' });
      await expect(duration).toHaveValue('');
      await dialog.getByRole('radio', { name: 'Partial' }).click();
      await duration.fill('31');
      await dialog.getByLabel('Reason for partial completion').fill('Cut the last hill short.');
      await save.click();
      await expect(receipt).toHaveText('Saved · Partial · 31m · Manual');
      await openRecordActions(page);
      await expect(clear).toHaveCount(0);
      await done(actions);
      await expect(card).toHaveAttribute('data-status', 'partial');
      await edit.click();
      await duration.fill('34');
      await save.click();
      await expect(receipt).toHaveText('Saved · Partial · 34m · Manual');
      await openRecordActions(page);
      await expect(clear).toBeEnabled();
      await done(actions);
      await run.undo();
      await expect(card).toContainText('31m');
      await expect(edit).toBeEnabled();
      await page.reload();
      await expect(card).toHaveAttribute('data-status', 'partial');
      if (!(await inspector.isVisible())) await card.click();
      await expect(quick).toHaveCount(0);
      await expect(receipt).toBeEmpty();
      expect(await read()).toMatchObject({
        durationSeconds: 2700,
        completion: { status: 'partial', durationSeconds: 1860, distanceMeters: null },
      });
    } finally {
      await run.cleanup();
      await optional.cleanup();
    }
  });
}

test('a refused save can be retried on a past strength workout and undone in history', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const title = `Gym day ${randomUUID().slice(0, 8)}`;
  const run = await createWorkout(page, baseURL!, past(), {
    title,
    sport: 'fitness_equipment',
    sportSubgroup: 'strength_training',
    durationSeconds: 3600,
    distanceMeters: null,
    plannedElevationGainMeters: null,
  });
  await run.open();
  await page.route(
    mutatePath,
    (route) =>
      route.fulfill({
        status: 400,
        json: { error: { code: 'INVALID_COMPLETION', message: 'Synthetic refusal' } },
      }),
    { times: 1 },
  );
  await run.quick.click();
  const error = run.inspector.locator('.error-message');
  await expect(error).toContainText('Synthetic refusal');
  await expect(run.card).toHaveAttribute('data-status', 'planned');
  await expect(run.log).toBeEnabled();
  await run.quick.click();
  await expect(run.receipt).toHaveText('Saved · Completed · 1h · Manual');
  await expect(error).toHaveCount(0);
  expect((await run.read()).completion?.distanceMeters).toBeNull();
  await page.goto('/plans');
  await openPlanHistory(page);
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
  await run.open();
  await expect(run.quick).toBeEnabled();
  await run.cleanup();
});

test('rest has no logging controls and future sessions require explicit logging', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const rest = await createWorkout(page, baseURL!, past(), {
    title: 'Recovery day',
    kind: 'rest',
    sport: null,
    durationSeconds: null,
    distanceMeters: null,
    plannedElevationGainMeters: null,
  });
  await rest.open();
  await expect(rest.inspector).toBeVisible();
  await expect(rest.quick).toHaveCount(0);
  await expect(rest.log).toHaveCount(0);
  const future = await createWorkout(page, baseURL!, randomDay(2095));
  await future.open();
  await expect(future.log).toBeEnabled();
  await expect(future.quick).toHaveCount(0);
  await rest.cleanup();
  await future.cleanup();
});

test('a lost response reloads the saved result without another write', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const run = await createWorkout(page, baseURL!, past());
  await run.open();
  await page.route(
    mutatePath,
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await run.quick.click();
  const reload = run.inspector.getByRole('button', { name: 'Reload saved data' });
  await expect(reload).toBeVisible();
  await expect(run.log).toBeDisabled();
  await expect(run.quick).toBeDisabled();
  await reload.click();
  await expect(run.edit).toBeEnabled();
  await expect(run.card).toHaveAttribute('data-status', 'completed');
  await expect(run.quick).toHaveCount(0);
  expect((await run.read()).revision).toBe(2);
  await run.cleanup();
});

test('reopening during a save keeps the same workout locked until refresh', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const run = await createWorkout(page, baseURL!, past());
  await run.open();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(mutatePath, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await run.quick.click();
    await expect(run.receipt).toHaveText('Saving…');
    await run.close.click();
    await run.card.click();
    await expect(run.quick).toBeDisabled();
    await expect(run.log).toBeDisabled();
  } finally {
    release();
  }
  await expect(run.edit).toBeEnabled();
  await expect(run.card).toHaveAttribute('data-status', 'completed');
  await expect(run.receipt).toBeEmpty();
  await run.cleanup();
});

for (const operation of ['complete', 'undo']) {
  test(`a stale ${operation} cannot overwrite a newer result`, async ({ page, baseURL }) => {
    await signIn(page, 'dark');
    const date = past();
    const run = await createWorkout(page, baseURL!, date);
    await run.open();
    const undo = run.inspector.getByRole('button', { name: 'Undo', exact: true });
    if (operation === 'undo') {
      await run.quick.click();
      await expect(undo).toBeVisible();
    }
    const original = await run.read();
    await ownerCommand(page, baseURL!, {
      action: 'workout.complete',
      id: run.id,
      expectedRevision: original.revision,
      values: {
        status: 'completed',
        performedDate: date,
        durationSeconds: 1200,
        notes: 'Updated elsewhere',
      },
    });
    if (operation === 'undo') {
      await undo.click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
    } else await run.quick.click();
    const reload = run.inspector.getByRole('button', { name: 'Reload saved data' });
    await expect(reload).toBeVisible();
    await reload.click();
    await expect(run.edit).toBeEnabled();
    await expect(run.card).toContainText('20m');
    await expect(undo).toHaveCount(0);
    await expect(run.receipt).toBeEmpty();
    expect((await run.read()).completion?.notes).toBe('Updated elsewhere');
    await run.cleanup();
  });
}
