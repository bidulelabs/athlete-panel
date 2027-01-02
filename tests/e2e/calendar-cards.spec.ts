import { openMeasurements, done } from './record-details';
import { isPluginWrite } from '../support/plugin-write';
import { firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { calendarFixture } from '../fixtures/calendar';
import { switchTheme } from './theme';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');
async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
async function preview(page: Page) {
  const fixture = calendarFixture();
  let mutations = 0;
  page.on('request', (request) => {
    if (isPluginWrite(request)) mutations++;
  });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    await route.fulfill({ response, json: { ...envelope, state: fixture } });
  });
  await login(page);
  await goToCalendarDate(page, '2030-01-06');
  await expect(page.locator('[data-date="2030-01-06"]')).toBeVisible();
  return { fixture, mutations: () => mutations };
}
const dialog = (page: Page) => page.getByRole('dialog').last();
const metric = (page: Page, name: string) =>
  dialog(page)
    .locator('dl > div')
    .filter({ has: page.locator('dt').filter({ hasText: new RegExp(`^${name}$`) }) });
async function close(page: Page) {
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog(page)).not.toBeVisible();
}

test('sleep cards show complete, incomplete and score-only data with accessible details', async ({
  page,
}, info) => {
  const previewState = await preview(page);
  const sleep = page
    .locator('[data-date="2030-01-06"]')
    .getByRole('button', { name: /Open sleep details/ });
  await expect(sleep).toContainText('8h sleep');
  await expect(sleep).toContainText('87 / 100');
  await expect(sleep).toContainText('HRV 58 ms');
  await sleep.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { name: 'Sleep summary' })).toBeVisible();
  await expect(metric(page, 'Deep')).toContainText('1h 30m');
  await expect(metric(page, 'Light')).toContainText('5h');
  await expect(metric(page, 'REM')).toContainText('1h 30m');
  await expect(metric(page, 'Awake')).toContainText('30m');
  await expect(metric(page, 'Overnight HRV')).toContainText('58 ms');
  await expect(dialog(page).getByRole('img')).toHaveAttribute(
    'aria-label',
    /Deep:.*18%.*Light:.*59%.*Awake:.*6%/,
  );

  await page.keyboard.press('Escape');
  await expect(dialog(page)).not.toBeVisible();
  await expect(sleep).toBeFocused();

  await switchTheme(page, info.project.name, 'light');
  await sleep.click();

  const box = await dialog(page).boundingBox();
  expect(box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  await close(page);

  await page
    .locator('[data-date="2030-01-07"]')
    .getByRole('button', { name: /Open sleep details/ })
    .click();
  await expect(metric(page, 'Deep')).toContainText('0m');
  await expect(metric(page, 'Light')).toContainText('Unavailable');
  await expect(
    dialog(page).getByText('Stage data is incomplete. Percentages are unavailable.'),
  ).toBeVisible();
  await expect(dialog(page).getByRole('img')).toHaveCount(0);
  await close(page);
  await page
    .locator('[data-date="2030-01-08"]')
    .getByRole('button', { name: /Open sleep details/ })
    .click();
  await expect(dialog(page).locator('.sleep-detail-score')).toContainText('0 / 100');
  await expect(dialog(page).getByText('Stage data unavailable for this night.')).toBeVisible();
  await close(page);
  await expect(
    page.locator('[data-date="2030-01-09"]').getByRole('button', { name: /Open sleep details/ }),
  ).toHaveCount(0);
  expect(previewState.mutations()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('notes, events and dated constraints open full details under either week start', async ({
  page,
}) => {
  // At this instant it is 10 January in Paris and 9 January in Los Angeles.
  await page.clock.setFixedTime(new Date('2030-01-09T23:30:00Z'));
  const { fixture, mutations } = await preview(page);
  const course = dialog(page).getByRole('region', { name: 'Course analysis' });
  await page.getByRole('button', { name: 'Open note Travel day', exact: true }).click();
  await expect(dialog(page).locator('.ui-markdown')).toHaveText(fixture.notes[0].body);
  await expect(course).toHaveCount(0);
  await expect(dialog(page).locator('b')).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await close(page);
  await page.getByRole('button', { name: 'Open note Protect the easy day', exact: true }).click();
  await expect(metric(page, 'Training plan')).toContainText('Winter base · Day 2');
  await close(page);
  await page.getByRole('button', { name: 'Open event Coastal 10 km', exact: true }).click();
  await expect(metric(page, 'Event type')).toContainText('Race');
  await expect(course.getByRole('heading', { name: 'Course analysis' })).toBeVisible();
  await expect(course.getByRole('link', { name: 'Open course analysis' })).toHaveAttribute(
    'href',
    `/races?race=${fixture.events[0].id}`,
  );
  await expect(dialog(page).locator('.ui-markdown')).toHaveText(fixture.events[0].notes);
  await close(page);
  const knee = page.getByRole('button', { name: 'Open injury Left knee', exact: true });
  await expect(knee).toHaveCount(4);
  await page
    .locator('[data-date="2030-01-08"]')
    .getByRole('button', { name: 'Open injury Left knee', exact: true })
    .click();
  await expect(metric(page, 'Severity')).toContainText('Moderate');
  await expect(course).toHaveCount(0);
  await expect(metric(page, 'Active through')).toContainText('8 January 2030');
  await expect(dialog(page).getByText('Stop if pain increases.')).toBeVisible();
  await close(page);
  await expect(
    page
      .locator('[data-date="2030-01-09"]')
      .getByRole('button', { name: 'Open injury Left knee', exact: true }),
  ).toHaveCount(0);
  const shoulder = (date: string) =>
    page
      .locator(`[data-date="${date}"]`)
      .getByRole('button', { name: 'Open injury Right shoulder', exact: true });
  await shoulder('2030-01-10').click();
  await expect(metric(page, 'Active through')).toContainText('Ongoing · shown through today');
  await close(page);
  await expect(shoulder('2030-01-11')).toHaveCount(0);
  fixture.profile!.weekStartsOnPreference = 'sunday';
  fixture.profile!.timezone = 'America/Los_Angeles';
  await page.reload();
  await goToCalendarDate(page, '2030-01-06');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-06');
  await expect(shoulder('2030-01-09')).toBeVisible();
  await expect(shoulder('2030-01-10')).toHaveCount(0);
  await expect(
    page
      .locator('[data-date="2030-01-06"]')
      .getByRole('button', { name: 'Open note Travel day', exact: true }),
  ).toBeVisible();
  expect(mutations()).toBe(0);
});

test('activity details preserve recorded dates, units and links without navigating away', async ({
  page,
}) => {
  const { fixture, mutations } = await preview(page);
  await page.getByRole('button', { name: 'Open activity River path run', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(dialog(page).locator('.record-id')).toContainText('Running');
  await expect(dialog(page).locator('.record-id')).toContainText('Sun, 6 Jan 2030');
  const measurements = await openMeasurements(page);
  await expect(metric(page, 'Distance')).toContainText('8.0 km');
  await expect(metric(page, 'Average pace')).toContainText('5:38/km');
  await expect(metric(page, 'Elevation gain')).toContainText('0 m');
  await expect(metric(page, 'Elevation loss')).toContainText('87 m');
  await expect(metric(page, 'Average heart rate')).toContainText('Not recorded');
  await expect(metric(page, 'Peak heart rate')).toContainText('156 bpm');
  const zones = dialog(page).getByRole('region', { name: 'Heart-rate zones' });
  await expect(zones.getByText('Garmin zones · Share of recorded zone time')).toBeVisible();
  await expect(metric(page, 'Zone 2')).toContainText('16m');
  await expect(metric(page, 'Zone 2')).toContainText('40%');
  await expect(metric(page, 'Zone 5')).toContainText('0s');
  await expect(metric(page, 'Normalized power')).toContainText('266 W');
  await expect(dialog(page).getByText('Start time (UTC)', { exact: true })).toBeHidden();
  await done(measurements);
  await dialog(page)
    .getByRole('button', { name: /Garmin.*Read-only/ })
    .click();
  await expect(metric(page, 'Local start time')).toContainText('6 Jan 2030, 00:30');
  await expect(dialog(page).getByText('5 Jan 2030, 23:30 UTC', { exact: true })).toBeVisible();
  await done(page.getByRole('dialog', { name: 'Source & time' }));
  await dialog(page).getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog(page)).not.toBeVisible();
  fixture.profile!.units = 'imperial';
  await page.reload();
  await goToCalendarDate(page, '2030-01-06');
  await expect(
    page.getByRole('button', { name: 'Open activity River path run', exact: true }),
  ).toContainText('5.0 mi');
  await page.getByRole('button', { name: 'Open activity Mobility session', exact: true }).click();
  await openMeasurements(page);
  await expect(metric(page, 'Duration')).toContainText('0m');
  await expect(metric(page, 'Distance')).toContainText('Not recorded');
  await expect(dialog(page).getByRole('region', { name: 'Heart-rate zones' })).toHaveCount(0);
  await done(measurements);
  await dialog(page).getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog(page)).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open activity Morning ride', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Steady endurance ride' }).click();
  await page.getByRole('button', { name: /Garmin Linked/ }).click();
  await expect(
    dialog(page).locator('.dialog-body').getByRole('heading', { name: 'Morning ride' }),
  ).toBeVisible();
  await openMeasurements(page);
  await expect(metric(page, 'Elevation gain')).toContainText('820 ft');
  await expect(metric(page, 'Elevation loss')).toContainText('328 ft');
  await expect(metric(page, 'Average speed')).toContainText('18.0 mph');
  await expect(zones.getByText('Garmin zones · Some zones unavailable')).toBeVisible();
  await expect(metric(page, 'Zone 2')).toContainText('—');
  await expect(metric(page, 'Zone 4')).toContainText('0s');
  await expect(zones.getByText(/%$/)).toHaveCount(0);
  await done(measurements);
  await dialog(page).getByRole('button', { name: 'Steady endurance ride', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Morning ride', exact: true })).not.toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Workout details' })).toBeVisible();
  expect(mutations()).toBe(0);
});

