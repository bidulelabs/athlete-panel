import { isPluginWrite } from '../support/plugin-write';
import { firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { test, expect, type Page } from '@playwright/test';
import { workoutSchema } from '@athlete-panel/contracts';
import { weeklyFixture } from '../fixtures/weekly';
import { buildDemoPlanWorkouts } from '../../scripts/lib/demo-plan';
import { switchTheme } from './theme';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

async function preview(page: Page, sessionExpires?: string) {
  if (test.info().project.name === 'desktop')
    await page.setViewportSize({ width: 1600, height: 1000 });
  const data = weeklyFixture();
  data.workouts[3] = workoutSchema.parse({
    ...data.workouts[3],
    title: 'Threshold intervals',
    durationSeconds: 4500,
    steps: [
      {
        kind: 'warmup',
        durationSeconds: 900,
        target: { kind: 'heartRateBpm', min: 110, max: 130 },
      },
      {
        kind: 'repeat',
        times: 3,
        steps: [
          {
            kind: 'work',
            durationSeconds: 600,
            target: { kind: 'powerWatts', min: 220, max: 245 },
            notes: 'Keep a smooth cadence.\nEase into each effort.',
          },
          { kind: 'recovery', durationSeconds: 300, target: { kind: 'rpe', min: 2, max: 2 } },
        ],
      },
      {
        kind: 'cooldown',
        distanceMeters: 1609.344,
        target: { kind: 'paceSecondsPerKilometer', min: 300, max: 330 },
      },
    ],
  });
  let writes = 0;
  page.on('request', (request) => {
    if (isPluginWrite(request)) writes++;
  });
  await page.clock.setFixedTime(new Date('2030-01-09T12:00:00Z'));
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), state: data },
      headers: sessionExpires
        ? { ...response.headers(), 'x-athlete-session-expires': sessionExpires }
        : undefined,
    });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await goToCalendarDate(page, '2030-01-07');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  return { data, writes: () => writes };
}

function actions(page: Page) {
  return page.getByRole('dialog', { name: 'More actions', exact: true });
}

async function editFromDetails(page: Page) {
  const panel = actions(page);
  await page
    .getByRole('complementary', { name: 'Workout details' })
    .getByRole('button', { name: 'More actions' })
    .click();
  await panel.getByRole('button', { name: 'Edit workout', exact: true }).click();
}

test('read-only prescription retains repeat structure, all targets, notes and display units', async ({
  page,
}, info) => {
  const { data, writes } = await preview(page);
  const trigger = page.getByRole('button', { name: 'Threshold intervals' });
  await trigger.click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  const prescription = inspector.getByRole('region', { name: 'Workout prescription' });
  if (info.project.name === 'desktop') await expect(page.getByRole('dialog')).toHaveCount(0);
  for (const value of [
    'Warm up',
    '15 min',
    '110–130 bpm',
    'Repeat 3 times',
    '10 min',
    '220–245 W',
    '5 min',
    'RPE 2 / 10',
    '1.609 km',
    '5:00–5:30 / km',
  ]) {
    await expect(prescription).toContainText(value);
  }
  await expect(
    prescription.getByText('Keep a smooth cadence. Ease into each effort.'),
  ).toBeVisible();
  await expect(prescription.getByText('Work', { exact: true })).toHaveCount(1);
  await expect(inspector.getByRole('button', { name: 'Log workout', exact: true })).toBeVisible();

  await inspector.getByRole('button', { name: 'Close workout details' }).click();
  await expect(trigger).toBeFocused();
  data.profile!.units = 'imperial';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  await switchTheme(page, info.project.name, 'light');
  await trigger.click();
  await expect(prescription).toContainText('1.0 mi');
  await expect(prescription).toContainText('8:03–8:51 / mi');

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(writes()).toBe(0);
});

test('WD-01: planned totals match the calendar while steps keep their own units', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.workouts[3] = workoutSchema.parse({
    ...data.workouts[3],
    distanceMeters: 42195,
    steps: [{ kind: 'work', distanceMeters: 402.336 }],
  });
  const card = page.getByRole('button', { name: 'Open Threshold intervals', exact: true });
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  for (const [units, total, step] of [
    ['metric', '42.2 km', '402 m'],
    ['imperial', '26.2 mi', '440 yd'],
  ] as const) {
    data.profile!.units = units;
    await page.reload();
    await expect(card.locator('.calendar-session-planned')).toContainText(total);
    await card.click();
    await expect(inspector.locator('.record-numbers')).toContainText(total);
    await expect(inspector.locator('.record-numbers')).not.toContainText(step);
    await expect(inspector.getByRole('region', { name: 'Workout prescription' })).toContainText(
      step,
    );
    await inspector.getByRole('button', { name: 'Close workout details' }).click();
  }
});

