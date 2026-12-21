import { openPlanActions, openPlanDetails } from './plan-picker';
import { isPluginWrite } from '../support/plugin-write';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { calendarId } from '../fixtures/calendar';
import { plansFixture } from '../fixtures/plans';
import { trainingHistoryFixture } from '../fixtures/training-history';
import { auditTitle } from '../../plugins/training/history-title';
import { periodSchema, workoutSchema, type AuditEntry } from '@athlete-panel/contracts';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function expandAllWeeks(plan: Locator) {
  await expect(plan).toBeVisible();
  const collapsed = plan.getByRole('button', { name: /^Week \d+$/, expanded: false });
  while (await collapsed.count()) await collapsed.first().click();
}

async function preview(page: Page, changes: AuditEntry[] = []) {
  const data = plansFixture();
  let writes = 0;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (isPluginWrite(request)) writes++;
  });
  await page.clock.setFixedTime(new Date('2030-10-29T12:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/plugins/training/history-details', async (route) => {
    const entry = changes.find((entry) => entry.id === route.request().postDataJSON().id);
    await route.fulfill({ json: entry });
  });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    await route.fulfill({
      response,
      json: {
        ...envelope,
        // The fixture clock is years past the seeded proposal deadline. Avoid an
        // unrelated expiry poll while counting the history panel's workspace reads.
        proposalInbox: { ...envelope.proposalInbox, nextExpiry: null },
        state: data,
        changes: changes.map(({ changes: records, ...entry }) => {
          const subject = records.find((record) => record.entity === entry.summary.split('.')[0]);
          const value = subject?.after ?? subject?.before;
          return {
            ...entry,
            title: auditTitle(entry.summary, value && 'title' in value ? value.title : undefined),
            affectedCount: records.filter(
              (record) =>
                JSON.stringify({ ...record.before, revision: 0 }) !==
                JSON.stringify({ ...record.after, revision: 0 }),
            ).length,
          };
        }),
      },
    });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.goto('/plans');
  await expect(page.getByRole('button', { name: /^Your plans/ })).toBeVisible();
  return { data, writes: () => writes, errors };
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const dialog of await page.getByRole('dialog').all()) {
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
  }
}

