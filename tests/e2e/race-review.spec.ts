import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import { addReferences, createRace, ownerCommand, signIn, uploadCourse } from './race-helpers';

const raceDate = '2026-01-10';
const watchActivityId = randomUUID();
const station = (
  name: string,
  distanceMeters: number,
  cutoff: { dayOffset: number; time: string } | null = null,
) => ({
  id: randomUUID(),
  name,
  distanceMeters,
  cutoff,
  stopSeconds: 240,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  source: '',
  verified: true,
});
const openReview = async (page: Page, raceId: string) => {
  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
};
const savedReviews = async (page: Page, raceId: string, date = raceDate) => {
  const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
  const { raceReviews } = (await response.json()).state;
  return (raceReviews as Array<Record<string, any>>).filter((review) => review.eventId === raceId);
};

async function pastRace(page: Page, baseURL: string, date = raceDate) {
  const raceId = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id: raceId, title: 'Alpine Trail 42', date, kind: 'race', notes: '' },
  });
  return raceId;
}

type PlanOptions = {
  date?: string;
  startTime?: string;
  finishCutoff?: { dayOffset: number; time: string };
  firstStationCutoff?: { dayOffset: number; time: string } | null;
};

async function plannedPastRace(page: Page, baseURL: string, options: PlanOptions = {}) {
  const raceId = await pastRace(page, baseURL, options.date);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await addReferences(page, baseURL, raceId);
  const analysis = await page.request.post('/api/plugins/race-analysis/analysis', {
    headers: { Origin: baseURL },
    data: { raceId },
  });
  const { course } = (await analysis.json()) as { course: { id: string } };
  await ownerCommand(page, baseURL, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      courseId: course.id,
      target: 'Finish comfortably',
      startTime: options.startTime ?? '07:00',
      finishCutoff: options.finishCutoff ?? { dayOffset: 0, time: '15:00' },
      stations: [
        station('Les Pins', 9000, options.firstStationCutoff ?? null),
        station('La Combe', 19000, options.date ? null : { dayOffset: 0, time: '09:30' }),
        station('Past the finish', 50000),
      ],
    },
  });
  return raceId;
}

async function showWatchActivity(page: Page) {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (route.request().url().includes(`from=${raceDate}`))
      body.state.activities = [
        {
          id: watchActivityId,
          revision: 1,
          provider: 'garmin',
          externalId: 'synthetic-race-watch',
          title: 'Alpine Trail 42',
          sport: 'running',
          sportResolution: 'resolved',
          startedAt: `${raceDate}T07:01:00Z`,
          localDate: raceDate,
          dateSource: 'provider',
          durationSeconds: 24720,
          distanceMeters: 42600,
          elevationMeters: 2300,
          averageHeartRateBpm: 151,
        },
      ];
    await route.fulfill({ response, json: body });
  });
}