async function intervalPreview(page: Page) {
  const { data, writes } = await preview(page);
  const ride = buildDemoPlanWorkouts().find((item) => item.day === 9)!;
  const plan = data.plans[0]!;
  plan.title = 'Build a steady foundation';
  data.workouts[3] = workoutSchema.parse({
    ...data.workouts[3],
    steps: ride.steps,
    notes: ride.notes,
    distanceMeters: null,
    schedule: { kind: 'plan', planId: plan.id, day: 4 },
  });
  data.workouts[1] = workoutSchema.parse({
    ...data.workouts[1],
    sport: 'swimming',
    title: 'Pool technique',
    durationSeconds: null,
    distanceMeters: 500,
    completion: null,
    notes: 'Use the short pool today.',
    steps: [
      { kind: 'warmup', distanceMeters: 100 },
      {
        kind: 'repeat',
        times: 4,
        steps: [
          { kind: 'work', distanceMeters: 25 },
          { kind: 'recovery', distanceMeters: 50 },
        ],
      },
      { kind: 'cooldown', distanceMeters: 100 },
    ],
  });
  return { data, writes, plan };
}

test('WD-01/04/05/07: the planned effort leads into grouped instructions and a reachable plan', async ({
  page,
}, info) => {
  const { data, writes, plan } = await intervalPreview(page);
  const mobile = info.project.name === 'mobile';
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  const close = inspector.getByRole('button', { name: 'Close workout details' });
  const group = inspector
    .getByRole('region', { name: 'Workout prescription' })
    .getByRole('list')
    .nth(1);
  for (const units of ['metric', 'imperial'] as const) {
    data.profile!.units = units;
    await page.goto('/calendar?date=2030-01-10');
    // Applying the fixture's Monday preference replaces the initial Sunday week and its cards.
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
    const card = page.getByRole('button', { name: 'Threshold intervals' });
    if (mobile) await card.tap();
    else await card.press('Enter');
    await expect(close).toBeFocused();
    await expect(inspector.getByRole('heading', { name: 'Completion' })).toHaveCount(0);
    await expect(inspector.locator('.record-numbers')).toContainText('75 min');
    await expect(group.getByRole('listitem')).toHaveCount(2);
    await expect(group).toContainText('Spin easy and reset breathing.');
    for (const [width, height] of mobile
      ? [
          [320, 640],
          [390, 844],
        ]
      : [
          [1440, 1000],
          [1600, 940],
        ]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('.inspector-frame')).toHaveAttribute(
        'data-overlay',
        String(width < 1536),
      );
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await expect(inspector.getByText('3 × 10 min · 97% FTP', { exact: true })).toBeInViewport({
          ratio: 1,
        });
        await expect(inspector.getByText('Warm up', { exact: true })).toBeInViewport({ ratio: 1 });
        await expect(inspector.getByRole('button', { name: 'Log workout' })).toBeInViewport({
          ratio: 1,
        });
        expect(await inspector.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      }
    }
    const link = inspector.getByRole('link', { name: plan.title, exact: true });
    await link.scrollIntoViewIfNeeded();
    const bounds = (await link.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.width).toBeGreaterThan(220);
    await expect(close).toBeInViewport();
    // Wide Calendar can switch the adjacent panel directly while it is scrolled.
    if (mobile) await close.click();
    await page.getByRole('button', { name: 'Pool technique' }).click();
    await expect(inspector.getByRole('heading', { name: 'Pool technique' })).toBeInViewport({
      ratio: 1,
    });
    await expect(group.getByRole('listitem').first()).toContainText(
      units === 'metric' ? '25 m' : '27.34 yd',
    );
    await expect(group.getByRole('listitem').last()).toContainText(
      units === 'metric' ? '50 m' : '54.68 yd',
    );
    await expect(inspector.getByRole('link')).toHaveCount(0);
    await expect(inspector.locator('.record-numbers')).toContainText(
      units === 'metric' ? '500 m' : '547 yd',
    );
    await expect(inspector).toBeVisible();
    await close.click();
  }
  expect(writes()).toBe(0);
});

