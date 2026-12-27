import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import {
  addReference,
  openPreparationSection,
  ownerCommand,
  setNutrition,
  signIn,
  uploadCourse,
} from './race-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const selector = (page: Page) => page.getByRole('combobox', { name: 'Race', exact: true });
async function openCourseAfterSwitch(page: Page, raceId: string) {
  await expect(selector(page)).toHaveValue(raceId);
  await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Course').click();
}

const capture = (page: Page, name: string) =>
  page.screenshot({
    path: `.runtime/browser/races-${name}-${test.info().project.name}.png`,
    scale: 'css',
  });
const date = '2025-03-08';
const created: string[] = [];
async function race(page: Page, base: string, values = {}, plan?: Record<string, unknown>) {
  const id = randomUUID();
  await ownerCommand(page, base, {
    action: 'event.create',
    values: { id, title: 'Summit ' + id.slice(0, 6), date, kind: 'race', ...values },
  });
  created.push(id);
  if (plan)
    await ownerCommand(page, base, { action: 'racePlan.create', values: { eventId: id, ...plan } });
  return id;
}

test.afterEach(async ({ page, baseURL }) => {
  for (const id of created.splice(0))
    await ownerCommand(page, baseURL!, { action: 'event.delete', id, expectedRevision: 1 });
});