async function workspace(page: Page) {
  const response = await page.request.get('/api/workspace?from=2031-01-06&to=2031-01-26');
  expect(response.ok()).toBe(true);
  return (await response.json()).state;
}
async function save(page: Page, commands: unknown[]) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: new URL(page.url()).origin },
    data: { commands, idempotencyKey: randomUUID() },
  });
  expect(response.ok()).toBe(true);
}

async function openInjuryForm(page: Page, date: string) {
  await goToCalendarDate(page, date);
  await page
    .locator(`[data-date="${date}"]`)
    .getByRole('button', { name: /^Add to / })
    .click();
  await dialog(page).getByRole('button', { name: 'Injury constraint', exact: true }).click();
  return dialog(page);
}

async function deleteTestInjury(page: Page, bodyArea: string) {
  const injury = (await workspace(page)).injuries.find(
    (record: { bodyPart: string }) => record.bodyPart === bodyArea,
  );
  if (injury)
    await save(page, [
      { action: 'injury.delete', id: injury.id, expectedRevision: injury.revision },
    ]);
}

const selectedDay = '2031-01-11';
const today = '2031-01-12';
const monday = '2031-01-13';
for (const { scenario, endDate, visibleDates } of [
  {
    scenario: 'appears from the selected day through today by default',
    endDate: '',
    visibleDates: [selectedDay, today],
  },
  { scenario: 'can end on the selected day', endDate: selectedDay, visibleDates: [selectedDay] },
  {
    scenario: 'includes a chosen future end date',
    endDate: monday,
    visibleDates: [selectedDay, today, monday],
  },
]) {
  test(`an injury added from the calendar ${scenario}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
    await login(page);
    const bodyArea = `Test ankle ${randomUUID()}`;
    const day = (date: string) => page.locator(`[data-date="${date}"]`);
    try {
      const editor = await openInjuryForm(page, selectedDay);
      await expect(editor.getByLabel('Start date')).toHaveValue(selectedDay);
      const end = editor.getByLabel('End date');
      await expect(end).toHaveValue('');
      if (endDate) await end.fill(endDate);
      await editor.getByLabel('Body area').fill(bodyArea);
      await editor.getByRole('button', { name: 'Add injury', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: 'Injury saved.' })).toHaveCount(0);

      await page.reload();
      await goToCalendarDate(page, selectedDay);
      for (const date of ['2031-01-10', selectedDay, today, monday, '2031-01-14']) {
        await expect(day(date)).toBeVisible();
        const card = day(date).getByRole('button', {
          name: `Open injury ${bodyArea}`,
          exact: true,
        });
        await expect(card).toHaveCount(visibleDates.includes(date) ? 1 : 0);
      }
      await day(selectedDay)
        .getByRole('button', { name: `Open injury ${bodyArea}`, exact: true })
        .click();
      await dialog(page).getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(dialog(page).getByLabel('End date')).toHaveValue(endDate);
    } finally {
      await deleteTestInjury(page, bodyArea);
    }
  });
}

test('the calendar confirms a future ongoing injury on the day where Add was tapped', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
  await login(page);
  const bodyArea = `Future ankle ${randomUUID()}`;
  const startDate = '2031-01-14';
  const tappedDay = page.locator(`[data-date="${monday}"]`);
  const card = page.getByRole('button', { name: `Open injury ${bodyArea}`, exact: true });
  try {
    const editor = await openInjuryForm(page, monday);
    await editor.getByLabel('Start date').fill(startDate);
    await expect(editor.getByLabel('End date')).toHaveValue('');
    await editor.getByLabel('Body area').fill(bodyArea);
    await editor.getByRole('button', { name: 'Add injury', exact: true }).click();
    await expect(editor).toHaveCount(0);
    const notice = tappedDay.getByRole('status').filter({ hasText: 'Injury saved.' });
    await expect(notice).toContainText('14 January 2031');
    await expect(notice).toBeInViewport();
    await expect(card).toHaveCount(0);
    await expect(page.locator('.calendar-sticky')).not.toContainText('Injury saved.');
    if (info.project.name === 'mobile') {
      await page.locator('.calendar-day').last().scrollIntoViewIfNeeded();
      await expect(tappedDay).not.toBeInViewport();
      await expect(notice).not.toBeInViewport();
      await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeInViewport();
      await tappedDay.scrollIntoViewIfNeeded();
      await expect(notice).toBeInViewport();
      await tappedDay.getByRole('button', { name: 'Dismiss injury confirmation' }).tap();
    } else {
      // Both days stay on screen. Choosing another day clears the notice on its original day.
      await goToCalendarDate(page, startDate);
      await expect(tappedDay).toBeAttached();
    }
    await expect(notice).toHaveCount(0);

    await page.goto('/settings?tab=profile');
    await page.getByRole('tab', { name: 'Injury constraints' }).click();
    await expect(page.getByText(bodyArea, { exact: true })).toBeVisible();

    await page.clock.setFixedTime(new Date(`${startDate}T12:00:00Z`));
    await page.goto('/calendar');
    await goToCalendarDate(page, startDate);
    await expect(
      page
        .locator(`[data-date="${startDate}"]`)
        .getByRole('button', { name: `Open injury ${bodyArea}` }),
    ).toBeVisible();
    await expect(card).toHaveCount(1);
  } finally {
    await deleteTestInjury(page, bodyArea);
  }
});

test('context cards use existing edit, confirmed delete and retry flows', async ({
  page,
}, info) => {
  await login(page);
  const noteId = randomUUID(),
    eventId = randomUUID(),
    injuryId = randomUUID();
  const title = `Card note ${info.project.name} ${Date.now()}`;
  const date = '2031-01-08';
  try {
    await save(page, [
      {
        action: 'note.create',
        values: {
          id: noteId,
          title,
          body: 'Full original note.',
          schedule: { kind: 'independent', date },
        },
      },
      {
        action: 'event.create',
        values: {
          id: eventId,
          title: `${title} event`,
          date,
          kind: 'goal',
          notes: 'A training goal.',
        },
      },
      {
        action: 'injury.create',
        values: {
          id: injuryId,
          bodyPart: `${title} knee`,
          startDate: date,
          endDate: '2031-01-09',
          severity: 'mild',
          description: 'Take it easy.',
        },
      },
    ]);
    await goToCalendarDate(page, date);
    await page.getByRole('button', { name: `Open note ${title}`, exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Edit note' })).toBeVisible();
    await dialog(page)
      .getByRole('textbox', { name: 'Note', exact: true })
      .fill('Updated note.\nSecond line.');
    await dialog(page).getByRole('button', { name: 'Save note' }).click();
    await expect(dialog(page)).not.toBeVisible();
    await page.getByRole('button', { name: `Open note ${title}`, exact: true }).click();
    await expect(dialog(page).locator('.ui-markdown')).toHaveText('Updated note.\nSecond line.');
    await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Keep note', exact: true })
      .click();
    await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.route(
      '**/api/plugins/training/mutate',
      (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Synthetic outage. Retry deletion.' }),
        }),
      { times: 1 },
    );
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm delete', exact: true })
      .click();
    await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText(
      'Synthetic outage',
    );
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm delete', exact: true })
      .click();
    await expect(dialog(page)).not.toBeVisible();
    await expect(page.getByRole('button', { name: `Open note ${title}`, exact: true })).toHaveCount(
      0,
    );
    await page.getByRole('button', { name: `Open event ${title} event`, exact: true }).click();
    await expect(metric(page, 'Event type')).toContainText('Goal');
    await expect(dialog(page).getByRole('region', { name: 'Course analysis' })).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog(page)
      .getByRole('textbox', { name: 'Notes', exact: true })
      .fill('Updated goal details.');
    await dialog(page).getByRole('button', { name: 'Save event' }).click();
    await expect(dialog(page)).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: `Open event ${title} event`, exact: true }),
    ).toContainText('Updated goal details.');
    const injury = page.getByRole('button', { name: `Open injury ${title} knee`, exact: true });
    await expect(injury).toHaveCount(2);
    await injury.first().click();
    await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(
      page.getByRole('alertdialog').getByText('Delete this constraint from every affected day?'),
    ).toBeVisible();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm delete', exact: true })
      .click();
    await expect(dialog(page)).not.toBeVisible();
    await expect(injury).toHaveCount(0);
    // The optimistic card removal can precede the server commit. Confirm persistence
    // before cleanup takes its snapshot, so it cannot delete the same injury twice.
    await expect
      .poll(async () =>
        (await workspace(page)).injuries.some((record: { id: string }) => record.id === injuryId),
      )
      .toBe(false);
  } finally {
    const data = await workspace(page);
    const commands = [
      ...data.notes
        .filter((record: { id: string }) => record.id === noteId)
        .map((record: { id: string; revision: number }) => ({
          action: 'note.delete',
          id: record.id,
          expectedRevision: record.revision,
        })),
      ...data.events
        .filter((record: { id: string }) => record.id === eventId)
        .map((record: { id: string; revision: number }) => ({
          action: 'event.delete',
          id: record.id,
          expectedRevision: record.revision,
        })),
      ...data.injuries
        .filter((record: { id: string }) => record.id === injuryId)
        .map((record: { id: string; revision: number }) => ({
          action: 'injury.delete',
          id: record.id,
          expectedRevision: record.revision,
        })),
    ];
    if (commands.length) await save(page, commands);
  }
});

test('a stale editor keeps the draft and does not overwrite a newer note', async ({ page }) => {
  await login(page);
  const id = randomUUID();
  const title = `Concurrent note ${id}`;
  try {
    await save(page, [
      {
        action: 'note.create',
        values: {
          id,
          title,
          body: 'Original',
          schedule: { kind: 'independent', date: '2031-01-08' },
        },
      },
    ]);
    await goToCalendarDate(page, '2031-01-08');
    await page.getByRole('button', { name: `Open note ${title}`, exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog(page)
      .getByRole('textbox', { name: 'Note', exact: true })
      .fill('Unsaved local draft');
    await save(page, [
      { action: 'note.update', id, expectedRevision: 1, values: { body: 'Saved elsewhere' } },
    ]);
    await dialog(page).getByRole('button', { name: 'Save note' }).click();
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    await expect(dialog(page).getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(
      'Unsaved local draft',
    );
    expect((await workspace(page)).notes.find((note: { id: string }) => note.id === id).body).toBe(
      'Saved elsewhere',
    );
  } finally {
    const note = (await workspace(page)).notes.find((note: { id: string }) => note.id === id);
    if (note) await save(page, [{ action: 'note.delete', id, expectedRevision: note.revision }]);
  }
});