test('WD-04: a repeated warm-up leaves the following work group in the summary', async ({
  page,
}, info) => {
  const { data } = await preview(page);
  const ride = data.workouts[3]!;
  data.workouts[3] = workoutSchema.parse({
    ...ride,
    steps: [{ kind: 'repeat', times: 2, steps: [ride.steps[0]] }, ride.steps[1]],
  });
  await page.setViewportSize(
    info.project.name === 'mobile' ? { width: 320, height: 640 } : { width: 1600, height: 940 },
  );
  await page.goto('/calendar?date=2030-01-10');
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  const sheet = page.getByRole('complementary', { name: 'Workout details' });
  await expect(sheet.getByText('3 × 10 min · 220–245 W', { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(sheet.getByText('Repeat 2 times')).toBeVisible();
  await expect(sheet.getByText('Repeat 3 times')).toBeVisible();
});

test('WD-04/05: long instructions, unknown loads and removed exercises preserve history', async ({
  page,
}, info) => {
  const { data, writes } = await preview(page);
  const instructions = 'Lower slowly. Pause before returning to the start. '.repeat(12).trim();
  const title = 'Stability and mobility for the mountains ' + 'A'.repeat(60);
  data.workouts[1] = workoutSchema.parse({
    ...data.workouts[1],
    title,
    durationSeconds: null,
    distanceMeters: null,
    exercises: [{ name: 'Side plank', repetitions: '30 s each side', instructions }],
    completion: {
      ...data.workouts[1]!.completion,
      strengthLoads: { 'slot-2': { exerciseName: 'Former squat', weightKg: 0 } },
    },
  });
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/calendar?date=2030-01-08');
  await page.getByRole('button', { name: title }).click();
  const sheet = page.getByRole('complementary', { name: 'Workout details' });
  await expect(sheet.getByRole('heading', { name: title })).toBeVisible();
  await expect(sheet.getByText('0 of 1 exercises with sets')).toBeVisible();
  const rows = sheet.getByRole('region', { name: 'Strength prescription' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  const first = rows
    .first()
    .getByRole('button', { name: /Side plank/ })
    .first();
  if ((await first.getAttribute('aria-expanded')) === 'false') await first.click();
  await rows.first().getByText('Instructions', { exact: true }).click();
  await expect(rows.first().getByText(instructions)).toBeVisible();
  await expect(rows.first()).not.toContainText('Planned load');
  await expect(rows.first()).toContainText('No sets');
  await expect(rows.last()).toContainText('Former squat');
  await expect(rows.last()).toContainText('No longer prescribed');
  await expect(rows.last()).toContainText('0 kg added');
  expect(await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  expect(writes()).toBe(0);
});

test('overlay contains keyboard focus, closes one layer at a time, and preserves an editor across resizing', async ({
  page,
}, info) => {
  const { writes } = await preview(page);
  const trigger = page.getByRole('button', { name: 'Threshold intervals' });
  await trigger.click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  const close = inspector.getByRole('button', { name: 'Close workout details' });
  await expect(close).toBeFocused();
  if (info.project.name === 'mobile') {
    await expect(page.getByRole('dialog', { name: 'Workout details', exact: true })).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    // The shared Sheet keeps keyboard focus inside the inspector.
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          Boolean(document.activeElement?.closest('.inspector-frame')),
      ),
    ).toBe(true);
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await inspector.getByRole('button', { name: 'Log workout', exact: true }).focus();
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          Boolean(document.activeElement?.closest('.inspector-frame')),
      ),
    ).toBe(true);
    for (const button of [
      close,
      inspector.getByRole('button', { name: 'Log workout', exact: true }),
    ]) {
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await inspector.getByRole('button', { name: 'Log workout', exact: true }).click();
  const completion = page.getByRole('dialog', { name: 'Log completion', exact: true });
  await expect(completion.getByRole('radio', { name: 'Completed', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  if (info.project.name === 'mobile') {
    await expect
      .poll(
        async () =>
          (await completion.getByRole('radio', { name: 'Completed', exact: true }).boundingBox())!
            .height,
      )
      .toBeGreaterThanOrEqual(44);
  }
  await completion.getByRole('radio', { name: 'Partial', exact: true }).click();
  await expect(completion.getByRole('radio', { name: 'Partial', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(completion).not.toBeVisible();
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole('button', { name: 'Log workout', exact: true })).toBeFocused();
  await editFromDetails(page);
  const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
  await editor
    .getByLabel('Workout description')
    .fill('An unsaved draft must survive a viewport change.');
  await page.setViewportSize({ width: info.project.name === 'mobile' ? 1600 : 390, height: 844 });
  await expect(editor.getByLabel('Workout description')).toHaveValue(
    'An unsaved draft must survive a viewport change.',
  );
  expect(await editor.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await expect(editor).not.toBeVisible();
  await expect(inspector).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('.inspector-frame')
        .evaluate((element) => element.getAttribute('data-overlay') === 'true'),
    )
    .toBe(info.project.name === 'desktop');
  // The new layout remounts the inspector after the editor closes.
  await expect(actions(page)).toHaveCount(0);
  await expect(inspector.getByRole('button', { name: 'More actions' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(inspector).not.toBeVisible();
  await expect(trigger).toBeFocused();
  expect(await page.locator('body').evaluate((element) => element.style.overflow)).not.toBe(
    'hidden',
  );
  expect(writes()).toBe(0);
});

test('long details reflow at narrow and landscape widths while close and logging stay reachable', async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== 'mobile',
    'Responsive content check runs once with touch emulation.',
  );
  const { data } = await preview(page);
  data.workouts[3]!.title =
    'A very long session title with an unbroken reference abcdefghijklmnopqrstuvwxyz0123456789';
  data.workouts[3]!.notes = 'Review one interval at a time.\n'.repeat(60);
  await page.reload();
  // The shell can appear while locale/profile initialization is still changing the week.
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  await page.setViewportSize({ width: 320, height: 640 });
  const add = page.getByRole('button', { name: 'Add to 7 Jan', exact: true });
  await expect(add).toBeVisible();
  await expect
    .poll(
      async () => {
        const box = await add.boundingBox();
        return box ? Math.min(box.width, box.height) : 0;
      },
      { message: 'The day-add button must have a visible 44px touch target in both dimensions.' },
    )
    .toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: data.workouts[3]!.title }).tap();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  for (const width of [320, 768, 1024]) {
    await page.setViewportSize({ width, height: width === 768 ? 390 : 640 });
    await inspector.evaluate((e) => {
      e.scrollTop = e.scrollHeight;
    });
    expect(await inspector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(inspector.getByRole('button', { name: 'Close workout details' })).toBeInViewport();
    await expect(
      inspector.getByRole('button', { name: 'Log workout', exact: true }),
    ).toBeInViewport();
  }
  await inspector.getByRole('button', { name: 'Log workout', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: 'Log completion', exact: true })).toBeVisible();
});

test('calendar stays compact on desktop with usable phone cards', async ({ page }, info) => {
  const { writes } = await preview(page);
  await expect(page.getByRole('group', { name: 'Calendar layout' })).toHaveCount(0);
  await expect(page.locator('.calendar-day')).toHaveCount(21);
  const trigger = page.getByRole('button', { name: 'Threshold intervals' });
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  if (info.project.name === 'desktop') {
    await trigger.click();
    for (const width of [1060, 1280, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      const days = page.locator('.calendar-week').first().locator('.calendar-day');
      const first = await days.first().boundingBox();
      const last = await days.last().boundingBox();
      expect(last!.x).toBeGreaterThan(first!.x);
      expect(last!.y).toBeCloseTo(first!.y, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await expect(inspector).toHaveCount(1);
      await expect(page.locator('.calendar-session.selected')).toContainText('Threshold intervals');
      await expect(
        inspector.getByRole('button', { name: 'Log workout', exact: true }),
      ).toBeVisible();
    }
  }
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  if (info.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 740 });
    const card = await trigger.boundingBox();
    expect(card!.width).toBeGreaterThan(200);
    for (const control of [
      page.getByRole('button', { name: 'Add workout', exact: true }),
      page.getByRole('button', { name: 'Add to 7 Jan', exact: true }),
    ]) {
      const box = await control.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await trigger.tap();
    await expect(page.getByRole('dialog', { name: 'Workout details', exact: true })).toHaveCount(1);
    await inspector.getByRole('button', { name: 'Log workout', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Log completion', exact: true })).toBeVisible();
  }
  expect(writes()).toBe(0);
});

test('logging a future workout starts on today and cannot pick a later date', async ({ page }) => {
  await preview(page);
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await expect(inspector.getByText('Log only if performed early.', { exact: false })).toBeVisible();
  await inspector.getByRole('button', { name: 'Log workout', exact: true }).click();
  const completion = page.getByRole('dialog', { name: 'Log completion', exact: true });
  const date = completion.getByLabel('Performed date');
  await expect(date).toHaveValue('2030-01-09');
  await expect(date).toHaveAttribute('max', '2030-01-09');
  await completion.getByRole('radio', { name: 'Skipped', exact: true }).click();
  await expect(date).not.toHaveAttribute('max');
});

test('a save finishing after a week change reloads the new week', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'The phone inspector is modal.');
  await preview(page);
  let releaseSave: () => void = () => undefined;
  const heldSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await heldSave;
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Short easy run' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await inspector.getByRole('button', { name: 'More actions' }).click();
  await actions(page).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Duplicate workout', exact: true })
    .click();
  await actions(page).getByRole('button', { name: 'Done' }).click();
  const nextWeekLoaded = page.waitForResponse((response) =>
    response.url().includes('/api/workspace?from=2030-01-14'),
  );
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await nextWeekLoaded;
  const reload = page.waitForResponse(
    (response) =>
      response.url().includes('/api/workspace?') && response.request().method() === 'GET',
  );
  releaseSave();
  expect(new URL((await reload).url()).searchParams.get('from')).toBe('2030-01-14');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-14');
});

test('imperial edits keep stored distances the owner did not change', async ({ page }) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: Record<string, unknown> }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Short easy run' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await editFromDetails(page);
  await page.getByLabel('Workout title').fill('Short easy run, renamed');
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.values.distanceMeters).toBe(10000);
  await expect(actions(page)).toBeHidden();
  await expect(inspector.getByRole('button', { name: 'More actions' })).toBeFocused();
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.values.distanceMeters).toBe(5000);
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await page.getByLabel('Actual distance · mi').fill('2');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(3);
  await reloaded;
  expect(sent[2]!.values.distanceMeters).toBe(2 * 1609.344);
});

test('imperial edits keep a stored elevation gain the owner did not change', async ({ page }) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  data.workouts.find(
    (workout) => workout.title === 'Short easy run',
  )!.completion!.elevationGainMeters = 600;
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: Record<string, unknown> }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Short easy run' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await expect(inspector.getByText('1,969 ft', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await expect(page.getByLabel('Actual elevation gain · ft')).toHaveValue('1968.504');
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.values.elevationGainMeters).toBe(600);
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await page.getByLabel('Actual elevation gain · ft').fill('2000');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  await reloaded;
  expect(sent[1]!.values.elevationGainMeters).toBe(2000 * 0.3048);
});

test('edits keep stored durations the owner did not change', async ({ page }) => {
  const { data } = await preview(page);
  const run = data.workouts.find((workout) => workout.title === 'Short easy run')!;
  run.durationSeconds = 31;
  run.completion!.durationSeconds = 31;
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: Record<string, unknown> }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Short easy run' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  await editFromDetails(page);
  await page.getByLabel('Workout title').fill('Short easy run, renamed');
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.values.durationSeconds).toBe(31);
  await expect(actions(page)).toBeHidden();
  await expect(inspector.getByRole('button', { name: 'More actions' })).toBeFocused();
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.values.durationSeconds).toBe(31);
  await inspector.getByRole('button', { name: 'Edit completion', exact: true }).click();
  await page.getByLabel('Actual duration · minutes').fill('0.5');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save completion', exact: true }).click();
  await expect.poll(() => sent.length).toBe(3);
  await reloaded;
  expect(sent[2]!.values.durationSeconds).toBe(30);
});

