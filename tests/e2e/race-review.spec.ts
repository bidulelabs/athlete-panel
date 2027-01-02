import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import type { RaceAnalysis } from '@athlete-panel/contracts';
import { syntheticGpx } from '../fixtures/race-analysis';
import {
  addReferences,
  createRace,
  ownerCommand,
  seedCourse,
  signIn,
  uploadCourse,
} from './race-helpers';

const raceDate = '2026-01-10';
let watchActivityId: string;
test.beforeEach(() => {
  watchActivityId = randomUUID();
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});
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
  await seedCourse(page, baseURL, raceId);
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

const proposalSummary = () => ({
  id: randomUUID(),
  status: 'pending',
  digest: 'synthetic-digest',
  createdAt: `${raceDate}T08:00:00.000Z`,
  summary: 'Synthetic proposal',
  warnings: [],
  affectedCount: 1,
  dateBounds: { from: null, to: null },
});

async function serveRaceDay(page: Page) {
  const server = {
    activity: true,
    warmUp: false,
    provider: 'garmin',
    startedAt: `${raceDate}T07:01:00Z`,
    durationSeconds: 24720 as number | null,
    distanceMeters: 42600,
    pendingProposals: 0,
    failing: false,
    profileTimezone: null as string | null,
  };
  await page.route('**/api/workspace?**', async (route) => {
    const raceDayRead = route.request().url().includes(`from=${raceDate}`);
    if (raceDayRead && server.failing) return route.abort();
    const response = await route.fetch();
    const body = await response.json();
    if (server.profileTimezone && body.state.profile)
      body.state.profile.timezone = server.profileTimezone;
    if (raceDayRead) {
      const watch = {
        id: watchActivityId,
        revision: 1,
        provider: server.provider,
        externalId: 'synthetic-race-watch',
        title: 'Alpine Trail 42',
        sport: 'running',
        sportResolution: 'resolved',
        startedAt: server.startedAt,
        localDate: raceDate,
        dateSource: 'provider',
        durationSeconds: server.durationSeconds,
        distanceMeters: server.distanceMeters,
        elevationMeters: 2300,
        averageHeartRateBpm: 151,
      };
      const warmUp = {
        ...watch,
        id: randomUUID(),
        externalId: 'synthetic-warm-up',
        title: 'Warm-up',
        startedAt: `${raceDate}T05:30:00Z`,
        durationSeconds: 1200,
      };
      body.state.activities = [
        ...(server.activity ? [watch] : []),
        ...(server.warmUp ? [warmUp] : []),
      ];
      body.proposals = Array.from({ length: server.pendingProposals }, proposalSummary);
    }
    await route.fulfill({ response, json: body });
  });
  return server;
}

async function serveFailedImports(page: Page, windows: Array<{ from: string; to: string }>) {
  await page.route('**/api/plugins/garmin/coverage', (route) =>
    route.fulfill({
      json: {
        rows: windows.map((window) => ({
          stream: 'activities',
          status: 'failed',
          records: 0,
          missingDays: 0,
          unknownMetrics: 0,
          error: 'synthetic_failure',
          ...window,
        })),
        total: windows.length,
        offset: 0,
        limit: 50,
      },
    }),
  );
}

async function updateReview(
  page: Page,
  baseURL: string,
  raceId: string,
  values: Record<string, unknown>,
) {
  const [review] = await savedReviews(page, raceId);
  await ownerCommand(page, baseURL, {
    action: 'raceReview.update',
    id: review.id,
    expectedRevision: review.revision,
    values,
  });
}