test('recent changes opens on demand with readable details in both themes', async ({
  page,
}, info) => {
  const changes = trainingHistoryFixture();
  const { writes, errors } = await preview(page, changes);
  let detailRequests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/history-details')) detailRequests++;
  });
  await openPlanActions(page);
  const trigger = page.getByRole('button', { name: 'Recent changes', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Recent changes', exact: true });
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText('Updated Easy endurance ride', { exact: true })).toHaveCount(0);
    const requestsBefore = detailRequests;
    await trigger.click();
    expect(detailRequests).toBe(requestsBefore);
    await expect(sheet.getByRole('button', { name: 'Close recent changes' })).toBeFocused();
    await expect(sheet).not.toContainText('workout.update');
    await expect(sheet).toContainText('Duplicated Autumn endurance block copy');
    await expect(sheet).toContainText('Undone');
    await expect(sheet).toContainText('Undo unavailable');
    const entry = sheet.locator('.training-history-entry').first();
    await expect(entry).toContainText('1 item');
    await expect(entry).not.toContainText('2 items');
    await page.screenshot({
      path: `.runtime/plans-review/history-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
    await entry.getByRole('button', { name: 'View details' }).click();
    await expect(entry.getByRole('button', { name: 'Hide details' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(entry.locator('dl')).toContainText('45m');
    expect(detailRequests).toBe(requestsBefore + 1);
    await expect(entry.locator('dl')).toContainText('After: 1h');
    await expect(entry.locator('dt')).toContainText(['Duration', 'Workout description']);
    await expect(entry).toContainText('**Extend** the ride only if recovery feels good.');
    await expect(entry).not.toContainText('Revision');
    await noOverflow(page);
    await page.screenshot({
      path: `.runtime/plans-review/history-details-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({ width: 320, height: 740 });
  changes[0].changes.find((change) => change.entity === 'workout')!.after!.title =
    'A long workout title '.repeat(12);
  await page.reload();
  await openPlanActions(page);
  await trigger.click();
  await sheet.getByRole('button', { name: 'View details' }).first().click();
  await noOverflow(page);
  await expect(sheet.getByRole('button', { name: 'Close recent changes' })).toBeInViewport();
  for (const button of await sheet.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await sheet.getByRole('button', { name: 'Close recent changes' }).click();
  changes.splice(0);
  await page.reload();
  await openPlanActions(page);
  await trigger.click();
  await expect(sheet).toContainText('No changes yet');
  await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  expect(writes()).toBe(0);
  expect(errors).toEqual([]);
});

test('history undo confirms, preserves the sheet on cancel or conflict and marks success', async ({
  page,
}) => {
  const changes = trainingHistoryFixture();
  const { writes, errors } = await preview(page, changes);
  await openPlanActions(page);
  const trigger = page.getByRole('button', { name: 'Recent changes', exact: true });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Recent changes', exact: true });
  const entry = sheet.locator('.training-history-entry').first();
  const undo = entry.getByRole('button', { name: 'Undo', exact: true });
  const confirmation = page.getByRole('alertdialog');
  await undo.click();
  await expect(confirmation).toContainText('Undo “Updated Easy endurance ride”?');
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(undo).toBeFocused();
  expect(writes()).toBe(0);
  let attempts = 0;
  let finishUndo!: () => void;
  const pendingUndo = new Promise<void>((resolve) => {
    finishUndo = resolve;
  });
  await page.route('**/api/plugins/training/undo', async (route) => {
    attempts++;
    const body = route.request().postDataJSON();
    expect(body.id).toBe(changes[0].id);
    expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    if (attempts === 1)
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'undo_conflict',
            message: 'A later edit prevents restoring the whole change. No records were changed.',
          },
        },
      });
    await pendingUndo;
    changes[0].undoneAt = '2030-10-29T12:00:00Z';
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await undo.click();
  await confirmation.getByRole('button', { name: 'Undo change' }).click();
  await expect(
    sheet.getByText('A later edit prevents restoring the whole change. No records were changed.'),
  ).toBeInViewport();
  await expect(undo).toBeEnabled();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close recent changes' }).click();
  await trigger.click();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await undo.click();
  await confirmation.getByRole('button', { name: 'Undo change' }).click();
  await expect(undo).toBeDisabled();
  await sheet.getByRole('button', { name: 'Close recent changes' }).click();
  await trigger.click();
  await expect(undo).toBeDisabled();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  finishUndo();
  await expect(entry).toContainText('Undone');
  await expect(undo).toHaveCount(0);
  await expect(sheet).toBeVisible();
  expect(writes()).toBe(2);
  expect(errors).toEqual([]);
  await sheet.getByRole('button', { name: 'Close recent changes' }).click();
  await expect(trigger).toBeFocused();
});