test('a warm-up ends on the lap button in the editor and the details', async ({ page }) => {
  const { data } = await preview(page);
  const sent: { values: { steps: unknown[] } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Add workout', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Add workout' });
  await page.getByLabel('Workout title').fill('Hill repeats');
  await page.getByRole('button', { name: 'Add intervals', exact: true }).click();
  await page.getByRole('button', { name: 'Add interval', exact: true }).click();
  await page.getByRole('button', { name: 'Add interval', exact: true }).click();
  const intervals = editor.locator('.interval-editor-row');
  await intervals.first().getByLabel('Phase').selectOption('warmup');
  await intervals.first().getByLabel('Measure').selectOption('lapButton');
  await expect(intervals.first().getByLabel('Duration · minutes')).toHaveCount(0);
  await intervals.last().getByLabel('Measure').selectOption('lapButton');
  await intervals.last().getByLabel('Measure').selectOption('time');
  await editor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.values.steps).toEqual([
    {
      kind: 'warmup',
      durationSeconds: null,
      distanceMeters: null,
      endsOnLapButton: true,
      target: null,
      notes: '',
    },
    { kind: 'work', durationSeconds: 300, distanceMeters: null, target: null, notes: '' },
  ]);
  data.workouts[3]!.steps[0] = sent[0]!.values.steps[0] as (typeof data.workouts)[3]['steps'][0];
  await page.reload();
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await expect(
    page
      .getByRole('complementary', { name: 'Workout details' })
      .getByRole('region', { name: 'Workout prescription' }),
  ).toContainText('Until lap button');
});