const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const theme of ['light', 'dark']) {
  test(
    `starts a review, records the result and keeps unknown values unknown (${theme})`,
    { tag: '@smoke' },
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      await serveRaceDay(page);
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
        'the clocks change at this time',
      );
      await expect(
        page.locator('section[aria-labelledby="race-review-observations"]'),
      ).not.toContainText('the clocks change at this time');
      await expect(
        page.getByText('Your words: a possible reason, not a measured one.'),
      ).toBeVisible();

      await page.getByRole('button', { name: 'Edit result' }).click();
      await page.getByLabel('Les Pins arrival time').fill('');
      await page.getByLabel('Les Pins stop (minutes)').fill('');
      await page.getByRole('button', { name: 'Save result' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect((await savedReviews(page, raceId))[0]!.stations).toEqual([]);
    },
  );

  test(`shows each state before a review can start (${theme})`, async ({ page, baseURL }) => {
    await signIn(page, theme);
    const futureRaceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${futureRaceId}`);
    await expect(page.getByRole('tab', { name: 'Race day', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveCount(0);

    const planlessRaceId = await pastRace(page, baseURL!);
    await openReview(page, planlessRaceId);
    await page.getByRole('button', { name: 'Start the review' }).click();
    await expect(page.getByText('This review has no plan to compare with.')).toBeVisible();
    await expect(page.getByLabel('Race result', { exact: true })).not.toContainText('Watch time');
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
    await page.getByRole('button', { name: 'Open Preparation', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Preparation', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
}

test('a plan that holds only assumptions and open questions is marked as reviewed after a course change, then its race can be reviewed', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await pastRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  const analysis = await page.request.post('/api/plugins/race-analysis/analysis', {
    headers: { Origin: baseURL! },
    data: { raceId },
  });
  const { course } = (await analysis.json()) as { course: { id: string } };
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      courseId: course.id,
      assumptions: ['Dry trail'],
      openQuestions: ['Poles allowed?'],
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx({ km: 30, salt: 'new-route' }), true);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Plan written for an earlier course' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open Preparation', exact: true }).click();
  await expect(page.getByText('This plan needs review', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as reviewed', exact: true }).click();
  await expect(page.getByText('This plan needs review', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toBeVisible();
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  expect(await savedReviews(page, raceId)).toHaveLength(1);
});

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
  const unknownMargin = 'margin to the cutoff unknown: the clocks change at this time';
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    unknownMargin,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toContainText(
    unknownMargin,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).not.toContainText(
    'before the 03:00 cutoff',
  );
  const differenceUnknown = 'difference unknown: the clocks change at this time';
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    differenceUnknown,
  );
  await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toContainText(
    differenceUnknown,
  );
  await expect(page.locator('section[aria-labelledby="race-review-observations"]')).toContainText(
    'Start to Les Pins: unknown, the clocks change at this time',
  );
});

test('Edit result shows the linked activity in the timezone of the review, not the current profile', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  const [started] = await savedReviews(page, raceId);
  const clockIn = (timeZone: string) =>
    new Date(server.startedAt).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
    });
  server.profileTimezone = started.timezone === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo';
  expect(clockIn(server.profileTimezone)).not.toBe(clockIn(started.timezone));
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Edit result' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    `Alpine Trail 42 · ${clockIn(started.timezone)}`,
  );
  await expect(page.getByRole('dialog')).not.toContainText(
    `Alpine Trail 42 · ${clockIn(server.profileTimezone)}`,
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
  await expect(page.getByRole('button', { name: 'Edit result' })).toBeVisible();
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
  await serveRaceDay(page);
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
  await expect(page.locator('.race-review-station', { hasText: 'La Combe' })).not.toContainText(
    /-\d+(h|m)/,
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
});

test('shows each state of the comparison with its exact text', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const server = await serveRaceDay(page);
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  const [started] = await savedReviews(page, raceId);
  const [lesPins, laCombe] = started.planned.stations.map((line: { id: string }) => line.id);
  const arrivedAt = (time: string) => ({ dayOffset: 0, time });
  const showing = async (values: Record<string, unknown>, text: string | RegExp) => {
    await updateReview(page, baseURL!, raceId, values);
    await openReview(page, raceId);
    await expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();
  };

  await showing(
    {
      outcome: 'stoppedAtStation',
      outcomeStationId: lesPins,
      stations: [{ stationId: lesPins, arrivedAt: arrivedAt('08:04'), stopSeconds: null }],
    },
    'Stopped at Les Pins',
  );
  await expect(page.locator('.race-review-station', { hasText: 'La Combe' })).toContainText(
    'Not reached',
  );
  await expect(page.locator('.race-review-station', { hasText: 'Finish' })).toContainText(
    'Not reached',
  );
  await showing(
    {
      outcome: 'missedCutoff',
      outcomeStationId: laCombe,
      stations: [{ stationId: laCombe, arrivedAt: arrivedAt('09:37'), stopSeconds: null }],
    },
    'Arrived 09:37, cutoff 09:30.',
  );
  await expect(page.getByText('Missed the La Combe cutoff')).toBeVisible();
  await showing(
    { outcome: 'didNotStart', outcomeStationId: null, stations: [] },
    'Every station and the finish show “not reached”, not a time.',
  );
  await showing(
    { outcome: 'finished', finishedAt: arrivedAt('06:00') },
    'Stations: no times entered, so where the time went is unknown.',
  );
  await expect(page.getByText(/Your finish and the watch differ by/)).toBeVisible();
  await page.getByRole('button', { name: 'Add station times' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  server.pendingProposals = 2;
  await openReview(page, raceId);
  await expect(
    page.getByText(
      '2 assistant proposals are waiting. This review keeps its frozen copy of the plan.',
    ),
  ).toBeVisible();
  server.pendingProposals = 0;

  server.durationSeconds = 24600;
  server.startedAt = `${raceDate}T07:03:00Z`;
  server.distanceMeters = 42800;
  await openReview(page, raceId);
  await expect(page.getByText('The linked activity changed after you saved')).toBeVisible();
  await expect(
    page.getByText(/Start 08:01 → 08:03 · Duration 6h 52m → 6h 50m · Distance 42\.6 km → 42\.8 km/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Use the updated activity' }).click();
  await expect(page.getByText('The linked activity changed after you saved')).toHaveCount(0);
  expect((await savedReviews(page, raceId))[0].activity.durationSeconds).toBe(24600);

  server.activity = false;
  await openReview(page, raceId);
  await expect(page.getByText('The linked activity no longer exists')).toBeVisible();

  server.failing = true;
  await openReview(page, raceId);
  await expect(page.getByText('The activities of race day could not be loaded')).toBeVisible();
  await expect(page.getByText('The linked activity no longer exists')).toHaveCount(0);
  server.failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('The linked activity no longer exists')).toBeVisible();

  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx({ km: 30, salt: 'new-route' }), true);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(page.getByText('Course changed after the race')).toBeVisible();
  await expect(page.locator('.race-review-station', { hasText: 'Les Pins' })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 700 });
  expect(await fitsWidth(page)).toBe(true);
});

test('says the Garmin import failed only for a window that covers the race day', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await serveRaceDay(page).then((server) => (server.activity = false));
  const raceId = await pastRace(page, baseURL!);
  await serveFailedImports(page, [{ from: '2026-01-09', to: '2026-01-11' }]);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('The Garmin import failed for 10 Jan')).toBeVisible();
  await expect(page.getByText('No watch activity on 10 Jan')).toHaveCount(0);
  await expect(page.getByText('Your change was saved')).toHaveCount(0);

  await page.unroute('**/api/plugins/garmin/coverage');
  await serveFailedImports(page, [{ from: '2026-01-02', to: '2026-01-04' }]);
  await openReview(page, raceId);
  await expect(page.getByText('No watch activity on 10 Jan')).toBeVisible();
  await expect(page.getByText('The Garmin import failed for 10 Jan')).toHaveCount(0);
});

test('a missing Garmin plugin is no failed import, a failing coverage read is a failed load', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await serveRaceDay(page).then((server) => (server.activity = false));
  const raceId = await pastRace(page, baseURL!);
  await page.route('**/api/plugins/garmin/coverage', (route) =>
    route.fulfill({ status: 404, json: { code: 'plugin_disabled' } }),
  );
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('No watch activity on 10 Jan')).toBeVisible();
  await expect(page.getByText('The activities of race day could not be loaded')).toHaveCount(0);

  await page.unroute('**/api/plugins/garmin/coverage');
  await page.route('**/api/plugins/garmin/coverage', (route) =>
    route.fulfill({ status: 500, json: { code: 'internal_error' } }),
  );
  await openReview(page, raceId);
  await expect(page.getByText('The Garmin import could not be checked')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByText(/No watch activity on/)).toHaveCount(0);
  await expect(page.getByText('The activities of race day could not be loaded')).toHaveCount(0);
});

test('keeps the activities of race day when only the Garmin coverage read fails', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await serveRaceDay(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('No activity linked')).toBeVisible();

  await page.route('**/api/plugins/garmin/coverage', (route) =>
    route.fulfill({ status: 500, json: { code: 'internal_error' } }),
  );
  await openReview(page, raceId);
  await expect(page.getByText('The Garmin import could not be checked')).toBeVisible();
  await expect(page.getByText('No activity linked')).toBeVisible();
  await expect(page.getByText('The activities of race day could not be loaded')).toHaveCount(0);
});

test('shows a failed Garmin import for the race day even when another activity was recorded', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  server.activity = false;
  server.warmUp = true;
  const raceId = await pastRace(page, baseURL!);
  await serveFailedImports(page, [{ from: '2026-01-09', to: '2026-01-11' }]);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('The Garmin import failed for 10 Jan')).toBeVisible();
  await expect(page.getByText('No activity linked')).toBeVisible();

  await page.unroute('**/api/plugins/garmin/coverage');
  await serveFailedImports(page, [{ from: '2026-01-02', to: '2026-01-04' }]);
  await openReview(page, raceId);
  await expect(page.getByText('No activity linked')).toBeVisible();
  await expect(page.getByText('The Garmin import failed for 10 Jan')).toHaveCount(0);
});

test('names the provider of the linked activity in the revised notice', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);

  server.durationSeconds = 24600;
  await openReview(page, raceId);
  await expect(page.getByText(/after a re-import from Garmin\./)).toBeVisible();

  server.provider = 'apple-health';
  await openReview(page, raceId);
  await expect(page.getByText(/after a re-import from Apple Health\./)).toBeVisible();
  await expect(page.getByText(/from Garmin/)).toHaveCount(0);
});

test('tells no activity linked from no activity on the day', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('No activity linked')).toBeVisible();
  await expect(
    page.getByText('An activity was recorded on 10 Jan, and none is linked.'),
  ).toBeVisible();
  await expect(page.getByText(/No watch activity on/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Link an activity' })).toBeVisible();

  server.activity = false;
  await openReview(page, raceId);
  await expect(page.getByText('No watch activity on 10 Jan')).toBeVisible();
  await expect(page.getByText('No activity linked')).toHaveCount(0);
});

test('Link an activity names its window and chooses the only activity of the day', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  const watchChoice = page.getByRole('dialog').locator('select[name="activity"]');

  await page.getByRole('button', { name: 'Edit result', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit result', exact: true })).toBeVisible();
  await expect(watchChoice).toHaveValue('');
  await page.keyboard.press('Escape');

  server.warmUp = true;
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Link an activity' }).click();
  await expect(page.getByRole('dialog', { name: 'Link activity', exact: true })).toBeVisible();
  await expect(watchChoice).toHaveValue('');
  await page.keyboard.press('Escape');

  server.warmUp = false;
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Link an activity' }).click();
  await expect(page.getByRole('dialog', { name: 'Link activity', exact: true })).toBeVisible();
  await expect(watchChoice).toHaveValue(watchActivityId);
  await page.getByRole('button', { name: 'Link an activity', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedReviews(page, raceId))[0]!.activity.id).toBe(watchActivityId);

  server.activity = false;
  server.warmUp = true;
  await openReview(page, raceId);
  await expect(page.getByText('The linked activity no longer exists')).toBeVisible();
  await page.getByRole('button', { name: 'Link an activity' }).click();
  await expect(watchChoice).not.toHaveValue(watchActivityId);
  await expect(watchChoice).not.toHaveValue('');
});

test('Use the watch times fills the start and the finish of the chosen activity', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await page.getByRole('button', { name: 'Edit result', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit result', exact: true });
  const watchTimes = dialog.getByRole('button', { name: 'Use the watch times' });
  await expect(watchTimes).toHaveCount(0);

  await dialog.locator('select[name="activity"]').selectOption(watchActivityId);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue('');
  await watchTimes.click();
  await dialog.getByRole('radio', { name: 'Finished' }).check();

  const [review] = await savedReviews(page, raceId);
  const clock = (instant: number) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: review.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(instant);
  const startedAt = Date.parse(server.startedAt);
  const finishedAt = clock(startedAt + server.durationSeconds! * 1000);
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue(clock(startedAt));
  await expect(dialog.getByLabel('Finish time', { exact: true })).toHaveValue(finishedAt);

  await dialog.getByLabel('Start time', { exact: true }).fill('07:05');
  await watchTimes.click();
  await expect(dialog.getByLabel('Start time', { exact: true })).toHaveValue(clock(startedAt));
  await dialog.getByLabel('Start time', { exact: true }).fill('07:05');
  await dialog.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [saved] = await savedReviews(page, raceId);
  expect(saved).toMatchObject({
    startedAt: '07:05',
    finishedAt: { dayOffset: 0, time: finishedAt },
    outcome: 'finished',
  });
});

test('"Use the watch times" keeps the finish you typed when the activity has no duration', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  server.durationSeconds = null;
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await page.getByRole('button', { name: 'Edit result', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit result', exact: true });
  await dialog.getByRole('radio', { name: 'Finished' }).check();
  await dialog.getByLabel('Finish time', { exact: true }).fill('11:00');
  await dialog.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit result', exact: true }).click();
  const reopened = page.getByRole('dialog', { name: 'Edit result', exact: true });
  await reopened.getByLabel('Finish time', { exact: true }).fill('12:00');
  await reopened.locator('select[name="activity"]').selectOption(watchActivityId);
  await reopened.getByRole('button', { name: 'Use the watch times' }).click();
  await expect(reopened.getByLabel('Start time', { exact: true })).not.toHaveValue('');
  await expect(reopened.getByLabel('Finish time', { exact: true })).toHaveValue('12:00');
  await reopened.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await savedReviews(page, raceId))[0]).toMatchObject({
    finishedAt: { dayOffset: 0, time: '12:00' },
  });
});

test('says a missed cutoff is unknown when the station has none, and offers station times only with stations', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await serveRaceDay(page);
  const planlessRaceId = await pastRace(page, baseURL!);
  await openReview(page, planlessRaceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByText('This review has no plan to compare with.')).toBeVisible();
  const [planless] = await savedReviews(page, planlessRaceId);
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.update',
    id: planless.id,
    expectedRevision: planless.revision,
    values: { outcome: 'finished', finishedAt: { dayOffset: 0, time: '13:00' } },
  });
  await openReview(page, planlessRaceId);
  await expect(page.getByText('Only the finish entered')).toHaveCount(0);

  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);
  const [started] = await savedReviews(page, raceId);
  const [lesPins] = started.planned.stations.map((line: { id: string }) => line.id);
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.update',
    id: started.id,
    expectedRevision: started.revision,
    values: {
      outcome: 'missedCutoff',
      outcomeStationId: lesPins,
      stations: [
        { stationId: lesPins, arrivedAt: { dayOffset: 0, time: '08:20' }, stopSeconds: null },
      ],
    },
  });
  await openReview(page, raceId);
  await expect(
    page.getByText('Arrived 08:20, and the cutoff of this station is unknown.'),
  ).toBeVisible();
  await expect(page.getByText(/cutoff null/)).toHaveCount(0);
});

test('does not call the watch activity removed or missing while race day cannot be loaded', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const server = await serveRaceDay(page);
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Review this race' })).toHaveCount(0);

  server.failing = true;
  await openReview(page, raceId);
  await expect(page.getByText('The activities of race day could not be loaded')).toBeVisible();
  await expect(page.getByText('The linked activity no longer exists')).toHaveCount(0);
  await expect(page.getByText(/No watch activity on/)).toHaveCount(0);
  await expect(page.getByText('Station by station')).toBeVisible();

  server.failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('The activities of race day could not be loaded')).toHaveCount(0);
  await expect(page.getByText('The linked activity no longer exists')).toHaveCount(0);
});

test('a review without a plan shows the watch time on its own while the total stays unknown', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await serveRaceDay(page);
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByLabel('Watch activity of the race').selectOption(watchActivityId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  const facts = page.getByLabel('Race result', { exact: true });
  await expect(facts).toContainText('Watch time');
  await expect(facts).toContainText('6h 52m');
  await expect(facts.locator('div', { hasText: 'Elapsed' }).first()).toContainText('Unknown');
});

test('retrying Record result after a terrain change keeps entries and freezes the new estimate', async ({
  page,
  baseURL,
  context,
}) => {
  await signIn(page, 'light');
  const raceId = await plannedPastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Record result', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record result' });
  await dialog.getByRole('radio', { name: 'Finished', exact: true }).check();
  const official = dialog.getByLabel('Official time', { exact: true });
  await official.fill('6:42:08');
  await dialog.getByText('Checkpoints and nutrition').click();
  const stop = dialog.getByLabel('Les Pins stop (minutes)');
  await stop.fill('5');

  const other = await context.newPage();
  await other.goto(`/races?race=${raceId}`);
  await other.getByRole('tab', { name: 'Course', exact: true }).click();
  await other
    .getByRole('group', { name: 'Overall terrain' })
    .getByRole('button', { name: '4 Rocky' })
    .click();
  const changed = other.waitForResponse('**/api/plugins/race-analysis/settings');
  await other.getByRole('button', { name: 'Save terrain', exact: true }).click();
  expect((await changed).ok()).toBe(true);

  const save = dialog.getByRole('button', { name: 'Save result' });
  const first = page.waitForRequest('**/api/plugins/race-analysis/review-start');
  await save.click();
  await expect(dialog.getByText(/The course or references changed/)).toBeVisible();
  const previous = (await first).postDataJSON().command.values.planned;
  expect(await savedReviews(page, raceId)).toHaveLength(0);
  const reload = page.waitForResponse('**/api/plugins/race-analysis/analysis');
  await dialog.getByRole('button', { name: 'Reload saved data' }).click();
  const refreshed: RaceAnalysis = await (await reload).json();
  await expect(dialog.getByText(/Saved data reloaded/)).toBeVisible();
  await expect(official).toHaveValue('6:42:08');
  await expect(stop).toHaveValue('5');
  expect(refreshed.course?.id).toBe(previous.courseId);
  expect(refreshed.estimate!.seconds).not.toBe(previous.estimate.seconds);
  await save.click();
  await expect(dialog).toHaveCount(0);
  const [saved] = await savedReviews(page, raceId);
  expect(saved.officialSeconds).toBe(24128);
  expect(saved.stations[0].stopSeconds).toBe(300);
  expect(saved.planned.estimate.seconds).toBe(refreshed.estimate!.seconds);
  expect(saved.planned.stations[0].arrival).not.toEqual(previous.stations[0].arrival);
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

test(
  'the review works by keyboard on a 320 px screen without overflow',
  { tag: '@smoke' },
  async ({ page, baseURL }) => {
    await signIn(page, 'dark');
    const raceId = await plannedPastRace(page, baseURL!);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('tab', { name: 'Race day', exact: true }).focus();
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
  },
);

for (const theme of ['light', 'dark']) {
  test(`adds, edits and deletes a lesson, each saved on its own (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const raceId = await pastRace(page, baseURL!);
    await openReview(page, raceId);
    await page.getByRole('button', { name: 'Start the review' }).click();
    await expect(page.getByRole('heading', { name: 'Lessons for the next race' })).toBeVisible();
    await expect(page.getByText('No lesson yet.')).toBeVisible();

    await page.getByRole('button', { name: 'Add lesson' }).click();
    await page.getByLabel('Kind').selectOption('change');
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: 'Lesson' })
      .fill('  Leave La Combe with 1.5 L  ');
    await page.getByRole('button', { name: 'Save lesson' }).click();
    await expect(page.getByText('Leave La Combe with 1.5 L')).toBeVisible();
    expect((await savedReviews(page, raceId))[0].lessons).toMatchObject([
      { kind: 'change', text: 'Leave La Combe with 1.5 L' },
    ]);

    await page.getByRole('button', { name: 'Add lesson' }).click();
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: 'Lesson' })
      .fill('Start at plan pace');
    await page.getByRole('button', { name: 'Save lesson' }).click();
    await expect(page.getByText('Start at plan pace')).toBeVisible();

    await page.getByLabel(/Actions for the repeat lesson/).selectOption('edit');
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Lesson' })).toHaveValue(
      'Start at plan pace',
    );
    await page.getByRole('dialog').getByRole('textbox', { name: 'Lesson' }).fill('   ');
    await page.getByRole('button', { name: 'Save lesson' }).click();
    await expect(page.getByText('Write the lesson, or use Delete to remove it.')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(
      (await savedReviews(page, raceId))[0].lessons.map((lesson: { text: string }) => lesson.text),
    ).toEqual(['Leave La Combe with 1.5 L', 'Start at plan pace']);
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: 'Lesson' })
      .fill('Start slower than plan pace');
    await page.getByRole('button', { name: 'Save lesson' }).click();
    await expect(page.getByText('Start slower than plan pace')).toBeVisible();
    expect(
      (await savedReviews(page, raceId))[0].lessons.map((lesson: { text: string }) => lesson.text),
    ).toEqual(['Leave La Combe with 1.5 L', 'Start slower than plan pace']);

    await page.getByLabel(/Actions for the change lesson/).selectOption('delete');
    await expect(page.getByText('Leave La Combe with 1.5 L')).toHaveCount(0);
    expect(
      (await savedReviews(page, raceId))[0].lessons.map((lesson: { text: string }) => lesson.text),
    ).toEqual(['Start slower than plan pace']);
    expect(await fitsWidth(page)).toBe(true);
  });
}

