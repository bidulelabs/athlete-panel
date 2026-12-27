import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { courseRace, syntheticGpx } from '../fixtures/race-analysis';
import {
  addReferences,
  createRace,
  openPreparationSection,
  ownerCommand,
  setNutrition,
  signIn,
  uploadCourse,
} from './race-helpers';

const openNutrition = (page: Page) => openPreparationSection(page, 'Nutrition');
const targetFact = (page: Page, label: string) =>
  page
    .locator('.race-nutrition-targets > div')
    .filter({ has: page.getByText(label, { exact: true }) });
const reviewNotice = (page: Page) =>
  page.getByText(
    'The course or your target changed after this strategy was written. Check that it still holds.',
    { exact: true },
  );

test('race tabs and all four nutrition phases fit without scrolling', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const race = await createRace(page, baseURL!);
  await page.goto(`/races?race=${race}&tab=nutrition`);
  const views = page.getByRole('tablist', { name: 'Race views' });
  const phases = page.getByRole('tablist', { name: 'Nutrition phase' });
  const tabs = phases.getByRole('tab');
  await expect(tabs).toHaveText(['Days before', 'Breakfast', 'During the race', 'Recovery']);
  for (const [width, scale] of [
    [page.viewportSize()!.width, 100],
    [320, 100],
    [320, 200],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size + '%';
    }, scale);
    for (const list of [views, phases]) {
      expect(
        await list.evaluate((el) => ({
          horizontal: el.scrollWidth - el.clientWidth,
          vertical: el.scrollHeight - el.clientHeight,
        })),
      ).toEqual({ horizontal: 0, vertical: 0 });
    }
    const bounds = (await phases.boundingBox())!;
    const rows = new Set<number>();
    for (const tab of await tabs.all()) {
      const box = (await tab.boundingBox())!;
      rows.add(box.y);
      expect(box.x).toBeGreaterThanOrEqual(bounds.x);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      if (width === 320) expect(box.height).toBeGreaterThanOrEqual(44);
    }
    if (width === 320) expect(rows.size).toBe(scale === 200 ? 4 : 2);
  }
  await tabs.first().press('ArrowLeft');
  await expect(tabs.last()).toBeFocused();
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Recovery', exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark']) {
  test(`set nutrition targets and phase texts by keyboard (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    await setNutrition(page, baseURL!, { preferences: 'Vegetarian.\nNo lactose before running.' });
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await page
      .locator('summary')
      .filter({ has: page.locator('.race-fold-title', { hasText: /^Nutrition$/ }) })
      .focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('details.race-fold[open] .race-nutrition')).toBeVisible();
    await expect(page.getByText('Your plan, not a prescription')).toHaveCount(0);
    await expect(
      page.getByText('Targets and quantities are what you agreed and tested.'),
    ).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'During the race', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('No hourly targets yet', { exact: true })).toBeVisible();
    await expect(page.locator('.race-nutrition-targets')).toHaveCount(0);
    await expect(page.locator('.race-nutrition summary:visible')).toContainText(
      'From Settings · Vegetarian.',
    );

    await page.getByRole('button', { name: 'Set targets', exact: true }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Carbohydrate · g per hour', { exact: true }).fill('60');
    await dialog.getByLabel('Fluid · ml per hour', { exact: true }).fill('0');
    await dialog.getByLabel('Carbohydrate · g per hour', { exact: true }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(targetFact(page, 'Carbohydrate')).toContainText('60 g');
    await expect(targetFact(page, 'Fluid')).toContainText('0 ml');
    await expect(targetFact(page, 'Sodium')).toContainText('unknown');

    await page.getByRole('tab', { name: 'During the race', exact: true }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Breakfast', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('Nothing written yet.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit breakfast', exact: true }).click();
    await dialog.getByLabel('What you plan', { exact: true }).fill('04:00 · oats and a banana.');
    await dialog.getByRole('button', { name: 'Save breakfast', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByText('Your preferences', { exact: true }).click();
    await expect(
      page.getByText('Vegetarian. No lactose before running.', { exact: true }),
    ).toBeVisible();

    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);

    await page.reload();
    await openNutrition(page);
    await expect(targetFact(page, 'Carbohydrate')).toContainText('60 g');
    await page.getByRole('tab', { name: 'Breakfast', exact: true }).click();
    await expect(page.getByText('04:00 · oats and a banana.', { exact: true })).toBeVisible();

    await uploadCourse(page, syntheticGpx({ km: 30, salt: 'replacement' }), true);
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await expect(reviewNotice(page)).toBeVisible();
    await page.getByRole('button', { name: 'Mark as reviewed', exact: true }).click();
    await expect(reviewNotice(page)).toHaveCount(0);
  });
}

test('keeps the targets draft when the plan changed elsewhere, then saves it after a reload', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { preferences: '' });
  const raceId = await createRace(page, baseURL!);
  const racePlanId = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: { id: racePlanId, eventId: raceId, target: 'Finish comfortably' },
  });
  await page.goto(`/races?race=${raceId}`);
  await openNutrition(page);
  await page.getByText('Your preferences', { exact: true }).click();
  await expect(page.getByText('No preferences in Settings yet.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Set targets', exact: true }).click();
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision: 1,
    values: { startTime: '06:30' },
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Sodium · mg per hour', { exact: true }).fill('500');
  await dialog.getByRole('button', { name: 'Save targets per hour', exact: true }).click();
  await expect(dialog.getByText(/Use Reload saved data to review the saved version/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(
    dialog.getByText('Saved data reloaded. Review it before saving again.', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel('Sodium · mg per hour', { exact: true })).toHaveValue('500');
  await dialog.getByRole('button', { name: 'Save targets per hour', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(targetFact(page, 'Sodium')).toContainText('500 mg');
  await page.getByRole('tab', { name: 'Race day', exact: true }).click();
  await expect(page.locator('.race-day-start')).toContainText('Start 06:30');
});

const savedRacePlans = async (page: Page) =>
  (await (await page.request.get('/api/workspace?from=2030-01-01&to=2030-01-07')).json()).state
    .racePlans;

for (const theme of ['light', 'dark']) {
  test(`start the targets from what Settings holds (${theme})`, async ({ page, baseURL }) => {
    await signIn(page, theme);
    await setNutrition(page, baseURL!, {
      usualPerHour: { carbohydrateGrams: 40, fluidMillilitres: null, sodiumMilligrams: 0 },
      goalPerHour: { carbohydrateGrams: 70, fluidMillilitres: 600, sodiumMilligrams: null },
    });
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await openNutrition(page);
    await expect(
      page.getByText('Set targets can start from what you take now or what you aim for.'),
    ).toBeVisible();
    expect(
      (await savedRacePlans(page)).filter((plan: { eventId: string }) => plan.eventId === raceId),
    ).toEqual([]);

    await page.getByRole('button', { name: 'Set targets', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Use what I take now', exact: true }).click();
    await expect(dialog.getByLabel('Carbohydrate · g per hour', { exact: true })).toHaveValue('40');
    await expect(dialog.getByLabel('Fluid · ml per hour', { exact: true })).toHaveValue('');
    await expect(dialog.getByLabel('Sodium · mg per hour', { exact: true })).toHaveValue('0');
    await dialog.getByRole('button', { name: 'Save targets per hour', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(targetFact(page, 'Carbohydrate')).toContainText('40 g');
    await expect(targetFact(page, 'Carbohydrate')).toContainText(
      'You take 40 g now · you aim for 70 g, 43% below your aim',
    );
    await expect(targetFact(page, 'Fluid')).toContainText('unknown');
    await expect(targetFact(page, 'Fluid')).toContainText('You aim for 600 ml');
    await expect(targetFact(page, 'Sodium')).toContainText('You take 0 mg now');

    await page.getByRole('button', { name: 'Edit targets', exact: true }).click();
    await dialog.getByRole('button', { name: 'Use what I aim for', exact: true }).click();
    await expect(dialog.getByLabel('Carbohydrate · g per hour', { exact: true })).toHaveValue('70');
    await expect(dialog.getByLabel('Fluid · ml per hour', { exact: true })).toHaveValue('600');
    await expect(dialog.getByLabel('Sodium · mg per hour', { exact: true })).toHaveValue('0');
    await dialog.getByLabel('Fluid · ml per hour', { exact: true }).fill('550');
    await dialog.getByLabel('Fluid · ml per hour', { exact: true }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(targetFact(page, 'Carbohydrate')).toContainText('70 g');
    await expect(targetFact(page, 'Fluid')).toContainText('550 ml');
    const plan = (await savedRacePlans(page)).find(
      (candidate: { eventId: string }) => candidate.eventId === raceId,
    );
    expect(plan.nutrition.targets).toEqual({
      carbohydrateGramsPerHour: 70,
      fluidMillilitresPerHour: 550,
      sodiumMilligramsPerHour: 0,
    });
  });
}

test('without amounts in Settings the targets offer no starting point and point to Settings', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, {});
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openNutrition(page);
  await expect(
    page.getByText(/to say what you take now and what you aim for, and start from it\./),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Targets per hour', exact: true })
      .getByRole('link', { name: 'Open Nutrition settings', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Set targets', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Carbohydrate · g per hour', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Use what I/ })).toHaveCount(0);
});

const product = (name: string, values: Record<string, unknown>) => ({
  id: randomUUID(),
  name,
  kind: 'gel',
  carbohydrateGrams: null,
  fluidMillilitres: null,
  sodiumMilligrams: null,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'untested',
  ...values,
});
const scheduleRows = (page: Page) => page.locator('.race-nutrition-schedule tbody tr');

for (const theme of ['light', 'dark']) {
  test(`plan products and cues during the race by keyboard (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const gel = product('Citrus gel', {
      carbohydrateGrams: 25,
      sodiumMilligrams: 50,
      tolerance: 'comfortable',
    });
    const crackers = product('Salted crackers', { kind: 'food', sodiumMilligrams: 300 });
    await setNutrition(page, baseURL!, { products: [gel, crackers] });
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await addReferences(page, baseURL!, raceId);
    await page.reload();
    await openNutrition(page);
    await expect(
      page.getByText('Nothing planned during the race yet.', { exact: true }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Set targets', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Carbohydrate · g per hour', { exact: true }).fill('60');
    await dialog.getByLabel('Sodium · mg per hour', { exact: true }).fill('500');
    await dialog.getByLabel('Carbohydrate · g per hour', { exact: true }).press('Enter');
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit plan', exact: true }).focus();
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Add product', exact: true }).click();
    await dialog.getByRole('button', { name: 'Add product', exact: true }).click();
    const second = dialog.getByRole('group', { name: 'Product 2', exact: true });
    await second.getByRole('combobox').selectOption({ label: 'Salted crackers' });
    await second.getByLabel('Every (minutes)', { exact: true }).fill('60');
    await dialog.getByRole('button', { name: 'Add cue', exact: true }).click();
    await expect(dialog.getByLabel('When', { exact: true })).toBeFocused();
    await dialog.getByLabel('When', { exact: true }).fill('Long climbs');
    await dialog.getByLabel('What to do', { exact: true }).fill('Eat on the gentler approach');
    await dialog.getByLabel('What to do', { exact: true }).press('Enter');
    await expect(dialog).toHaveCount(0);

    await expect(scheduleRows(page)).toHaveCount(3);
    await expect(scheduleRows(page).nth(0)).toContainText('Every 30 min');
    await expect(scheduleRows(page).nth(0)).toHaveText(
      'Every 30 min1 × Citrus gel25 g carbohydrate · 50 mg sodiumComfortable',
    );
    await expect(scheduleRows(page).nth(1)).toHaveText(
      'Every hour1 × Salted crackers300 mg sodiumNot tested',
    );
    await expect(scheduleRows(page).nth(2)).toHaveText('Long climbsEat on the gentler approach');
    await expect(page.getByRole('status').filter({ hasText: 'Not counted' })).toHaveText(
      'Not counted in the hourly totalsCitrus gel (no fluid value), Salted crackers (no carbohydrate or fluid value). Add the label values in Settings to count them.',
    );
    await expect(targetFact(page, 'Carbohydrate')).toContainText(
      '60 gper hour moving, planned 50 g, 17% below',
    );
    await expect(targetFact(page, 'Fluid')).toContainText('unknownper hour, planned unknown');
    await expect(targetFact(page, 'Sodium')).toContainText(
      '500 mgper hour, planned 400 mg, 20% below',
    );
    await expect(page.locator('.race-nutrition-total')).toHaveText(
      /^About \d+ g carbohydrate over \d+h \d\dm moving\.$/,
    );

    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);

    await setNutrition(page, baseURL!, { products: [gel] });
    await page.reload();
    await openNutrition(page);
    await expect(
      page.getByText('A product of this plan was removed from Settings', { exact: true }),
    ).toBeVisible();
    await expect(scheduleRows(page).nth(1)).toHaveText('Every hour1 × Removed product');
    await expect(targetFact(page, 'Sodium')).toContainText('planned 100 mg, 80% below');
    await page.getByRole('button', { name: 'Edit plan', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove product 2', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Add product', exact: true })).toBeFocused();
    await dialog.getByRole('button', { name: 'Save schedule and cues', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(scheduleRows(page)).toHaveCount(2);
    await expect(
      page.getByText('A product of this plan was removed from Settings', { exact: true }),
    ).toHaveCount(0);
  });
}

test('points to Settings when the profile has no product', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { products: [] });
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openNutrition(page);
  await expect(page.getByRole('heading', { name: 'Add the products you use' })).toBeVisible();
  await expect(
    page.getByText('Add products to During the race first.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Log a fueling rehearsal', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Edit plan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText('Add products in Settings, then Nutrition, to plan them here.', {
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Add cue', exact: true }).click();
  await dialog.getByLabel('When', { exact: true }).fill('At stations');
  const whatToDo = dialog.getByLabel('What to do', { exact: true });
  await dialog.getByRole('button', { name: 'Save schedule and cues', exact: true }).click();
  expect(await whatToDo.evaluate((field: HTMLInputElement) => field.validity.valueMissing)).toBe(
    true,
  );
  await whatToDo.fill('   ');
  await dialog.getByRole('button', { name: 'Save schedule and cues', exact: true }).click();
  expect(await whatToDo.evaluate((field: HTMLInputElement) => field.validity.patternMismatch)).toBe(
    true,
  );
  await expect(dialog).toBeVisible();
  await whatToDo.fill('Station food replaces a planned gel');
  await dialog.getByRole('button', { name: 'Save schedule and cues', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText('Station food replaces a planned gel', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.race-nutrition-total')).toHaveCount(0);
});

async function createCompletedSession(page: Page, baseURL: string, title: string) {
  const id = randomUUID();
  const date = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: { id, title, sport: 'running', schedule: { kind: 'independent', date } },
  });
  await ownerCommand(page, baseURL, {
    action: 'workout.complete',
    id,
    expectedRevision: 1,
    values: {
      status: 'completed',
      performedDate: date,
      durationSeconds: 9600,
      distanceMeters: 18000,
    },
  });
  return id;
}
function readRaceCalendar(page: Page) {
  const { date } = courseRace();
  return page.request.get(`/api/workspace?from=${date}&to=${date}`);
}
const rehearsalRows = (page: Page) => page.locator('.fuel-detail, .race-rehearsals tbody tr');

for (const theme of ['light', 'dark']) {
  test(`log, edit and delete a fueling rehearsal by keyboard (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const gel = product('Citrus gel', { carbohydrateGrams: 30, tolerance: 'comfortable' });
    const drink = product('Drink mix', { kind: 'drink', fluidMillilitres: 250 });
    await setNutrition(page, baseURL!, { products: [gel, drink] });
    const raceId = await createRace(page, baseURL!);
    await ownerCommand(page, baseURL!, {
      action: 'racePlan.create',
      values: {
        eventId: raceId,
        nutrition: {
          targets: {
            carbohydrateGramsPerHour: null,
            fluidMillilitresPerHour: null,
            sodiumMilligramsPerHour: null,
          },
          schedule: [
            { productId: gel.id, servings: 1, everyMinutes: 60 },
            { productId: drink.id, servings: 1, everyMinutes: 30 },
          ],
          cues: [],
          daysBefore: '',
          breakfast: '',
          recovery: '',
        },
      },
    });
    const title = `Long trail ${randomUUID().slice(0, 8)}`;
    const workoutId = await createCompletedSession(page, baseURL!, title);
    await page.goto(`/races?race=${raceId}`);
    await openNutrition(page);
    await expect(page.getByText('No fueling rehearsal logged yet.', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Log a fueling rehearsal', exact: true }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByText('For Alpine Trail 42. Your recorded activity stays as imported.', {
        exact: true,
      }),
    ).toBeVisible();
    const session = await dialog.locator('option', { hasText: title }).getAttribute('value');
    await dialog.getByRole('combobox', { name: 'Completed session' }).selectOption(session!);
    await expect(dialog.getByRole('row', { name: /^Citrus gel (Planned )?2\b/ })).toBeVisible();
    await expect(dialog.getByRole('row', { name: /^Drink mix (Planned )?5\b/ })).toBeVisible();
    await expect(
      dialog.getByRole('row', { name: /^Plain water (Planned )?Not planned\b/ }),
    ).toBeVisible();
    await dialog.getByLabel('Citrus gel servings taken', { exact: true }).fill('3');
    await dialog.getByLabel('Drink mix servings taken', { exact: true }).fill('4');
    const water = dialog.getByLabel('Plain water taken in millilitres', { exact: true });
    await dialog.getByRole('button', { name: 'Log rehearsal', exact: true }).click();
    expect(await water.evaluate((field: HTMLInputElement) => field.validity.valueMissing)).toBe(
      true,
    );
    await expect(
      dialog.getByText('Enter what you took, 0 if none.', { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText(/^Taken: /)).toHaveCount(0);
    await water.fill('500');
    await expect(dialog.getByText(/^Taken: /)).toHaveText(
      'Taken: carbohydrate unknown · fluid unknown. Left out for an unknown carbohydrate value: Drink mix.',
    );
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);
    await dialog
      .getByRole('combobox', { name: 'Stomach' })
      .selectOption({ label: 'Mild discomfort' });
    await dialog.getByRole('textbox', { name: 'Conditions' }).fill('14 °C, dry');
    await dialog
      .getByRole('textbox', { name: 'What would you keep or change?' })
      .fill('Less sweet after 2 hours.');
    await dialog.getByRole('textbox', { name: 'Conditions' }).press('Enter');
    await expect(dialog).toHaveCount(0);

    await expect(rehearsalRows(page)).toHaveCount(1);
    await expect(page.getByLabel('Intake session')).toContainText(title);
    await expect(rehearsalRows(page)).toContainText('2h 40m');
    await expect(rehearsalRows(page)).toContainText('14 °C, dry');
    await expect(page.locator('.fuel-intake')).toContainText('Incomplete');
    await expect(rehearsalRows(page).locator('.race-rehearsal-lesson')).toHaveText(
      'Less sweet after 2 hours.',
    );
    await expect(rehearsalRows(page).locator('.badge.tolerance-mild')).toHaveText(
      'Mild discomfort',
    );
    const edit = page.getByRole('button', {
      name: `Edit fueling rehearsal of ${title}`,
      exact: true,
    });
    if (viewport.width < 760) expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);

    await edit.click();
    await expect(dialog.getByRole('combobox', { name: 'Completed session' })).toBeDisabled();
    await expect(dialog.getByLabel('Citrus gel servings taken', { exact: true })).toHaveValue('3');
    const workspace = await readRaceCalendar(page);
    const loggedRehearsal = (await workspace.json()).state.rehearsals.find(
      (rehearsal: { workoutId: string }) => rehearsal.workoutId === workoutId,
    );
    await ownerCommand(page, baseURL!, {
      action: 'rehearsal.update',
      id: loggedRehearsal.id,
      expectedRevision: 1,
      values: {
        conditions: '9 °C, wet',
        items: loggedRehearsal.items.map((item: { productName: string }) =>
          item.productName === 'Drink mix' ? { ...item, takenServings: 5 } : item,
        ),
      },
    });
    await dialog.getByLabel('Citrus gel servings taken', { exact: true }).fill('4');
    await dialog
      .getByRole('textbox', { name: 'What would you keep or change?' })
      .fill('Same gels next time.');
    await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
    await expect(
      dialog.getByText(/Use Reload saved data to review the saved version/),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
    await expect(
      dialog.getByText('Saved data reloaded. Review it before saving again.', { exact: true }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rehearsalRows(page)).toContainText('Same gels next time.');
    await expect(rehearsalRows(page)).toContainText('9 °C, wet');
    await expect(rehearsalRows(page)).not.toContainText('14 °C, dry');
    const saved = await readRaceCalendar(page);
    const takenServings = (await saved.json()).state.rehearsals
      .find((rehearsal: { workoutId: string }) => rehearsal.workoutId === workoutId)
      .items.map((item: { takenServings: number }) => item.takenServings);
    expect(takenServings).toEqual([4, 5]);

    await ownerCommand(page, baseURL!, {
      action: 'workout.clearCompletion',
      id: workoutId,
      expectedRevision: 2,
    });
    await page.reload();
    await openNutrition(page);
    await expect(rehearsalRows(page)).toContainText('Session no longer marked completed');
    await expect(rehearsalRows(page)).toContainText('No date');

    await page
      .getByRole('button', { name: `Edit fueling rehearsal of ${title}`, exact: true })
      .click();
    await dialog.getByRole('button', { name: 'Delete rehearsal', exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Delete rehearsal', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rehearsalRows(page)).toHaveCount(0);
  });
}

async function logRehearsalOfProducts(
  page: Page,
  baseURL: string,
  rows: { name: string; carbohydrateGrams: number; takenServings: number }[],
) {
  const products = rows.map((row) =>
    product(row.name, { carbohydrateGrams: row.carbohydrateGrams }),
  );
  await setNutrition(page, baseURL, { products });
  const raceId = await createRace(page, baseURL);
  await ownerCommand(page, baseURL, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      nutrition: {
        targets: {
          carbohydrateGramsPerHour: null,
          fluidMillilitresPerHour: null,
          sodiumMilligramsPerHour: null,
        },
        schedule: products.map((item) => ({ productId: item.id, servings: 1, everyMinutes: 60 })),
        cues: [],
        daysBefore: '',
        breakfast: '',
        recovery: '',
      },
    },
  });
  const title = `Long trail ${randomUUID().slice(0, 8)}`;
  const workoutId = await createCompletedSession(page, baseURL, title);
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'rehearsal.create',
    values: {
      id,
      eventId: raceId,
      workoutId,
      items: rows.map((row) => ({
        productName: row.name,
        carbohydrateGrams: row.carbohydrateGrams,
        fluidMillilitres: null,
        plannedServings: 2,
        takenServings: row.takenServings,
      })),
      extraFluidMillilitres: 0,
      stomach: 'comfortable',
      conditions: '',
      lesson: '',
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await openNutrition(page);
  await page.getByRole('button', { name: `Edit fueling rehearsal of ${title}` }).click();
  return { id, workoutId };
}
const savedTakenServings = async (page: Page, workoutId: string) =>
  (await (await readRaceCalendar(page)).json()).state.rehearsals
    .find((rehearsal: { workoutId: string }) => rehearsal.workoutId === workoutId)
    .items.map((item: { takenServings: number }) => item.takenServings);

test('edits one of two products with the same name without changing the other', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const name = `Orchard gel ${randomUUID().slice(0, 8)}`;
  const { workoutId } = await logRehearsalOfProducts(page, baseURL!, [
    { name, carbohydrateGrams: 25, takenServings: 3 },
    { name, carbohydrateGrams: 40, takenServings: 7 },
  ]);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(`${name} servings taken`, { exact: true }).first().fill('4');
  await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedTakenServings(page, workoutId)).toEqual([4, 7]);
});

test('keeps a row removed elsewhere removed when only the lesson changes', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const { id, workoutId } = await logRehearsalOfProducts(page, baseURL!, [
    { name: `Citrus gel ${suffix}`, carbohydrateGrams: 30, takenServings: 3 },
    { name: `Drink mix ${suffix}`, carbohydrateGrams: 15, takenServings: 4 },
  ]);
  const dialog = page.getByRole('dialog');
  const stored = (await (await readRaceCalendar(page)).json()).state.rehearsals.find(
    (rehearsal: { id: string }) => rehearsal.id === id,
  );
  await ownerCommand(page, baseURL!, {
    action: 'rehearsal.update',
    id,
    expectedRevision: stored.revision,
    values: { items: [stored.items[0]] },
  });
  await dialog.getByRole('textbox', { name: 'What would you keep or change?' }).fill('Same gels.');
  await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(
    dialog.getByText('Saved data reloaded. Review it before saving again.', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedTakenServings(page, workoutId)).toEqual([3]);
});

test('refuses to save an edited row when the products changed elsewhere', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const { id, workoutId } = await logRehearsalOfProducts(page, baseURL!, [
    { name: `Citrus gel ${suffix}`, carbohydrateGrams: 30, takenServings: 3 },
    { name: `Drink mix ${suffix}`, carbohydrateGrams: 15, takenServings: 4 },
  ]);
  const dialog = page.getByRole('dialog');
  const stored = (await (await readRaceCalendar(page)).json()).state.rehearsals.find(
    (rehearsal: { id: string }) => rehearsal.id === id,
  );
  await ownerCommand(page, baseURL!, {
    action: 'rehearsal.update',
    id,
    expectedRevision: stored.revision,
    values: { items: [stored.items[0]] },
  });
  await dialog.getByLabel(`Citrus gel ${suffix} servings taken`, { exact: true }).fill('4');
  await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(
    dialog.getByText('Saved data reloaded. Review it before saving again.', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Save rehearsal', exact: true }).click();
  await expect(
    dialog.getByText(
      'The products of this rehearsal changed elsewhere. Close and reopen it to edit servings.',
      { exact: true },
    ),
  ).toBeVisible();
  expect(await savedTakenServings(page, workoutId)).toEqual([3]);
});