const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const theme of ['light', 'dark']) {
  test(`starts a review, records the result and keeps unknown values unknown (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    await showWatchActivity(page);
    const raceId = await plannedPastRace(page, baseURL!);
    await openReview(page, raceId);

    await expect(page.getByRole('heading', { name: 'Review this race' })).toBeVisible();
    await expect(page.getByText('Planned finish', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Watch activity of the race')).toContainText(
      'Alpine Trail 42 · 6h 52m',
    );
    await expect(page.locator('.race-review-facts')).toContainText('2');
    await expect(page.locator('.race-review-facts')).toContainText('8 min of stops');
    await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
    await page.getByRole('button', { name: 'Start the review' }).click();
    await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);

    const [started] = await savedReviews(page, raceId);
    expect(started).toMatchObject({
      eventId: raceId,
      raceDate,
      outcome: null,
      startedAt: null,
      finishedAt: null,
      stations: [],
      activity: { id: watchActivityId, durationSeconds: 24720, averageHeartRate: 151 },
    });
    expect(started.planned.stations.map((line: { name: string }) => line.name)).toEqual([
      'Les Pins',
      'La Combe',
      'Past the finish',
    ]);
    expect(
      started.planned.stations.map((line: { beyondCourse: boolean }) => line.beyondCourse),
    ).toEqual([false, false, true]);

    let commands = 0;
    page.on('request', (request) => {
      if (request.url().includes('/api/plugins/training/mutate')) commands++;
    });
    await page.getByRole('button', { name: 'Edit result' }).click();
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(commands).toBe(0);

    await page.getByRole('button', { name: 'Edit result' }).click();
    await expect(page.getByLabel('Past the finish arrival time')).toHaveCount(0);
    await page.getByRole('radio', { name: 'Finished' }).check();
    await page.getByLabel('Finish time', { exact: true }).fill('13:52');
    await page.getByLabel('Les Pins arrival time').fill('08:04');
    await page.getByLabel('Les Pins stop (minutes)').fill('4');
    await page.getByLabel('Your explanation').fill('Hot from 11:00 in the climb.');
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const [recorded] = await savedReviews(page, raceId);
    expect(commands).toBe(1);
    expect(recorded).toMatchObject({
      revision: 2,
      outcome: 'finished',
      startedAt: null,
      finishedAt: { dayOffset: 0, time: '13:52' },
      stations: [
        {
          stationId: started.planned.stations[0].id,
          arrivedAt: { dayOffset: 0, time: '08:04' },
          stopSeconds: 240,
        },
      ],
      explanation: 'Hot from 11:00 in the climb.',
      planned: started.planned,
    });

    await expect(page.getByRole('heading', { name: 'Station by station' })).toBeVisible();
    const lesPins = page.locator('.race-review-station', { hasText: 'Les Pins' });
    await expect(lesPins).toContainText('08:04');
    await expect(lesPins).toContainText('you entered');
    await expect(page.locator('.race-review-station', { hasText: 'La Combe' })).toContainText(
      'Unknown',
    );
    await expect(page.getByText('Past the finish')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'What the data shows' })).toBeVisible();
    await expect(page.getByText('Times in', { exact: false })).toBeVisible();
    const facts = page.getByLabel('How the race went against the plan');
    await expect(facts).toContainText('Started');
    await expect(facts).toContainText('Watch time');
    await expect(facts).toContainText('6h 52m');
    await expect(facts.locator('div', { hasText: 'Elapsed' }).first()).toContainText('Unknown');
    await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
      '1h 8m before the 15:00 cutoff',
    );
    await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toContainText(
      '08:04',
    );
    await expect(page.locator('.race-review-stations')).not.toContainText(
      'the clocks show this time twice',
    );
    await expect(
      page.locator('section[aria-labelledby="race-review-observations"]'),
    ).not.toContainText('the clocks show this time twice');
    await expect(
      page.getByText('Your words: a possible reason, not a measured one.'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Edit result' }).click();
    await page.getByLabel('Les Pins arrival time').fill('');
    await page.getByLabel('Les Pins stop (minutes)').fill('');
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await savedReviews(page, raceId))[0]!.stations).toEqual([]);
  });

  test(`shows each state before a review can start (${theme})`, async ({ page, baseURL }) => {
    await signIn(page, theme);
    const futureRaceId = await createRace(page, baseURL!);
    await openReview(page, futureRaceId);
    await expect(page.getByRole('heading', { name: 'Review after race day' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start the review' })).toHaveCount(0);

    const planlessRaceId = await pastRace(page, baseURL!);
    await openReview(page, planlessRaceId);
    await page.getByRole('button', { name: 'Record result only' }).click();
    await expect(page.getByText('This review has no plan to compare with.')).toBeVisible();
    await expect(page.getByLabel('How the race went against the plan')).not.toContainText(
      'Watch time',
    );
    expect((await savedReviews(page, planlessRaceId))[0]).toMatchObject({
      eventId: planlessRaceId,
      planned: null,
    });

    const plannedRaceId = await plannedPastRace(page, baseURL!);
    await page.goto(`/races?race=${plannedRaceId}`);
    await uploadCourse(page, syntheticGpx({ km: 30, salt: 'new-route' }), true);
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Plan written for an earlier course' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start the review' })).toHaveCount(0);
  });
}

test('shows a cutoff margin as unknown when the clocks show a time twice, and exact otherwise', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const nightDate = '2026-10-25';
  const raceId = await plannedPastRace(page, baseURL!, {
    date: nightDate,
    startTime: '01:30',
    finishCutoff: { dayOffset: 0, time: '03:00' },
    firstStationCutoff: { dayOffset: 0, time: '02:45' },
  });
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  const [started] = await savedReviews(page, raceId, nightDate);
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.update',
    id: started.id,
    expectedRevision: started.revision,
    values: {
      outcome: 'finished',
      startedAt: '01:30',
      finishedAt: { dayOffset: 0, time: '02:30' },
      stations: [
        {
          stationId: started.planned.stations[0].id,
          arrivedAt: { dayOffset: 0, time: '02:10' },
          stopSeconds: null,
        },
      ],
    },
  });
  await openReview(page, raceId);
  const unknownMargin = 'margin to the cutoff unknown: the clocks show this time twice';
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    unknownMargin,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toContainText(
    unknownMargin,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).not.toContainText(
    'before the 03:00 cutoff',
  );
  const differenceUnknown = 'difference unknown: the clocks show this time twice';
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    differenceUnknown,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toContainText(
    differenceUnknown,
  );
  await expect(page.locator('section[aria-labelledby="race-review-observations"]')).toContainText(
    'Start to Les Pins: unknown, the clocks show this time twice',
  );
});

test('a second tab that starts the same review is asked to reload', async ({
  page,
  baseURL,
  context,
}) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  const secondTab = await context.newPage();
  await openReview(secondTab, raceId);
  await expect(secondTab.getByRole('heading', { name: 'Review this race' })).toBeVisible();

  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);

  await secondTab.getByRole('button', { name: 'Start the review' }).click();
  await secondTab.getByRole('button', { name: 'Reload saved data' }).click();
  await expect(secondTab.getByText('Outcome', { exact: true })).toBeVisible();
  expect(await savedReviews(page, raceId)).toHaveLength(1);
});

test('an edit made on a result saved elsewhere is refused and the draft stays open', async ({
  page,
  baseURL,
  context,
}) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  const secondTab = await context.newPage();
  await openReview(secondTab, raceId);
  await secondTab.getByRole('button', { name: 'Edit result' }).click();
  await page.getByRole('button', { name: 'Edit result' }).click();
  await page.getByLabel('Your explanation').fill('Written first.');
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await secondTab.getByLabel('Your explanation').fill('Written second.');
  await secondTab.getByRole('button', { name: 'Save result' }).click();
  await expect(secondTab.getByRole('button', { name: 'Reload saved data' })).toBeVisible();
  await expect(secondTab.getByLabel('Your explanation')).toHaveValue('Written second.');
  expect((await savedReviews(page, raceId))[0]!.explanation).toBe('Written first.');
});

test('shows what was not reached after a stop and the margin to a cutoff', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  await showWatchActivity(page);
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  const [started] = await savedReviews(page, raceId);
  const [lesPins, laCombe] = started.planned.stations.map((line: { id: string }) => line.id);
  const arrivedAt = (time: string) => ({ dayOffset: 0, time });
  const update = (values: Record<string, unknown>) =>
    ownerCommand(page, baseURL!, {
      action: 'raceReview.update',
      id: started.id,
      expectedRevision: started.revision,
      values,
    });

  await update({
    outcome: 'missedCutoff',
    outcomeStationId: laCombe,
    stations: [{ stationId: laCombe, arrivedAt: arrivedAt('09:37'), stopSeconds: null }],
  });
  await openReview(page, raceId);
  await expect(page.locator('.race-review-station', { hasText: 'La Combe' })).toContainText(
    '7 min after the 09:30 cutoff',
  );
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    'Not reached',
  );
  expect(await fitsWidth(page)).toBe(true);

  const [missed] = await savedReviews(page, raceId);
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.update',
    id: missed.id,
    expectedRevision: missed.revision,
    values: {
      outcome: 'stoppedAtStation',
      outcomeStationId: lesPins,
      stations: [{ stationId: lesPins, arrivedAt: arrivedAt('08:04'), stopSeconds: null }],
    },
  });
  await openReview(page, raceId);
  await expect(page.locator('.race-review-station', { hasText: 'La Combe' })).toContainText(
    'Not reached',
  );
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a review without a plan shows the watch time on its own while the total stays unknown', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await showWatchActivity(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Record result only' }).click();
  const facts = page.getByLabel('How the race went against the plan');
  await expect(facts).toContainText('Watch time');
  await expect(facts).toContainText('6h 52m');
  await expect(facts.locator('div', { hasText: 'Elapsed' }).first()).toContainText('Unknown');
});

test('a tab opened before the course was replaced starts nothing', async ({
  page,
  baseURL,
  context,
}) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await expect(page.getByRole('heading', { name: 'Review this race' })).toBeVisible();

  const secondTab = await context.newPage();
  await secondTab.goto(`/races?race=${raceId}`);
  await uploadCourse(secondTab, syntheticGpx({ km: 30, salt: 'new-route' }), true);

  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText(/The course or references changed/)).toBeVisible();
  expect(await savedReviews(page, raceId)).toHaveLength(0);

  await page.getByRole('button', { name: 'Reload saved data' }).click();
  await expect(
    page.getByRole('heading', { name: 'Plan written for an earlier course' }),
  ).toBeVisible();
  expect(await savedReviews(page, raceId)).toHaveLength(0);
});

test('a review keeps reading the activities of the day it was started for', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);

  await ownerCommand(page, baseURL!, {
    action: 'event.update',
    id: raceId,
    expectedRevision: 1,
    values: { date: '2026-01-13' },
  });
  const reading = page.waitForRequest((request) =>
    request.url().includes(`/api/workspace?from=${raceDate}&`),
  );
  await openReview(page, raceId);
  await reading;
  await expect(page.getByText('Saturday, 10 January 2026')).toBeVisible();
});

test('a stop saved in seconds does not block an unrelated edit', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();

  await page.getByRole('button', { name: 'Edit result' }).click();
  await page.getByLabel('Les Pins arrival time').fill('08:04');
  await page.getByLabel('Les Pins stop (minutes)').fill('1.5');
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedReviews(page, raceId))[0]!.stations[0]).toMatchObject({ stopSeconds: 90 });

  await page.getByRole('button', { name: 'Edit result' }).click();
  await page.getByLabel('Your explanation').fill('Hot.');
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [review] = await savedReviews(page, raceId);
  expect(review).toMatchObject({ revision: 3, explanation: 'Hot.' });
  expect(review!.stations[0]).toMatchObject({ stopSeconds: 90 });
});

const showsItsValue = (page: Page, label: string) =>
  page.getByLabel(label).evaluate((control) => {
    const style = getComputedStyle(control);
    const shown =
      control instanceof HTMLSelectElement
        ? control.selectedOptions[0]!.text
        : (control as HTMLInputElement).value;
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const indicator = 28;
    return control.clientWidth >= context.measureText(shown).width + padding + indicator;
  });

for (const screen of [
  { name: 'phone', width: 412, height: 900 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  test(`a saved Next day arrival stays readable on reopening (${screen.name})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, 'light');
    await page.setViewportSize({ width: screen.width, height: screen.height });
    const raceId = await plannedPastRace(page, baseURL!);
    await openReview(page, raceId);
    await page.getByRole('button', { name: 'Start the review' }).click();
    await page.getByRole('button', { name: 'Edit result' }).click();
    await page.getByLabel('Les Pins arrival day').selectOption('1');
    await page.getByLabel('Les Pins arrival time').fill('14:35');
    await page.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit result' }).click();
    const day = page.getByLabel('Les Pins arrival day');
    const time = page.getByLabel('Les Pins arrival time');
    await expect(day).toHaveValue('1');
    await expect(time).toHaveValue('14:35');
    expect(await showsItsValue(page, 'Les Pins arrival day')).toBe(true);
    expect(await showsItsValue(page, 'Les Pins arrival time')).toBe(true);
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    for (const control of [day, time]) {
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(dialog.x);
      expect(box.x + box.width).toBeLessThanOrEqual(dialog.x + dialog.width);
    }
    expect(await fitsWidth(page)).toBe(true);
  });
}

test('the review works by keyboard on a 320 px screen without overflow', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const raceId = await plannedPastRace(page, baseURL!);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('tab', { name: 'Race card', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Review this race' })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole('button', { name: 'Start the review' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Edit result' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