test('shows the last lesson slot and keeps both entries until the owner chooses one', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const raceId = await pastRace(page, baseURL!);
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('button', { name: 'Add lesson' })).toBeVisible();
  await updateReview(page, baseURL!, raceId, {
    lessons: Array.from({ length: 19 }, (_, i) => ({
      id: randomUUID(),
      kind: 'repeat',
      text: 'Lesson ' + i,
    })),
  });
  await page.reload();
  await page.getByRole('button', { name: 'Edit result', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/One lesson left/)).toBeVisible();
  await dialog.getByLabel('Repeat next time').fill('Even start');
  const change = dialog.getByLabel('Change next time');
  await change.fill('Carry less');
  const save = dialog.getByRole('button', { name: 'Save result' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Only one lesson fits');
  await expect(change).toBeFocused();
  await expect(dialog.getByLabel('Repeat next time')).toHaveValue('Even start');
  await change.clear();
  await save.click();
  await expect(dialog).toHaveCount(0);
  const [saved] = await savedReviews(page, raceId);
  expect(saved.lessons).toHaveLength(20);
  expect(saved.lessons.at(-1).text).toBe('Even start');
});

test('the lessons work by keyboard on a 320 px screen without overflow', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const raceId = await pastRace(page, baseURL!);
  await page.setViewportSize({ width: 320, height: 700 });
  await openReview(page, raceId);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await page.getByRole('button', { name: 'Add lesson' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Kind')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.type(
    'A lesson written with the keyboard only, long enough to wrap ' + 'word '.repeat(30),
  );
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole('button', { name: 'Save lesson' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/A lesson written with the keyboard only/)).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  expect((await savedReviews(page, raceId))[0].lessons).toHaveLength(1);
});