test('multiple plans, readable descriptions and ordered weeks in both themes', async ({
  page,
}, info) => {
  const { data, writes, errors } = await preview(page);
  data.workouts[0]!.steps = [
    { kind: 'warmup', durationSeconds: 600, distanceMeters: null, target: null, notes: '' },
  ];
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Open Autumn endurance block', exact: true });
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  const switcher = page.getByRole('button', { name: /^Your plans/ });
  await expect(switcher).toBeInViewport();
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await switcher.click();
    await expect(page.locator('.plans-list-row')).toHaveCount(3);
    await expect(page.locator('.plans-list')).not.toContainText('known');
    await expect(page.locator('.plans-list')).not.toContainText('without duration');
    await expect(
      page.getByRole('button', { name: /^Switch to Spring 10 km preparation/ }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: 'Open Spring 10 km preparation', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Open Threshold intervals', exact: true }),
    ).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({
      path: `.runtime/plans-review/overview-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
    await trigger.click();
    await expect(plan.getByRole('heading', { name: 'Autumn endurance block' })).toBeFocused();
    await expandAllWeeks(plan);
    await expect(plan.getByRole('button', { name: 'Open Easy endurance ride' })).toContainText(
      '1 session step',
    );
    await expect(plan).not.toContainText('1 session steps');
    await expect(plan.getByRole('region', { name: 'Plan description' })).toContainText(
      'The first week establishes consistency.',
    );
    const weeks = plan.locator('.plans-week');
    await expect(weeks).toHaveCount(2);
    await expect(weeks.first()).toContainText('21 Oct – 27 Oct 2030');
    const day2 = weeks.first().locator('.plans-day').filter({ hasText: 'Day 2' });
    await expect(day2.locator('.plans-session-open')).toHaveText([
      /Threshold intervals.*1h 15m.*32.0 km.*3 × 10 min · 220–245 W/,
      /Strength & stability.*30m.*2 exercises/,
    ]);
    await expect(
      plan.getByRole('button', { name: 'Open Rest and reset', exact: true }),
    ).toContainText('Rest day');
    await expect(
      plan.getByRole('button', { name: 'Open Recovery spin', exact: true }),
    ).toContainText('Duration not set');
    await expect(plan.locator('.plans-overview > .plans-meta')).not.toContainText('duration');
    await expect(plan.locator('.plans-overview > .plans-meta')).not.toContainText('known');
    await noOverflow(page);
    await page.screenshot({
      path: `.runtime/plans-review/detail-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
    await plan
      .getByRole('heading', { name: 'Workouts', exact: true })
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.screenshot({
      path: `.runtime/plans-review/workouts-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
    await plan.getByRole('button', { name: 'Close training plan' }).click();
    await expect(switcher).toBeFocused();
  }
  await openPlanDetails(page, 'Winter strength & mobility');
  await expect(page.getByRole('dialog')).toContainText('Unscheduled');
  await expect(page.getByRole('dialog')).toContainText('Days 1–7');
  await expect(page.getByRole('dialog')).toContainText('Duration not set');
  await page.keyboard.press('Escape');
  await openPlanDetails(page, 'Spring 10 km preparation');
  await expect(page.getByRole('button', { name: 'Add first workout' })).toBeVisible();
  expect(writes()).toBe(0);
  expect(errors).toEqual([]);
});

test('WD-04: rest, notes-only and undated workouts show only known details', async ({ page }) => {
  const { writes } = await preview(page);
  const sheet = page.getByRole('complementary', { name: 'Workout details' });
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await openPlanDetails(page, 'Autumn endurance block');
  await expandAllWeeks(plan);
  for (const title of ['Rest and reset', 'Recovery spin']) {
    const open = plan.getByRole('button', { name: `Open ${title}`, exact: true });
    await open.click();
    await expect(sheet.getByRole('button', { name: 'Close workout details' })).toBeFocused();
    await expect(sheet.getByRole('heading', { name: title })).toBeVisible();
    await expect(sheet.getByRole('region', { name: 'Workout prescription' })).toHaveCount(0);
    if (title === 'Rest and reset') {
      await expect(sheet).toContainText('Rest day');
      await expect(sheet.getByRole('button', { name: 'Log workout' })).toHaveCount(0);
    } else {
      await expect(sheet.getByText('Planned', { exact: true })).toBeVisible();
      await expect(sheet).toContainText('Choose the duration on the day.');
    }
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  }
  await plan.getByRole('button', { name: 'Close training plan' }).click();
  await openPlanDetails(page, 'Winter strength & mobility');
  await page.getByRole('button', { name: 'Open Full body strength' }).click();
  await expect(sheet).toContainText('Undated plan');
  await expect(sheet).toContainText('1 exercise');
  expect(writes()).toBe(0);
});

test('a plan opens with the week holding today expanded and folds the other weeks behind their heading', async ({
  page,
}, info) => {
  await preview(page);
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  const firstWeek = plan.getByRole('region', { name: 'Week 1', exact: true });
  const secondWeek = plan.getByRole('region', { name: 'Week 2', exact: true });
  const firstWeekToggle = firstWeek.getByRole('button', { name: 'Week 1', exact: true });
  await expect(secondWeek.getByRole('button', { name: 'Week 2', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(
    secondWeek.getByRole('button', { name: 'Open Recovery spin', exact: true }),
  ).toBeVisible();

  await expect(firstWeekToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(firstWeek).toContainText('21 Oct – 27 Oct 2030');
  await expect(firstWeek.getByRole('button', { name: /^Open / })).toHaveCount(0);
  if (info.project.name === 'mobile')
    expect((await firstWeekToggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await firstWeekToggle.click();
  await expect(firstWeekToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(
    firstWeek.getByRole('button', { name: 'Open Threshold intervals', exact: true }),
  ).toBeVisible();
  await firstWeekToggle.click();
  await expect(firstWeek.getByRole('button', { name: /^Open / })).toHaveCount(0);
});

test('workout opens full inspector, nested edit and logging preserve focus and drafts', async ({
  page,
}, info) => {
  const { data, writes, errors } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await expandAllWeeks(plan);
  const row = plan.getByRole('button', { name: 'Open Threshold intervals', exact: true });
  await expect(row).toContainText('19.9 mi');
  const tempo = plan.getByRole('button', { name: 'Open Tempo ride', exact: true });
  await expect(tempo).toContainText('1.0 mi · RPE 4 / 10');
  await expect(tempo).not.toContainText('3 ×');
  await row.click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await expect(page.getByRole('dialog', { name: 'Workout details', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Edit workout', exact: true })).toHaveCount(0);
  const prescription = inspector.getByRole('region', { name: 'Workout prescription' });
  for (const value of [
    'Warm up',
    '110–130 bpm',
    'Repeat 3 times',
    '220–245 W',
    'Smooth cadence.',
    'RPE 2 / 10',
    '1.0 mi',
    '8:03–8:51 / mi',
  ])
    await expect(prescription).toContainText(value);
  await expect(inspector.getByRole('button', { name: 'Close workout details' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(
      () =>
        Boolean(document.activeElement?.closest('.inspector-frame')) ||
        document.activeElement === document.body,
    ),
  ).toBe(true);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.screenshot({
      path: `.runtime/plans-review/inspector-${info.project.name}-${theme}.png`,
      animations: 'disabled',
      scale: 'css',
    });
  }
  for (const [label, confirmation] of [
    ['Duplicate', 'Duplicate workout'],
    ['Delete workout', 'Delete workout'],
  ]) {
    const trigger = inspector.getByRole('button', { name: label, exact: true });
    await trigger.click();
    const popup = page.getByRole('alertdialog');
    await expect(popup.getByRole('button', { name: confirmation, exact: true })).toBeVisible();
    await expect(popup).toContainText('Threshold intervals');
    await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(trigger).toBeFocused();
    expect(writes()).toBe(0);
  }
  await inspector.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
  await editor.getByLabel('Workout description').fill('Keep this unsaved draft.');
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 390 : 1440, height: 900 });
  await expect(editor.getByLabel('Workout description')).toHaveValue('Keep this unsaved draft.');
  await noOverflow(page);
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await expect(inspector.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
  await inspector.getByRole('button', { name: 'Log workout', exact: true }).click();
  const completion = page.getByRole('dialog', { name: 'Log completion' });
  await completion.getByRole('button', { name: 'Close dialog' }).focus();
  await expect(completion.getByRole('button', { name: 'Close dialog' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(inspector.getByRole('button', { name: 'Log workout', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(plan).toBeVisible();
  await plan.getByRole('button', { name: 'Edit Threshold intervals', exact: true }).click();
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    plan.getByRole('button', { name: 'Edit Threshold intervals', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Your plans/ })).toBeFocused();
  expect(writes()).toBe(0);
  expect(errors).toEqual([]);
});

test('plan actions keep failed drafts, confirm duplication/deletion and use current revisions', async ({
  page,
}, info) => {
  const { data } = await preview(page);
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await plan.getByRole('button', { name: 'Edit plan', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit training plan', exact: true });
  await editor.getByLabel('Description').fill('Unsaved plan description.');
  await page.route('**/api/plugins/training/mutate', (route) =>
    route.fulfill({
      status: 409,
      json: { error: 'This plan changed. Refresh and review before saving.' },
    }),
  );
  await editor.getByRole('button', { name: 'Save plan', exact: true }).click();
  await expect(editor.getByRole('alert')).toBeVisible();
  await expect(editor.getByLabel('Description')).toHaveValue('Unsaved plan description.');
  await page.keyboard.press('Escape');
  await expect(plan.getByRole('button', { name: 'Edit plan', exact: true })).toBeFocused();
  await plan.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('and its planned sessions');
  await page.keyboard.press('Escape');
  await expect(plan.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  data.plans[0]!.revision = 4;
  const commands: { action: string; expectedRevision: number }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    commands.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    for (const action of ['Duplicate', 'Delete']) {
      const trigger = plan.getByRole('button', { name: action, exact: true });
      await trigger.click();
      await expect(
        confirm.getByRole('button', { name: `${action} plan`, exact: true }),
      ).toBeVisible();
      await expect(confirm.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await expect(confirm).toContainText('Autumn endurance block');
      if (action === 'Duplicate') await expect(confirm).toContainText('unscheduled');
      await page.screenshot({
        path: `.runtime/plans-review/confirm-${action.toLowerCase()}-${info.project.name}-${theme}.png`,
        animations: 'disabled',
        scale: 'css',
      });
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(trigger).toBeFocused();
      expect(commands).toHaveLength(0);
    }
  }
  await plan.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await confirm.getByRole('button', { name: 'Duplicate plan', exact: true }).click();
  await expect.poll(() => commands.length).toBe(1);
  // The successful request refreshes the open plan to the next revision.
  await expect(plan.getByRole('button', { name: 'Duplicate', exact: true })).toBeEnabled();
  await plan.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await confirm.getByRole('button', { name: 'Duplicate plan', exact: true }).click();
  await expect.poll(() => commands.length).toBe(2);
  expect(commands[1]).toMatchObject({ action: 'plan.duplicate', expectedRevision: 4 });
  await expect(plan.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
  await plan.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirm.getByRole('button', { name: 'Delete plan', exact: true }).click();
  await expect.poll(() => commands.length).toBe(3);
  expect(commands[2]).toMatchObject({ action: 'plan.delete', expectedRevision: 4 });
  await expect(plan).not.toBeVisible();
});

test('an imperial athlete who changes only the title keeps the stored elevation', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await expandAllWeeks(plan);
  await plan.getByRole('button', { name: 'Edit Long endurance ride', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
  await expect(editor.getByLabel('Elevation gain · ft')).toHaveValue('2132.546');
  const values: Record<string, unknown>[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    values.push(route.request().postDataJSON().commands[0].values);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await editor.getByLabel('Workout title').fill('Long endurance ride, renamed');
  await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => values.length).toBe(1);
  await expect(editor).toHaveCount(0);
  expect(values[0]).toMatchObject({ plannedElevationGainMeters: 650 });
});

test('a profile unit change while the editor is open does not change the elevation being edited', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await expandAllWeeks(plan);
  await plan.getByRole('button', { name: 'Edit Long endurance ride', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
  await editor.getByLabel('Elevation gain · ft').fill('400');
  data.profile!.units = 'metric';
  const refreshed = page.waitForResponse('**/api/workspace?**');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await expect(editor.getByLabel('Elevation gain · ft')).toHaveValue('400');
  const values: Record<string, unknown>[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    values.push(route.request().postDataJSON().commands[0].values);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => values.length).toBe(1);
  await expect(editor).toHaveCount(0);
  expect(values[0]).toMatchObject({ plannedElevationGainMeters: 121.92 });
});

test('saving a workout stored without kind or exercises sends only the fields it has', async ({
  page,
}) => {
  await preview(page);
  await openPlanDetails(page, 'Autumn endurance block');
  const plan = page.getByRole('dialog', { name: 'Autumn endurance block', exact: true });
  await expandAllWeeks(plan);
  await plan.getByRole('button', { name: 'Edit Easy endurance ride', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
  const values: Record<string, unknown>[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    values.push(route.request().postDataJSON().commands[0].values);
    await route.fulfill({ json: { id: null, changes: [] } });
  });
  await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => values.length).toBe(1);
  await expect(editor).toHaveCount(0);
  expect(values[0]).not.toHaveProperty('kind');
  expect(values[0]).not.toHaveProperty('exercises');
  expect(values[0]).not.toHaveProperty('plannedElevationGainMeters');
  expect(values[0]).toMatchObject({ title: 'Easy endurance ride', durationSeconds: 2700 });
});

test('long content, narrow layouts and empty plans remain usable', async ({ page }, info) => {
  const { data, writes, errors } = await preview(page);
  const title =
    'A long training plan with an unbroken reference abcdefghijklmnopqrstuvwxyz0123456789';
  data.plans[0]!.title = title;
  data.plans[0]!.description = 'Keep the effort conversational.\n\n'.repeat(100);
  data.workouts[0]!.title = 'Long workout abcdefghijklmnopqrstuvwxyz0123456789';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  await openPlanDetails(page, title);
  const plan = page.getByRole('dialog', { name: title, exact: true });
  await expandAllWeeks(plan);
  for (const width of info.project.name === 'mobile' ? [320, 390, 768] : [1060, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 768 ? 390 : 900 });
    await plan.getByRole('button', { name: 'Open Threshold intervals' }).scrollIntoViewIfNeeded();
    await noOverflow(page);
    await expect(plan.getByRole('button', { name: 'Close training plan' })).toBeInViewport();
    for (const control of [
      plan.getByRole('button', { name: 'Close training plan' }),
      plan.getByRole('button', { name: 'Edit Threshold intervals' }),
    ]) {
      const box = await control.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
  }
  await page.keyboard.press('Escape');
  data.plans = [];
  data.workouts = [];
  await page.reload();
  await expect(page.getByRole('button', { name: 'Create your first plan' })).toBeVisible();
  expect(writes()).toBe(0);
  expect(errors).toEqual([]);
});

test('recent-change detail failures can be retried without refreshing or saving the workspace', async ({
  page,
}) => {
  const { writes } = await preview(page, trainingHistoryFixture());
  let workspaceReads = 0;
  let detailReads = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/workspace?')) workspaceReads++;
  });
  await page.route('**/api/plugins/training/history-details', async (route) => {
    detailReads++;
    if (detailReads === 1)
      await route.fulfill({
        status: 503,
        json: { error: { message: 'Synthetic details unavailable' } },
      });
    else await route.fallback();
  });
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
  expect(detailReads).toBe(0);
  const entry = page
    .getByRole('dialog', { name: 'Recent changes', exact: true })
    .locator('.training-history-entry')
    .first();
  await entry.getByRole('button', { name: 'View details' }).click();
  await expect(entry).toContainText('Synthetic details unavailable');
  await entry.getByRole('button', { name: 'Retry details' }).click();
  await expect(entry.locator('dl')).toContainText('45m');
  await entry.getByRole('button', { name: 'Hide details' }).click();
  await entry.getByRole('button', { name: 'View details' }).click();
  await expect(entry.locator('dl')).toContainText('45m');
  expect(detailReads).toBe(2);
  expect(workspaceReads).toBe(0);
  expect(writes()).toBe(0);
});

test('plan days link to the calendar, a workout names its plan and a plan opens from its address', async ({
  page,
}) => {
  await preview(page);
  await openPlanDetails(page, 'Autumn endurance block');
  await expandAllWeeks(page.getByRole('dialog', { name: 'Autumn endurance block' }));
  const dayLink = page.getByRole('link', { name: 'Mon 21 Oct', exact: true });
  await expect(dayLink).toHaveAttribute('href', '/calendar?date=2030-10-21');
  await page.getByRole('button', { name: 'Close training plan', exact: true }).click();

  await page.goto(`/plans?plan=${calendarId(500)}`);
  const planWindow = page.getByRole('dialog', { name: 'Autumn endurance block' });
  await expect(planWindow).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(planWindow).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');

  await page.goto(`/calendar?date=2030-10-21&workout=${calendarId(510)}`);
  const partOf = page.getByRole('link', { name: 'Autumn endurance block', exact: true });
  await expect(partOf).toHaveAttribute('href', `/plans?plan=${calendarId(500)}`);
  expect((await partOf.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await partOf.focus();
  await expect(partOf).toBeFocused();
  if (test.info().project.name === 'mobile') await partOf.tap();
  else await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Autumn endurance block' })).toBeVisible();
});

test('plans are listed upcoming first, then started, then unscheduled, and the workout editor offers the same order', async ({
  page,
}) => {
  await preview(page);
  await page.getByRole('button', { name: /^Your plans/ }).click();
  await expect(page.locator('.plans-list-row strong')).toHaveText([
    'Spring 10 km preparation',
    'Autumn endurance block',
    'Winter strength & mobility',
  ]);

  await page.getByRole('button', { name: 'Open Autumn endurance block', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Autumn endurance block', exact: true })
    .getByRole('button', { name: 'Add workout', exact: true })
    .click();
  const editor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await editor.getByRole('radio', { name: 'Calendar date', exact: true }).click();
  await editor.getByRole('radio', { name: 'Day in a plan', exact: true }).click();
  await expect(editor.getByLabel('Training plan')).toHaveValue(calendarId(502));
  await expect(editor.getByLabel('Training plan').locator('option')).toHaveText([
    'Spring 10 km preparation',
    'Autumn endurance block',
    'Winter strength & mobility · undated',
  ]);
});

test('chart labels, keyboard navigation and Today keep both add actions on the selected day', async ({
  page,
}, info) => {
  const { writes } = await preview(page);
  const number = page.locator('.volume-number');
  await number.first().click();
  const selected = page.locator('.volume-chart button[aria-pressed=true]');
  await expect(selected).toContainText('1');
  await selected.press('ArrowRight');
  await expect(selected).toContainText('2');
  await expect(selected).toBeFocused();
  await selected.press('Home');
  await expect(selected).toContainText('1');
  await number.nth(1).click();
  await expect(page.locator('.week-navigation h2')).toContainText('Week 2');
  await expect(page.getByRole('link', { name: 'Open week in Calendar' })).toHaveAttribute(
    'href',
    '/calendar?date=2030-10-28',
  );
  await expect(page.locator('.weekly-schedule')).toHaveCount(0);
  await page.getByRole('button', { name: 'Week workouts', exact: true }).click();
  const mobile = info.project.name === 'mobile';
  if (mobile) await page.locator('.day-picker button').first().click();
  else await page.locator('.schedule-item').filter({ hasText: 'Recovery spin' }).click();
  const header = page.locator('.week-tools').getByRole('button', { name: 'Add workout' });
  const checkDate = async (control: Locator, n: number) => {
    await control.click();
    const editor = page.getByRole('dialog', { name: 'Add workout' });
    await expect(editor.getByLabel('Day in plan')).toHaveValue(String(n));
    await expect(editor).toContainText(String(20 + n) + ' Oct');
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
  };
  await checkDate(header, 8);
  await checkDate(page.getByRole('button', { name: /^Add workout on / }).first(), 8);
  const today = page.locator('.week-navigation').getByRole('button', { name: 'Today' });
  await today.click();
  await checkDate(header, 9);
  await page.getByRole('button', { name: 'Previous plan week' }).click();
  await today.click();
  await checkDate(header, 9);
  expect(writes()).toBe(0);
});

test('one picker switches plans, restores focus, and keeps undated planning available', async ({
  page,
}) => {
  const { writes } = await preview(page);
  const trigger = page.getByRole('button', { name: /^Your plans/ });
  await trigger.click();
  await expect(
    page.getByRole('button', { name: 'Switch to Autumn endurance block' }),
  ).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Switch to Winter strength & mobility' }).click();
  const current = page.getByRole('button', { name: /^Your plans, Winter/ });
  await expect(current).toBeVisible();
  await current.click();
  await expect(page.locator('.plans-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(current).toBeFocused();
  await expect(page.getByRole('link', { name: 'Open week in Calendar' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Set start date' }).click();
  await expect(page.getByLabel('Plan title')).toHaveValue('Winter strength & mobility');
  expect(writes()).toBe(0);
});

test('a long plan keeps the same scale, gaps, partial durations and a single chart tab stop', async ({
  page,
}, info) => {
  const { data, writes } = await preview(page);
  const ride = data.workouts.find((w) => w.title === 'Tempo ride')!;
  data.workouts.push(
    workoutSchema.parse({
      ...ride,
      id: calendarId(601),
      durationSeconds: 28800,
      schedule: { kind: 'plan', planId: calendarId(500), day: 126 },
    }),
  );
  ride.completion = workoutSchema.parse({
    ...ride,
    completion: {
      performedDate: '2030-10-29',
      status: 'partial',
      source: 'manual',
      activityId: null,
      reason: 'Synthetic',
      durationSeconds: 2880,
    },
  }).completion;
  await page.reload();
  const firstGroup = info.project.name === 'mobile' ? 'Weeks 1–7 of 18' : 'Weeks 1–12 of 18';
  await expect(page.locator('.volume-pages')).toContainText(firstGroup);
  await expect(page.locator('.week-status')).toContainText('1 missing planned duration');
  await expect(page.locator('.week-status')).toContainText('1 partial');
  await expect(page.locator('.week-progress')).toHaveCount(0);
  await expect(page.locator('.plan-today')).toContainText('Add a session today');
  const workouts = page.getByRole('button', { name: 'Week workouts', exact: true });
  await workouts.click();
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.locator('.schedule-item').filter({ hasText: 'Tempo ride' })).toContainText(
    '48m recorded · 1h planned',
  );
  await workouts.click();
  const ticks = await page.locator('.volume-tick').allTextContents();
  const entry = page.locator('.volume-week[tabindex="0"]');
  await expect(entry).toHaveCount(1);
  await entry.press('ArrowRight');
  await expect(entry).toContainText('3');
  await expect(entry.locator('svg,i')).toHaveCount(0);
  await expect(page.locator('.volume-pages')).toContainText(firstGroup);
  await entry.press('End');
  await expect(entry).toContainText('18');
  await expect(entry).toBeFocused();
  await expect(page.locator('.volume-tick')).toHaveText(ticks);
  await noOverflow(page);
  expect(writes()).toBe(0);
});

test('a shared phase stops at the next plan while later workouts stay visible', async ({
  page,
}) => {
  const { data, writes } = await preview(page);
  const plan = data.plans[0]!;
  data.plans[2]!.startDate = '2030-10-28';
  data.profile!.weekStartsOnPreference = 'monday';
  const range = { min: 7200, max: 10800 };
  data.periods.push(
    periodSchema.parse({
      id: calendarId(606),
      revision: 1,
      role: 'build',
      name: 'Shared build',
      startDate: '2030-10-21',
      endDate: '2030-11-03',
      weeklyDurationSeconds: { firstWeek: range, lastWeek: range },
    }),
  );
  await page.goto(`/plans?focus=${plan.id}&week=1`);
  const target = page.getByRole('button', { name: /^Target / });
  await expect(target).toBeVisible();
  await page.getByRole('button', { name: 'Next plan week' }).click();
  await expect(page.getByRole('heading', { name: 'Week 2 of 2' })).toBeVisible();
  await expect(page.locator('.week-dates')).not.toContainText('Shared build');
  await expect(target).toHaveCount(0);
  await expect(page.locator('.week-status')).toContainText('0 of 3 complete');
  await openPlanDetails(page, plan.title);
  const week = page.getByRole('button', { name: 'Week 2', exact: true });
  await expect(week).toBeVisible();
  const phase = page.getByRole('group', { name: 'Shared build phase' });
  await expect(phase.getByRole('button', { name: 'Week 1', exact: true })).toBeVisible();
  await expect(phase.getByRole('button', { name: 'Week 2', exact: true })).toHaveCount(0);
  expect(writes()).toBe(0);
});

test('the current week links directly to the workout, targets and selected Calendar dates', async ({
  page,
}) => {
  const { data, writes } = await preview(page);
  const ride = data.workouts.find((w) => w.title === 'Recovery spin')!;
  ride.schedule = { kind: 'plan', planId: calendarId(500), day: 9 };
  ride.durationSeconds = 1800;
  ride.completion = workoutSchema.parse({
    ...ride,
    completion: {
      status: 'completed',
      performedDate: '2030-10-29',
      durationSeconds: 1800,
      activityId: null,
      source: 'manual',
    },
  }).completion;
  const range = { min: 9000, max: 10800 };
  data.periods.push(
    periodSchema.parse({
      focus: 'Build steady aerobic endurance',
      id: calendarId(605),
      revision: 1,
      role: 'build',
      name: 'Endurance',
      startDate: '2030-10-21',
      endDate: '2030-11-03',
      weeklyDurationSeconds: { firstWeek: range, lastWeek: range },
    }),
  );
  // The same calendar target must only appear on an aligned plan week.
  data.profile!.weekStartsOnPreference = 'sunday';
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Week 2 of 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Target / })).toHaveCount(0);
  data.profile!.weekStartsOnPreference = 'monday';
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Week 2 of 2' })).toBeVisible();
  await expect(page.locator('.volume-reading')).toContainText('30m recorded of 2h 40m planned');
  await expect(page.locator('.week-progress > div')).toHaveAttribute('style', /18\.75%/);
  await expect(page.locator('.week-status')).toContainText('1 of 3 complete');
  await expect(page.getByRole('tab', { name: /Overview|Week planner/ })).toHaveCount(0);
  await expect(page.locator('.volume-week[aria-current=date]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page
    .locator('.plan-today')
    .getByRole('button', { name: /Recovery spin/ })
    .click();
  const inspector = page.getByRole('dialog', { name: 'Workout details' });
  await expect(inspector).toContainText('Recovery spin');
  await page.keyboard.press('Escape');
  await expect(inspector).toBeHidden();
  await page.getByRole('button', { name: 'Target 2h 30m–3h' }).click();
  await expect(page.locator('.phase-comparison button[aria-current=true]')).toBeFocused();
  await page
    .locator('.phase-comparison')
    .first()
    .getByRole('button', { name: /^Week 1/ })
    .click();
  await expect(page.getByRole('region', { name: 'Week workouts' })).toBeVisible();
  await expect(page.locator('.plan-today')).not.toContainText('Today');
  await expect(page.locator('.plan-today')).toContainText('Build steady aerobic endurance');
  const calendar = page.getByRole('link', { name: 'Open week in Calendar' });
  await expect(calendar).toHaveAttribute('href', '/calendar?date=2030-10-21');
  await calendar.click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await expect(page.locator('[data-week-start="2030-10-21"]').first()).toBeVisible();
  await page.unrouteAll({ behavior: 'wait' });
  expect(writes()).toBe(0);
});