test('a new interval target starts empty and cannot be saved until filled', async ({ page }) => {
  await preview(page);
  const sent: { values: { steps: { target: unknown }[] } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Add workout', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Add workout' });
  await page.getByLabel('Workout title').fill('Tempo run');
  await page.getByRole('button', { name: 'Add intervals', exact: true }).click();
  await page.getByRole('button', { name: 'Add interval', exact: true }).click();
  await page.getByLabel('Effort target').selectOption('paceSecondsPerKilometer');
  await expect(page.getByLabel('Minimum')).toHaveValue('');
  await expect(page.getByLabel('Maximum')).toHaveValue('');
  await editor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(editor).toBeVisible();
  expect(sent).toHaveLength(0);
  await page.getByLabel('Minimum').fill('4:30');
  await page.getByLabel('Maximum').fill('4:45');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await editor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(sent[0]!.values.steps[0]!.target).toEqual({
    kind: 'paceSecondsPerKilometer',
    min: 270,
    max: 285,
  });
});

test('a pace target is typed as minutes and seconds per mile for an athlete using miles', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: { steps: { target: unknown }[] } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Add workout', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Add workout' });
  await page.getByLabel('Workout title').fill('Tempo run');
  await page.getByRole('button', { name: 'Add intervals', exact: true }).click();
  await page.getByRole('button', { name: 'Add interval', exact: true }).click();
  await page.getByLabel('Effort target').selectOption('paceSecondsPerKilometer');
  await expect(page.getByLabel('Effort target')).toContainText('Pace · min/mi');
  const minimum = page.getByLabel('Minimum');
  const maximum = page.getByLabel('Maximum');
  const save = editor.getByRole('button', { name: 'Add workout', exact: true });
  await maximum.fill('8:30');
  for (const hostile of ['', '4:60', '4:5', '0:00', 'five thirty', '9'.repeat(200)]) {
    await minimum.fill(hostile);
    await save.click();
    await expect(editor).toBeVisible();
    expect(await minimum.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
  }
  expect(sent).toHaveLength(0);
  await minimum.fill('8:00');
  await expect(minimum).toHaveValue('8:00');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(sent[0]!.values.steps[0]!.target).toEqual({
    kind: 'paceSecondsPerKilometer',
    min: 480 / 1.609344,
    max: 510 / 1.609344,
  });
});

test('saving a workout keeps a stored pace target the owner did not change', async ({ page }) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: { steps: { steps?: { target: unknown }[] }[] } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await editFromDetails(page);
  await expect(page.getByLabel('Minimum').last()).toHaveValue('8:03');
  await expect(page.getByLabel('Maximum').last()).toHaveValue('8:51');
  await page.getByLabel('Workout title').fill('Threshold intervals, renamed');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(JSON.stringify(sent[0]!.values.steps)).toContain(
    '"target":{"kind":"paceSecondsPerKilometer","min":300,"max":330}',
  );
});

test('saving a workout keeps stored paces that the new field format cannot show', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  const cooldown = data.workouts[3]!.steps[2] as { target: unknown };
  cooldown.target = { kind: 'paceSecondsPerKilometer', min: 0.2, max: 40000 };
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: { steps: unknown } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await editFromDetails(page);
  await expect(page.getByLabel('Minimum').last()).toHaveValue('0:00');
  await expect(page.getByLabel('Maximum').last()).toHaveValue('1072:54');
  await page.getByLabel('Workout title').fill('Threshold intervals, renamed');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(JSON.stringify(sent[0]!.values.steps)).toContain(
    '"target":{"kind":"paceSecondsPerKilometer","min":0.2,"max":40000}',
  );
});