test('switching outcomes preserves draft clocks and allows explicitly clearing them for a DNF', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = await pastRace(page, baseURL!);
  await page.goto('/races?race=' + id);
  await page.getByRole('button', { name: 'Record result', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record result' });
  const finish = dialog.getByLabel('Finish time', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save result' });
  await dialog.getByRole('radio', { name: 'Finished', exact: true }).check();
  await dialog.getByText('Watch and race clocks').click();
  await finish.fill('09:32');
  await dialog.getByRole('radio', { name: 'Did not start' }).check();
  await save.click();
  await expect(finish).toBeFocused();
  await expect(finish).toHaveValue('09:32');
  await expect(dialog.getByRole('alert')).toContainText('Clear the finish clock');
  await finish.fill('');
  await dialog.getByRole('radio', { name: /Did not finish/ }).check();
  await dialog.getByLabel(/Partial distance/).fill('3.75');
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Race result', { exact: true })).toContainText('Did not finish');
  expect((await savedReviews(page, id))[0]).toMatchObject({
    outcome: 'didNotFinish',
    partialDistanceMeters: 3750,
    finishedAt: null,
    planned: null,
  });
});

test('result-only review shows entered times without a fictional comparison', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const server = await serveRaceDay(page);
  server.pendingProposals = 1;
  const id = await pastRace(page, baseURL!);
  await openReview(page, id);
  await page.getByRole('button', { name: 'Start the review' }).click();
  await page.getByRole('button', { name: 'Edit result' }).click();
  await page.getByRole('radio', { name: 'Did not start' }).check();
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByText('The finish is marked “Not reached”.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit result' }).click();
  await page.getByRole('radio', { name: 'Finished' }).check();
  await page.getByLabel('Start time', { exact: true }).fill('08:00');
  await page.getByLabel('Finish time', { exact: true }).fill('08:27');
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  const facts = page.getByLabel('Race result', { exact: true });
  await expect(facts).toContainText('27m');
  await expect(facts).toContainText('08:27');
  await expect(facts).not.toContainText(/plan 0m|Unknown · you entered/);
  await expect(page.getByText('An assistant proposal is waiting')).toBeVisible();
  await expect(page.getByText(/frozen copy of the plan/)).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(
    'quick race result · ' + theme + ' · validation, retry, watch clocks and history',
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      const id = await pastRace(page, baseURL!);
      const server = await serveRaceDay(page);
      server.durationSeconds = 6252;
      await page.goto('/races?history=1&year=all&raceIds=' + id);
      await page.getByRole('button', { name: 'Record result', exact: true }).press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Record result' });
      await dialog.getByRole('radio', { name: 'Finished', exact: true }).check();
      await dialog.getByLabel('Official time', { exact: true }).fill('1:42:08');
      await dialog.getByText('Placing and field sizes').click();
      await dialog.getByLabel('Overall place').fill('54');
      await dialog.getByLabel('Overall field size').fill('50');
      const save = dialog.getByRole('button', { name: 'Save result' });
      await save.click();
      await expect(dialog.getByRole('alert')).toContainText('field size');
      await dialog.getByLabel('Overall field size').fill('310');
      await expect
        .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);

      await dialog.getByText('Results link and lessons').click();
      await dialog.getByLabel('Satisfaction').fill('0');
      const factors = dialog.getByRole('group', { name: 'What limited you?' });
      await factors.getByRole('button', { name: 'Legs' }).press('Enter');
      await factors.getByRole('button', { name: 'Fueling' }).press('Space');
      await dialog.getByText('Checkpoints and nutrition').press('Enter');
      await dialog.getByLabel('Plain water (ml)').fill('250');
      await dialog.getByLabel('Stomach').selectOption('comfortable');
      await dialog.getByRole('button', { name: 'Add unplanned product' }).press('Enter');
      const fuelName = dialog.getByLabel('Unplanned product', { exact: true });
      await fuelName.fill('   ');
      await save.click();
      await expect(fuelName).toBeFocused();
      await expect(dialog.getByRole('alert')).toContainText('Enter a product name');
      await fuelName.fill('  Citrus  ');
      await dialog.getByLabel('Servings taken', { exact: true }).fill('2');
      await dialog.getByLabel('Carbohydrate per serving (g)').fill('25');
      await dialog.getByLabel('Fluid per serving (ml)').fill('250');
      await dialog.getByLabel('Repeat next time').fill('Even start');
      await page.route(
        '**/api/plugins/race-analysis/review-start',
        (route) =>
          route.fulfill({
            status: 503,
            json: { error: 'unavailable', message: 'Try saving again.' },
          }),
        { times: 1 },
      );
      await save.click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(factors.getByRole('button', { name: 'Fueling' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(dialog.getByLabel('Official time', { exact: true })).toHaveValue('1:42:08');
      await save.click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText('Even start', { exact: true })).toBeVisible();
      await page.reload();
      const facts = page.getByLabel('Race result', { exact: true });
      await expect(facts).toContainText('1:42:08');
      await expect(facts).toContainText('54 of 310');
      await expect(facts).toContainText('0/10');
      await expect(facts).toContainText('Legs, Fueling');
      await expect(page.locator('.fuel-intake')).toContainText('50 g');
      await expect(page.locator('.fuel-intake')).toContainText('750 ml');
      await expect(page.locator('.fuel-detail')).toContainText('Comfortable');
      await page.getByRole('button', { name: 'Edit result', exact: true }).click();
      const edit = page.getByRole('dialog');
      await edit
        .getByRole('combobox', { name: 'Watch activity', exact: true })
        .selectOption(watchActivityId);
      await edit.getByRole('button', { name: 'Use the watch times' }).click();
      await expect(edit.getByLabel('Official time', { exact: true })).toHaveValue('1:42:08');
      await edit.getByRole('button', { name: 'Save result' }).click();
      await expect(facts).toContainText('1:44:12');
      await expect(facts).toContainText('2:04 longer');
      await page.goto('/races?history=1&year=all&raceIds=' + id);
      await expect(page.locator('article.rh-row')).toContainText('1:42:08');
      await expect(page.locator('article.rh-row')).toContainText('Official');
    },
  );
}