for (const theme of ['light', 'dark']) {
  test(`course edits survive tabs, cancelled navigation and a failed save (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const id = await race(page, baseURL!);
    const other = await race(page, baseURL!);
    await page.goto('/races?race=' + id);
    await uploadCourse(page, syntheticGpx());
    await button(page, '4 Rocky').click();
    const sections = page.getByText('Section by section', { exact: true });
    await sections.click();
    const end = page.getByLabel('Section 1 end (km)', { exact: true });
    const original = await end.inputValue();
    await button(page, 'Split section 1').click();
    const split = await end.inputValue();
    expect(split).not.toBe(original);
    const terrain = page.getByRole('combobox', { name: 'Section 1 terrain', exact: true });
    await terrain.selectOption('2');
    await tab(page, 'Race day').click();
    await tab(page, 'Preparation').press('Enter');
    await tab(page, 'Course').click();
    await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'true');
    await expect(terrain).toHaveValue('2');
    await expect(end).toHaveValue(split);
    await selector(page).selectOption(other);
    await button(page, 'Cancel').click();
    await expect(selector(page)).toHaveValue(id);
    await page.getByRole('link', { name: 'Training plans', exact: true }).click();
    await button(page, 'Cancel').click();
    await expect(end).toHaveValue(split);
    await page.route('**/api/plugins/race-analysis/settings', (route) => route.abort(), {
      times: 1,
    });
    await button(page, 'Save terrain').click();
    await expect(button(page, 'Reload saved data')).toBeVisible();
    await expect(terrain).toHaveValue('2');
    await button(page, 'Save terrain').click();
    await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
    await page.reload();
    await sections.click();
    await expect(end).toHaveValue(split);
    await expect(terrain).toHaveValue('2');
    await button(page, '5 Scrambling').click();
    await button(page, 'Discard changes').click();
    await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'true');
    await selector(page).selectOption(other);
    await openCourseAfterSwitch(page, other);
    await expect(button(page, 'Upload GPX')).toBeVisible();
  });

  test(`preparation gets saved before other plan edits, with reachable folds (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    const mobile = info.project.name === 'mobile';
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, theme);
    const id = await race(page, baseURL!, {}, { target: 'Old target' });
    await ownerCommand(page, baseURL!, {
      action: 'raceScenario.create',
      values: {
        id: randomUUID(),
        eventId: id,
        name: 'Rain',
        effortPercent: 4,
        weatherPercent: 0,
        weatherNote: '',
        stops: [],
        basedOn: { courseId: null, stations: [] },
      },
    });
    await page.goto('/races?race=' + id);
    await openPreparationSection(page, 'Scenarios');
    const nutrition = page.locator('.race-fold > summary').filter({ hasText: 'Nutrition' });
    if (mobile) await nutrition.tap();
    else await nutrition.press('Enter');
    await expect(page.getByRole('tablist', { name: 'Nutrition phase' })).toBeInViewport({
      ratio: 1,
    });
    await expect(nutrition).toBeInViewport({ ratio: 1 });
    if (!mobile) await expect(nutrition).toBeFocused();
    await capture(page, 'nutrition-' + theme);
    const briefing = page.getByRole('textbox', { name: 'Briefing', exact: true });
    await briefing.fill('Stay steady');
    await expect(button(page, 'Set targets')).toBeDisabled();
    await openPreparationSection(page, 'Scenarios');
    await expect(page.getByLabel('Rain actions').locator('option[value="Apply"]')).toBeDisabled();
    await expect(button(page, 'Add scenario')).toBeEnabled();
    await tab(page, 'Race day').click();
    for (const action of [
      'Set start and cutoff',
      'Set effort and weather',
      'Add the first station',
      'Add the first item',
    ])
      await expect(button(page, action)).toBeDisabled();
    await button(page, 'Review draft').click();
    await expect(briefing).toHaveValue('Stay steady');
    await expect(page.getByRole('textbox', { name: 'Target', exact: true })).toBeFocused();
    await button(page, 'Save preparation').click();
    await expect(page.getByText('Preparation saved.')).toBeVisible();
    await openPreparationSection(page, 'Nutrition');
    await button(page, 'Set targets').click();
    await page.getByLabel('Carbohydrate · g per hour', { exact: true }).fill('71');
    await button(page, 'Save targets per hour').click();
    await expect(page.getByText('71 g', { exact: true })).toBeVisible();
    await page.reload();
    await expect(briefing).toHaveValue('Stay steady');
    await openPreparationSection(page, 'Nutrition');
    await expect(page.getByText('71 g', { exact: true })).toBeVisible();
    await tab(page, 'Race day').click();
    await expect(button(page, 'Add the first item')).toBeEnabled();
  });

  test(`a past plan can confirm its first course without adding strategy (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const id = await race(
      page,
      baseURL!,
      {},
      theme === 'light'
        ? { target: 'Even pace' }
        : {
            gear: [{ id: randomUUID(), name: 'Lamp', where: '', mandatory: false, packed: false }],
          },
    );
    await page.goto('/races?race=' + id + '&tab=review');
    await expect(page.locator('.race-review-facts')).toContainText('No course');
    await uploadCourse(page, syntheticGpx());
    await tab(page, 'Review').click();
    await expect(page.getByText('Course added after the plan')).toBeVisible();
    await button(page, 'Open Preparation').click();
    await expect(page.locator('.race-review-notice:visible')).toContainText('alpine-trail-42.gpx');
    await capture(page, 'first-course-' + theme);
    await button(page, 'Mark as reviewed').click();
    await expect(button(page, 'Mark as reviewed')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Briefing', exact: true })).toHaveValue('');
    await tab(page, 'Review').click();
    await expect(page.locator('.race-review-facts')).toContainText('alpine-trail-42.gpx');
    await button(page, 'Start the review').click();
    await expect(button(page, 'Edit result')).toBeVisible();
    await uploadCourse(page, syntheticGpx({ km: 25 }), true);
    await tab(page, 'Review').click();
    await expect(page.getByText('Course changed after the race')).toBeVisible();
    await expect(button(page, 'Edit result')).toBeVisible();
  });
}

test('one race switch confirms both drafts and discards them only on approval', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = await race(page, baseURL!);
  const other = await race(page, baseURL!);
  await page.goto('/races?race=' + id);
  await uploadCourse(page, syntheticGpx());
  await button(page, '4 Rocky').click();
  await tab(page, 'Preparation').click();
  const target = page.getByRole('textbox', { name: 'Target', exact: true });
  await target.fill('Finish comfortably');
  await selector(page).selectOption(other);
  await expect(page.getByText(/Discard unsaved course changes and preparation/)).toBeVisible();
  await capture(page, 'discard-drafts');
  await button(page, 'Cancel').click();
  await expect(target).toHaveValue('Finish comfortably');
  await tab(page, 'Course').click();
  await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'true');
  await selector(page).selectOption(other);
  await button(page, 'Discard changes').click();
  await openCourseAfterSwitch(page, other);
  await expect(button(page, 'Upload GPX')).toBeVisible();
  await selector(page).selectOption(id);
  await openCourseAfterSwitch(page, id);
  await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'false');
  await tab(page, 'Preparation').click();
  await expect(target).toHaveValue('');
});

for (const editor of ['terrain', 'preparation']) {
  test(`race selection waits for a pending ${editor} save and recovers after failure`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, 'light');
    const id = await race(page, baseURL!);
    const next = 'Next race ' + randomUUID().slice(0, 6);
    await race(page, baseURL!, {
      date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
      title: next,
    });
    await page.goto('/races?race=' + id);
    const terrain = editor === 'terrain';
    const target = page.getByRole('textbox', { name: 'Target', exact: true });
    if (terrain) {
      await uploadCourse(page, syntheticGpx());
      await button(page, '4 Rocky').click();
    } else {
      await tab(page, 'Preparation').click();
      await target.fill('Easy start');
    }
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      '**/api/plugins/' + (terrain ? 'race-analysis/settings' : 'training/mutate'),
      async (route) => {
        await wait;
        await route.fulfill({ status: 409, json: { error: { message: 'Synthetic refusal' } } });
      },
      { times: 1 },
    );
    try {
      await button(page, 'Save ' + editor).click();
      await expect(selector(page)).toBeDisabled();
      await tab(page, 'Season planner').click();
      const pin = page.locator('.season-mark[role="img"]').first();
      await expect(pin).toHaveAttribute('tabindex', '0');
      await pin.focus();
      await expect(pin).toBeFocused();
      await page.getByRole('button', { name: /^Upcoming / }).click();
      await expect(button(page, next)).toBeDisabled();
      await expect(button(page, 'Add a race')).toBeDisabled();
    } finally {
      release();
    }
    await expect(selector(page)).toBeEnabled();
    await expect(button(page, next)).toBeEnabled();
    await expect(button(page, 'Add a race')).toBeEnabled();
    await tab(page, terrain ? 'Course' : 'Preparation').click();
    if (terrain) await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'true');
    else await expect(target).toHaveValue('Easy start');
  });
}

for (const stale of [false, true]) {
  test(`copying and undoing past efforts keeps a ${stale ? 'stale' : 'current'} terrain revision safe`, async ({
    page,
    baseURL,
    context,
  }) => {
    await signIn(page, 'dark');
    const source = await race(page, baseURL!);
    await addReference(
      page,
      baseURL!,
      source,
      'Trail run',
      syntheticGpx({ count: 60, salt: 'copy' }),
    );
    const id = await race(page, baseURL!);
    const address = '/races?race=' + id;
    await page.goto(address);
    await uploadCourse(page, syntheticGpx());
    await button(page, '4 Rocky').click();
    if (stale) {
      const other = await context.newPage();
      await other.goto(address);
      await button(other, '5 Scrambling').click();
      await button(other, 'Save terrain').click();
      await expect(other.getByText('Changes saved. Estimate updated.')).toBeVisible();
      await other.close();
    }
    await tab(page, 'Preparation').click();
    await button(page, 'Copy from another race').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').selectOption(source);
    await dialog.getByRole('checkbox', { name: /Past efforts used/ }).check();
    await button(page, 'Copy to this race').click();
    await button(page, 'Undo').click();
    await expect(page.getByText('Copy undone.')).toBeVisible();
    await tab(page, 'Course').click();
    await expect(button(page, '4 Rocky')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Save terrain').click();
    if (stale) {
      await expect(button(page, 'Reload saved data')).toBeVisible();
      await button(page, 'Discard changes').click();
    } else await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
    await page.reload();
    await expect(button(page, stale ? '5 Scrambling' : '4 Rocky')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
}

test('race card cannot mark a plan reviewed under a draft and long course names wrap', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = await race(
    page,
    baseURL!,
    {},
    {
      briefing: 'Original',
      gear: [{ id: randomUUID(), name: 'Lamp', where: '', mandatory: false, packed: false }],
    },
  );
  await page.goto('/races?race=' + id);
  await button(page, 'Upload GPX').click();
  const name = 'Ridge'.repeat(36) + '.gpx';
  await page
    .getByLabel('GPX course file', { exact: true })
    .setInputFiles({ name, mimeType: 'application/gpx+xml', buffer: Buffer.from(syntheticGpx()) });
  await button(page, 'Use this course').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await tab(page, 'Preparation').click();
  await page.setViewportSize({ width: 320, height: 800 });
  const notice = page.locator('.race-review-notice:visible');
  await expect(notice).toContainText(name);
  expect(
    await notice.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
    ),
  ).toBe(true);
  const briefing = page.getByRole('textbox', { name: 'Briefing', exact: true });
  await briefing.fill('New strategy');
  await tab(page, 'Race day').click();
  await button(page, 'Print race card').click();
  await expect(notice).toContainText('Save your changes before marking the plan as reviewed.');
  await expect(button(page, 'Mark as reviewed')).toHaveCount(0);
  await tab(page, 'Preparation').click();
  await expect(briefing).toHaveValue('New strategy');
  await button(page, 'Save preparation').click();
  await expect(page.getByText('Preparation saved.')).toBeVisible();
});

test('road destinations copy only a briefing and preserve existing nutrition', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const stamp = randomUUID().slice(0, 6);
  const nutrition = {
    targets: {
      carbohydrateGramsPerHour: 55,
      fluidMillilitresPerHour: null,
      sodiumMilligramsPerHour: null,
    },
    daysBefore: '',
    breakfast: 'Oats',
    recovery: '',
    cues: [],
    schedule: [],
  };
  const source = await race(
    page,
    baseURL!,
    { title: 'Source ' + stamp },
    { briefing: 'Hold the pace', nutrition },
  );
  const foodOnly = await race(page, baseURL!, { title: 'Food ' + stamp }, { nutrition });
  const id = await race(
    page,
    baseURL!,
    { raceType: 'road' },
    { target: 'Steady', nutrition: { ...nutrition, breakfast: 'Toast' } },
  );
  await page.goto('/races?race=' + id);
  await page.route('**/api/plugins/race-analysis/past-efforts-to-copy', (route) => route.abort());
  await button(page, 'Copy from another race').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Copy from').selectOption(source);
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await expect(button(page, 'Copy to this race')).toBeDisabled();
  await expect(dialog.locator('option[value="' + foodOnly + '"]')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: /Briefing/ }).check();
  await capture(page, 'road-copy');
  await button(page, 'Copy to this race').click();
  await expect(page.getByRole('textbox', { name: 'Briefing', exact: true })).toHaveValue(
    'Hold the pace',
  );
  await expect(button(page, 'Undo')).toBeVisible();
  const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
  const { racePlans } = (await response.json()).state;
  expect(racePlans.find((plan: { eventId: string }) => plan.eventId === id)).toMatchObject({
    target: 'Steady',
    nutrition: { breakfast: 'Toast' },
  });
  await button(page, 'Undo').click();
  await expect(page.getByRole('textbox', { name: 'Briefing', exact: true })).toHaveValue('');
});

test('three annual editions have distinct visible and accessible labels and calendar links', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const title = 'Spring relay ' + randomUUID().slice(0, 5);
  const ids = [];
  for (const year of [2023, 2024, 2025])
    ids.push(
      await race(page, baseURL!, {
        title,
        date: year + '-03-08',
        priority: year === 2025 ? 'A' : undefined,
      }),
    );
  await page.goto('/races?race=' + ids[0]);
  for (const [index, id] of ids.entries()) {
    const year = 2023 + index;
    const name = title + ' · 8 Mar ' + year;
    const option = selector(page).getByRole('option', {
      name: name + (year === 2025 ? ' · A · Main goal' : ''),
      exact: true,
    });
    await expect(option).toContainText(name);
    await selector(page).selectOption(id);
    await expect(page.getByRole('link', { name: 'Open calendar', exact: true })).toHaveAttribute(
      'href',
      '/calendar?date=' + year + '-03-08',
    );
  }
});

test('reference guidance agrees with a paused file and a moving time override', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = await race(page, baseURL!);
  await page.goto('/races?race=' + id);
  const evidence = page.locator('.race-evidence');
  await expect(evidence).toContainText('excludes pauses');
  await button(page, 'Add a past effort').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Leave out pauses');
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'run.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx({ km: 12, ascent: 160, seconds: 3600, pauseSeconds: 600 })),
  });
  await button(page, 'Add effort').click();
  await expect(evidence).toContainText('1h 00m');
  await button(page, 'Edit run').click();
  await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('65');
  await button(page, 'Save effort').click();
  await expect(evidence).toContainText('1h 05m');
});

test('Goal and Other saves announce the dated calendar destination without switching races', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const id = await race(page, baseURL!);
  await page.goto('/races?race=' + id);
  for (const kind of ['goal', 'other']) {
    await button(page, 'Add a race').click();
    const dialog = page.getByRole('dialog');
    const title = 'Milestone ' + randomUUID().slice(0, 6);
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByLabel('Date').fill(date);
    await dialog.getByLabel('Event type').selectOption(kind);
    await button(page, 'Add event').click();
    await expect(dialog).toHaveCount(0);
    const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
    const { events } = (await response.json()).state;
    created.push(events.find((item: { title: string }) => item.title === title).id);
    const status = page.locator('[aria-live=polite]').filter({ hasText: title });
    await expect(status).toContainText('8 Mar 2025');
    await expect(status.getByRole('link')).toHaveAttribute('href', '/calendar?date=' + date);
    await expect(selector(page)).toHaveValue(id);
    if (kind === 'goal') await capture(page, 'saved-event');
  }
  await button(page, 'Add a race').click();
  await button(page, 'Cancel').click();
  await expect(page.locator('[aria-live=polite]').filter({ hasText: 'Milestone' })).toHaveCount(0);
});

test('same-day pins retain separate keyboard targets and a shared date', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const day = new Date(Date.now() + 35 * 86400000).toISOString().slice(0, 10);
  const suffix = randomUUID().slice(0, 6);
  const first = await race(page, baseURL!, { date: day, title: 'Main ' + suffix, priority: 'A' });
  await race(page, baseURL!, { date: day, title: 'Warmup ' + suffix });
  await page.goto('/races?race=' + first);
  await tab(page, 'Season planner').click();
  const timeline = page.locator('.season-timeline-track');
  const marks = timeline.getByRole('button', { name: new RegExp(suffix) });
  await expect(marks).toHaveCount(2);
  const [a, b] = await Promise.all([marks.nth(0).boundingBox(), marks.nth(1).boundingBox()]);
  expect(a!.x).toBeCloseTo(b!.x);
  expect(Math.abs(a!.y - b!.y)).toBeGreaterThanOrEqual(22);
  await marks.first().focus();
  await page.keyboard.press('Tab');
  await expect(marks.last()).toBeFocused();
  await capture(page, 'same-day');
  await expect(
    timeline.getByRole('button', { name: new RegExp('Main ' + suffix) }),
  ).toHaveAttribute('data-selected', 'true');
});

test('fueling rows distinguish unknown, zero and fractional servings at narrow widths', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const productId = randomUUID();
  await setNutrition(page, baseURL!, {
    products: [
      {
        id: productId,
        name: 'Orange gel',
        kind: 'gel',
        carbohydrateGrams: 25,
        fluidMillilitres: null,
        sodiumMilligrams: null,
        caffeineMilligrams: null,
        source: 'label',
        tolerance: 'comfortable',
      },
    ],
  });
  const id = await race(
    page,
    baseURL!,
    {},
    {
      nutrition: {
        targets: {
          carbohydrateGramsPerHour: null,
          fluidMillilitresPerHour: null,
          sodiumMilligramsPerHour: null,
        },
        schedule: [{ productId, servings: 1, everyMinutes: 30 }],
        cues: [],
        daysBefore: '',
        breakfast: '',
        recovery: '',
      },
    },
  );
  await page.goto('/races?race=' + id + '&tab=review');
  await button(page, 'Start the review').click();
  const fueling = page.getByRole('region', { name: 'Fueling' });
  const cells = (name: RegExp) => fueling.getByRole('row', { name }).getByRole('cell');
  await expect(fueling.getByRole('columnheader')).toHaveText(['Intake', 'Planned', 'Taken']);
  await expect(cells(/^Orange gel/)).toHaveText(['Unknown', 'Unknown']);
  await expect(cells(/^Carbohydrate/)).toHaveText(['Unknown', '—']);
  for (const [amount, carbohydrates] of [
    ['0', '0 g'],
    ['1.5', '37.5 g'],
  ] as const) {
    await button(page, 'Edit result').click();
    await page.getByRole('spinbutton', { name: 'Orange gel' }).fill(amount);
    await button(page, 'Save result').click();
    await expect(cells(/^Orange gel/)).toHaveText(['Unknown', amount + ' servings']);
    await expect(cells(/^Carbohydrate/)).toHaveText(['Unknown', carbohydrates]);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await fueling.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await fueling.scrollIntoViewIfNeeded();
  await capture(page, 'fueling-320');
  await button(page, 'Edit result').click();
  await page.getByRole('radio', { name: 'Did not start' }).check();
  await button(page, 'Save result').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'A race that did not start has no times, stops or servings.',
  );
  const servings = page.getByRole('spinbutton', { name: 'Orange gel' });
  await expect(servings).toHaveValue('1.5');
  await servings.fill('');
  await button(page, 'Save result').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(fueling).toHaveCount(0);
  await expect(page.getByText('Could not load intake.')).toHaveCount(0);
});