test('deleting an edited pace interval keeps the next interval pace untouched', async ({
  page,
}) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  const workout = data.workouts[3]!;
  workout.steps = [
    {
      kind: 'work',
      durationSeconds: 300,
      target: { kind: 'paceSecondsPerKilometer', min: 300, max: 330 },
      notes: '',
    },
    {
      kind: 'cooldown',
      durationSeconds: 300,
      target: { kind: 'paceSecondsPerKilometer', min: 0.2, max: 40000 },
      notes: '',
    },
  ] as typeof workout.steps;
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: { steps: unknown } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await editFromDetails(page);
  await page.getByLabel('Maximum').first().fill('9:00');
  await page.getByRole('button', { name: 'Remove interval' }).first().click();
  await expect(page.getByLabel('Maximum')).toHaveValue('1072:54');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(JSON.stringify(sent[0]!.values.steps)).toContain(
    '"target":{"kind":"paceSecondsPerKilometer","min":0.2,"max":40000}',
  );
});

test('a minimum typed to look like the maximum stays below it', async ({ page }) => {
  const { data } = await preview(page);
  data.profile!.units = 'imperial';
  const cooldown = data.workouts[3]!.steps[2] as { target: unknown };
  cooldown.target = { kind: 'paceSecondsPerKilometer', min: 290, max: 300 };
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const sent: { values: { steps: unknown } }[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await editFromDetails(page);
  await expect(page.getByLabel('Maximum').last()).toHaveValue('8:03');
  await page.getByLabel('Minimum').last().fill('8:03');
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/workspace?'));
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await reloaded;
  expect(JSON.stringify(sent[0]!.values.steps)).toContain(
    '"target":{"kind":"paceSecondsPerKilometer","min":300,"max":300}',
  );
});

test('a below-minimum interval duration stays below the minimum after collapsing the structure', async ({
  page,
}) => {
  await preview(page);
  const sent: unknown[] = [];
  await page.route('**/api/plugins/training/mutate', async (route) => {
    sent.push(...route.request().postDataJSON().commands);
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  await page.getByRole('button', { name: 'Add workout', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Add workout' });
  await page.getByLabel('Workout title').fill('Tiny interval');
  await page.getByRole('button', { name: 'Add intervals', exact: true }).click();
  await page.getByRole('button', { name: 'Add interval', exact: true }).click();
  await editor.locator('.interval-editor-row').getByLabel('Duration · minutes').fill('0.0099');
  await page.getByRole('button', { name: 'Collapse', exact: true }).click();
  await page.getByRole('button', { name: 'Add intervals', exact: true }).click();
  await expect(editor.locator('.interval-editor-row').getByLabel('Duration · minutes')).toHaveValue(
    '0.0099',
  );
  await editor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(editor).toBeVisible();
  expect(sent).toHaveLength(0);
});

const longWorkoutSteps = [
  { kind: 'warmup', durationSeconds: 900, target: { kind: 'heartRateBpm', min: 110, max: 130 } },
  ...Array.from({ length: 4 }, () => ({
    kind: 'repeat' as const,
    times: 3,
    steps: [
      {
        kind: 'work' as const,
        durationSeconds: 600,
        target: { kind: 'powerWatts' as const, min: 220, max: 245 },
      },
      {
        kind: 'recovery' as const,
        durationSeconds: 300,
        target: { kind: 'rpe' as const, min: 2, max: 2 },
      },
    ],
  })),
  {
    kind: 'cooldown',
    distanceMeters: 1609.344,
    target: { kind: 'paceSecondsPerKilometer', min: 300, max: 330 },
  },
];

async function openWorkoutEditor(page: Page) {
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  await editFromDetails(page);
  const editor = page.getByRole('dialog', { name: 'Edit workout' });
  await expect(editor.getByLabel('Workout title')).toBeVisible();
  return editor;
}

async function openLongWorkoutEditor(page: Page) {
  const { data } = await preview(page);
  const workout = data.workouts.find((candidate) => candidate.title === 'Threshold intervals')!;
  data.workouts[data.workouts.indexOf(workout)] = workoutSchema.parse({
    ...workout,
    steps: longWorkoutSteps,
  });
  await page.reload();
  await expect(page.locator('.page-content')).toBeVisible();
  const editor = await openWorkoutEditor(page);
  expect(await editor.evaluate((node) => node.scrollHeight > node.clientHeight + 400)).toBe(true);
  return editor;
}

test('Save and Cancel stay in view in a long workout editor', async ({ page }) => {
  const editor = await openLongWorkoutEditor(page);
  const save = editor.getByRole('button', { name: 'Save workout', exact: true });
  const cancel = editor.getByRole('button', { name: 'Cancel', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await editor.evaluate((node) => node.scrollTo({ top: node.scrollHeight / 2 }));
  await expect(save).toBeInViewport({ ratio: 1 });
  await editor.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
  await expect(save).toBeInViewport({ ratio: 1 });
});

test('Save stays in view and a focused field is not covered with a short screen', async ({
  page,
}) => {
  const editor = await openLongWorkoutEditor(page);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  const save = editor.getByRole('button', { name: 'Save workout', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  const description = editor.getByLabel('Workout description');
  await description.evaluate((node) => node.scrollIntoView({ block: 'nearest' }));
  await description.focus();
  await expect(save).toBeInViewport({ ratio: 1 });
  const field = (await description.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  expect(field.y + field.height).toBeLessThanOrEqual(saveBox.y);
});

test('a failed save from the top of a long workout editor shows its error and recovery in view', async ({
  page,
}) => {
  const editor = await openLongWorkoutEditor(page);
  await page.route('**/api/plugins/training/mutate', (route) => route.abort());
  await editor.evaluate((node) => node.scrollTo({ top: 0 }));
  const save = editor.getByRole('button', { name: 'Save workout', exact: true });
  await save.click();
  const error = editor.locator('.error-message');
  const reload = error.getByRole('button', { name: 'Reload saved data', exact: true });
  await expect(error).toContainText(
    'The server did not answer, so the change may have been saved.',
  );
  await expect(reload).toBeInViewport({ ratio: 1 });
  const errorBox = (await error.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  expect(errorBox.y + errorBox.height).toBeLessThanOrEqual(saveBox.y);
});

async function tapOutside(page: Page) {
  if (test.info().project.name === 'mobile') await page.touchscreen.tap(4, 4);
  else await page.mouse.click(4, 4);
}

test('WD-03/06: a late save from a dismissed log cannot close a newer draft', async ({ page }) => {
  const { data, writes } = await preview(page);
  await page.getByRole('button', { name: 'Short easy run' }).click();
  const edit = page.getByRole('button', { name: 'Edit completion', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Log completion' });
  const duration = dialog.getByLabel('Actual duration · minutes');
  await edit.click();
  await expect(duration).toHaveValue('30');
  // The dialog blocks Cancel during a write. Lose the response, then let the
  // next real calendar refresh reveal the saved revision after the owner reopens it.
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await expect(duration).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
    await route.abort('timedout');
  });
  await dialog.getByRole('button', { name: 'Save completion' }).click();
  await expect(dialog).toContainText('the change may have been saved');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(edit).toBeFocused();
  await edit.click();
  await duration.fill('45');
  const run = data.workouts.find((workout) => workout.title === 'Short easy run')!;
  run.revision++;
  run.title = 'Short easy run, refreshed';
  const refresh = page.waitForResponse('**/api/workspace?from=2030-01-07&to=2030-01-27');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect((await refresh).ok()).toBe(true);
  await expect(firstCalendarWeek(page)).toContainText(run.title);
  await expect(duration).toHaveValue('45');
  expect(writes()).toBe(1);
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(duration).toHaveValue('45');
  await expect(page.locator('.completion-receipt')).toBeEmpty();
});

test('WD-03/06: an in-flight log resists accidental dismissal and a stale response keeps the draft', async ({
  page,
}) => {
  await preview(page);
  await page.getByRole('button', { name: 'Threshold intervals' }).click();
  const log = page.getByRole('button', { name: 'Log workout', exact: true });
  await log.click();
  const dialog = page.getByRole('dialog', { name: 'Log completion' });
  const duration = dialog.getByLabel('Actual duration · minutes');
  await duration.fill('32');
  await duration.clear();
  await dialog.getByRole('radio', { name: 'Skipped' }).click();
  await dialog.getByRole('radio', { name: 'Completed' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await log.click();
  await duration.click();
  await duration.fill('32');
  await tapOutside(page);
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(duration).toHaveValue('32');
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await pending;
    await route.fulfill({
      status: 409,
      json: { error: { code: 'STALE_REVISION', message: 'Workout changed.' } },
    });
  });
  const submitted = page.waitForRequest('**/api/plugins/training/mutate');
  await dialog.getByRole('button', { name: 'Save completion' }).click();
  try {
    await submitted;
    await page.keyboard.press('Escape');
    await tapOutside(page);
    await expect(dialog).toBeVisible();
    await expect(confirm).toHaveCount(0);
  } finally {
    finish();
  }
  await expect(duration).toBeEditable();
  await expect(duration).toHaveValue('32');
  await dialog.getByRole('button', { name: 'Reload saved data' }).click();
  const review = dialog.getByRole('region', { name: 'Compare changes' });
  await expect(review).toContainText('Your draft · 32m');
  await expect(page.locator('.completion-receipt')).toBeEmpty();
  await page.keyboard.press('Escape');
  await confirm.getByRole('button', { name: 'Discard changes' }).click();
  await expect(log).toBeFocused();
  await expect(page.locator('.completion-receipt')).toBeEmpty();
  for (const name of ['Cancel', 'Close dialog']) {
    await log.click();
    await duration.fill('12');
    await dialog.getByRole('button', { name, exact: true }).click();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(duration).toHaveValue('12');
    await dialog.getByRole('button', { name, exact: true }).click();
    await confirm.getByRole('button', { name: 'Discard changes' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(log).toBeFocused();
  }
});

for (const dismiss of [
  { name: 'Escape', run: (page: Page) => page.keyboard.press('Escape') },
  { name: 'a tap outside', run: tapOutside },
]) {
  test(`${dismiss.name} on a changed workout editor asks first, Cancel keeps the edits and Discard changes closes it`, async ({
    page,
  }) => {
    const { writes } = await preview(page);
    const editor = await openWorkoutEditor(page);
    const title = editor.getByLabel('Workout title');
    await title.fill('Threshold intervals, longer');
    await dismiss.run(page);
    const prompt = page.getByRole('alertdialog');
    await expect(prompt).toContainText('Discard your changes?');
    await prompt.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(prompt).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(title).toHaveValue('Threshold intervals, longer');
    await dismiss.run(page);
    await prompt.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await actions(page).getByRole('button', { name: 'Edit workout', exact: true }).click();
    await expect(editor.getByLabel('Workout title')).toHaveValue('Threshold intervals');
    expect(writes()).toBe(0);
  });
}

test('a workout editor with nothing changed closes at once on Escape and on a tap outside', async ({
  page,
}) => {
  const { writes } = await preview(page);
  const editor = await openWorkoutEditor(page);
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await actions(page).getByRole('button', { name: 'Edit workout', exact: true }).click();
  const title = editor.getByLabel('Workout title');
  await title.fill('Threshold intervals, longer');
  await title.fill('Threshold intervals');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await actions(page).getByRole('button', { name: 'Edit workout', exact: true }).click();
  // The third editor has just mounted. Wait for its input to be focused
  // and actionable before sending a raw touch at the backdrop.
  await expect(title).toBeFocused();
  await title.click({ trial: true });
  await tapOutside(page);
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(writes()).toBe(0);
});

test('a workout editor whose save failed still asks before Escape closes it', async ({ page }) => {
  await preview(page);
  await page.route('**/api/plugins/training/mutate', (route) => route.abort());
  const editor = await openWorkoutEditor(page);
  await editor.getByLabel('Workout title').fill('Threshold intervals, longer');
  await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
  await expect(editor.locator('.error-message')).toBeVisible();
  await page.keyboard.press('Escape');
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText('Discard your changes?');
  await prompt.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor.locator('.error-message')).toBeVisible();
});

test('Escape and a tap outside do nothing while a workout save is in flight', async ({ page }) => {
  await preview(page);
  let releaseSave!: () => void;
  const heldSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await heldSave;
    await route.fulfill({ json: { id: crypto.randomUUID(), changes: [] } });
  });
  const editor = await openWorkoutEditor(page);
  await editor.getByLabel('Workout title').fill('Threshold intervals, longer');
  await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
  await page.keyboard.press('Escape');
  await tapOutside(page);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(editor).toBeVisible();
  releaseSave();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('an unfinished entry in a blank number field counts as a change', async ({ page }) => {
  await preview(page);
  const editor = await openWorkoutEditor(page);
  const elevation = editor.getByLabel(/^Elevation gain/);
  await elevation.focus();
  await page.keyboard.type('e');
  expect(
    await elevation.evaluate((input: HTMLInputElement) => [input.value, input.validity.badInput]),
  ).toEqual(['', true]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toContainText('Discard your changes?');
});

test('a disconnected plan inspector can open drafts but cannot write until reconnecting', async ({
  page,
  context,
}) => {
  const { data, writes } = await preview(page);
  const planId = data.plans[0]!.id;
  data.workouts[3]!.schedule = { kind: 'plan', planId, day: 3 };
  await page.goto(`/plans?plan=${planId}`);
  await page.getByRole('button', { name: 'Open Threshold intervals' }).click();
  const inspector = page.getByRole('complementary', { name: 'Workout details' });
  const button = (name: string) => inspector.getByRole('button', { name, exact: true });
  await expect(button('Complete as planned')).toBeEnabled();
  await context.setOffline(true);
  await expect(button('Complete as planned')).toBeDisabled();
  await expect(button('Log workout')).toBeEnabled();
  await button('More actions').click();
  const panel = actions(page);
  await panel.getByText('Reorder day', { exact: true }).click();
  for (const name of ['Duplicate', 'Move earlier in day', 'Delete workout'])
    await expect(panel.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Link an activity' })).toBeEnabled();
  await actions(page).getByRole('button', { name: 'Edit workout', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout' });
  await expect(editor.getByRole('status')).toContainText('You’re offline');
  const title = editor.getByLabel('Workout title');
  await title.fill('Shorter intervals');
  const save = editor.getByRole('button', { name: 'Save workout', exact: true });
  await expect(save).toBeDisabled();
  await context.setOffline(false);
  await expect(save).toBeEnabled();
  await expect(title).toHaveValue('Shorter intervals');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(button('Complete as planned')).toBeEnabled();
  expect(writes()).toBe(0);
});

test('the discard prompt goes away when the editor is replaced while it is open', async ({
  page,
  context,
}) => {
  await preview(page, '2030-01-09T12:00:04Z');
  const editor = await openWorkoutEditor(page);
  await editor.getByLabel('Workout title').fill('Threshold intervals, longer');
  await context.setOffline(true);
  await expect(editor.getByRole('status')).toContainText('You’re offline');
  await page.keyboard.press('Escape');
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText('Discard your changes?');
  await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
  await expect(prompt).toHaveCount(0);
});

test('a new workout asks before Escape closes it once a title is typed', async ({ page }) => {
  const { writes } = await preview(page);
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  await editor.getByLabel('Workout title').fill('Easy spin');
  await page.keyboard.press('Escape');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  expect(writes()).toBe(0);
});
