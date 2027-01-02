import { openPlanHistory } from './plan-picker';
import { navigate } from './navigation';
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  AppleHealthStatus,
  WorkspaceEnvelope,
  WorkspaceState,
} from '@athlete-panel/contracts';
import {
  appleBatch,
  appleBeltRun,
  appleConnectionTest,
  appleHeartRate,
  appleRoutePoints,
  appleWorkout,
  appleWorkoutDate,
} from '../fixtures/apple-health';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';
import { chooseHistoryDate } from './history-picker';

const zonesOperation = '/api/plugins/apple-health/heart-rate-zones';

let uploadedSource: string | undefined;

test.afterEach(async ({ page, baseURL }) => {
  if (!uploadedSource) return;
  const response = await page.request.post('/api/plugins/apple-health/set-source', {
    headers: { Origin: baseURL! },
    data: { name: uploadedSource, excluded: true },
  });
  uploadedSource = undefined;
  expect(response.ok(), await response.text()).toBe(true);
});

async function disconnectApple(page: Page, origin: string) {
  const response = await page.request.post('/api/plugins/apple-health/disconnect', {
    headers: { Origin: origin },
    data: {},
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function viewMetrics(page: Page) {
  await page.locator('.recording-rows button').first().click();
  return page.getByRole('dialog', { name: /Heart rate & elevation|Measurements/i });
}
async function checkWatchReadings(
  page: Page,
  origin: string,
  headers: Record<string, string>,
  dialog: Locator,
) {
  const fonte = `Synthetic HR ${randomUUID().slice(0, 8)}`;
  const upload = await page.request.post('/api/apple-health/workouts', {
    headers,
    data: appleBatch({
      allenamenti: [
        appleWorkout(3, {
          uuid: randomUUID(),
          fonte,
          attivita: 'swimming',
          inizio: `${appleWorkoutDate}T16:00:00Z`,
          fine: `${appleWorkoutDate}T16:45:00Z`,
        }),
      ],
      campioni: Array.from({ length: 270 }, (_, i) =>
        appleHeartRate(1, i * 10, 148, { uuid: randomUUID(), fonte }),
      ),
    }),
  });
  expect(upload.status(), await upload.text()).toBe(204);
  try {
    // A different writer contributes immediately without another owner action.
    await page.goto('/calendar');
    await goToCalendarDate(page, appleWorkoutDate);
    const zones = page.waitForResponse(`**${zonesOperation}`);
    await page.getByRole('button', { name: 'Open activity Running', exact: true }).click();
    await viewMetrics(page);
    expect((await (await zones).json()).status).toMatch(/^(ready|needs-zones)$/);
    await expect(dialog.getByText(/heart-rate zones/i).first()).toBeVisible();
  } finally {
    const response = await page.request.post('/api/plugins/apple-health/set-source', {
      headers: { Origin: origin },
      data: { name: fonte, excluded: true },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
}

async function expectRunningZones(dialog: Locator) {
  const chart = dialog.getByRole('region', { name: 'Heart-rate zones' });
  await expect(
    chart.getByText('Athlete Panel running zones · Share of covered time'),
  ).toBeVisible();
  await expect(chart.getByText('Covered 45s of 45m elapsed (1.7%)')).toBeVisible();
  await expect(chart.getByText('≤ 140 bpm', { exact: true })).toBeVisible();
  await expect(chart.getByText('>140 to 160 bpm', { exact: true })).toBeVisible();
  await expect(chart.getByText('> 160 bpm', { exact: true })).toBeVisible();
  await expect(chart.getByText('20s', { exact: true })).toBeVisible();
  await expect(chart.getByText('44.4%', { exact: true })).toBeVisible();
  expect(await chart.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const track = chart.locator('.activity-zone-track').first();
  await expect(track).toBeVisible();
  expect(await track.evaluate((element) => element.clientWidth)).toBeGreaterThan(64);
  return chart;
}

test('shows one line and the setup steps until an iPhone is paired, then folds the setup', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await disconnectApple(page, baseURL!);
  await page.route('**/api/plugins/apple-health/status', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), sources: [] } });
  });
  await page.goto('/apple-health');
  await expect(page.getByText('Not connected', { exact: true })).toBeVisible();
  await expect(page.getByText('Last workout upload', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Recording sources' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh status' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View activities' })).toHaveCount(0);
  await expect(page.getByText(/^Install\s+Sync for Health/)).toBeVisible();

  await page.getByRole('button', { name: 'Create upload token', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Upload token', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh status' })).toBeVisible();
  await expect(page.getByText('Waiting for iPhone test', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy token' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'View activities' })).toHaveCount(0);
  await expect(page.getByText('Last workout upload', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText('Waiting for iPhone test', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rotate upload token' })).toBeHidden();
  await page.getByText('Set up the iPhone', { exact: true }).click();
  const rotate = page.getByRole('button', { name: 'Rotate upload token' });
  const prompt = page.getByRole('alertdialog');
  await rotate.click();
  await expect(prompt).toContainText('current token will stop working');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(rotate).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Upload token', exact: true })).toHaveCount(0);
  const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
  await disconnect.click();
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(disconnect).toBeFocused();
  await disconnect.click();
  await prompt.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByText('Not connected', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Disconnected. Imported workouts are still in your history.'),
  ).toBeVisible();
});

test('reviewing Apple Health uploads distinguishes tests, missing history and excluded sources', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, 'light');
  const status: AppleHealthStatus = {
    connected: true,
    uploadUrl: 'https://training.example/api/apple-health/workouts',
    testedAt: '2026-01-03T11:00:00Z',
    lastUploadAt: null,
    importedFrom: null,
    importedTo: null,
    recordsHistoryVersion: '1',
    heartRateReviews: [],
    sources: [],
    lastBatch: null,
    unresolvedIssues: { count: 0, messages: [] },
    error: null,
  };
  let unavailable = false;
  await page.route('**/api/plugins/apple-health/status', (route) =>
    unavailable
      ? route.fulfill({ status: 503, json: { error: 'Could not refresh upload status.' } })
      : route.fulfill({ json: status }),
  );
  await page.goto('/apple-health');
  const view = page.getByRole('link', { name: 'View activities' });
  const refresh = page.getByRole('button', { name: 'Refresh status' });
  await expect(page.getByText('Connection tested', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting for workouts')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Heart-rate readings to review' })).toHaveCount(0);
  expect(
    await page
      .locator('.apple-health-page')
      .evaluate((page) =>
        Array.from(page.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() === '0',
        ),
      ),
  ).toBe(false);

  await expect(page.getByText('No dates yet')).toBeVisible();
  await expect(view).toHaveCount(0);
  await page.getByText('Missing workouts?', { exact: true }).press('Enter');
  await expect(page.getByText('Resend the whole history', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rotate upload token' })).toBeHidden();

  status.lastUploadAt = '2026-01-03T12:00:00Z';
  status.importedFrom = '2025-12-29';
  status.importedTo = '2026-01-02';
  status.sources = [
    { name: 'Strava', excluded: true },
    { name: 'Watchletic', excluded: false },
  ];
  status.lastBatch = {
    imported: 0,
    removed: 0,
    excluded: 1,
    issueCount: 2,
    issues: ['Invalid route'],
  };
  await refresh.click();
  const dates = page.getByText('29 Dec 2025 – 2 Jan 2026', { exact: true });
  await expect(dates).toBeVisible();
  await expect(page.getByText('0 saved · 0 removed · 1 excluded')).toBeVisible();
  await expect(page.getByText(/Strava is excluded/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Include Strava' })).toBeVisible();
  await page.getByText('Issues in last batch (2)', { exact: true }).click();
  await expect(page.getByText('Invalid route')).toBeVisible();
  await expect(page.getByText('Showing 1 of 2 issues.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  unavailable = true;
  await refresh.click();
  const alert = page.getByRole('main').getByRole('alert');
  await expect(alert).toContainText('Could not refresh upload status.');
  await expect(dates).toBeVisible();
  unavailable = false;
  status.importedFrom = status.importedTo;
  await refresh.click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByText('2 Jan 2026', { exact: true })).toBeVisible();
  await view.click();
  await expect(page).toHaveURL(/\/activities$/);
  await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible();
});

for (const theme of ['dark', 'light'] as const) {
  test(
    `pairs an iPhone, opens Apple workout zones and downloads its route in ${theme}`,
    { tag: '@smoke' },
    async ({ page, baseURL, request }, info) => {
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 650 });
      await signIn(page, theme);
      await page.goto('/apple-health');
      await expect(page.getByRole('heading', { name: 'Apple Health', exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const setupFold = page.locator('details.apple-setup-fold');
      await expect(setupFold).toBeVisible();
      if (!(await setupFold.evaluate((fold: HTMLDetailsElement) => fold.open)))
        await setupFold.locator('summary').click();
      const issue = page.getByRole('button', { name: /^(Create|Rotate) upload token$/ });
      const rotating = (await issue.innerText()).includes('Rotate');
      await issue.click();
      if (rotating)
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Rotate upload token' })
          .click();
      const token = page.getByRole('textbox', { name: 'Upload token', exact: true });
      await expect(token).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
      const headers = { Authorization: `Bearer ${await token.inputValue()}` };
      const upload = (data: unknown) =>
        page.request.post('/api/apple-health/workouts', { headers, data });
      expect((await upload(appleConnectionTest)).status()).toBe(204);
      await page.getByRole('button', { name: 'Refresh status' }).click();
      await expect(page.getByText('Connection tested', { exact: true })).toBeVisible();

      const source = `Synthetic Watch ${randomUUID().slice(0, 8)}`;
      expect(
        (
          await upload(
            appleBatch({
              allenamenti: [
                appleWorkout(1, { uuid: randomUUID(), fonte: source, percorso: appleRoutePoints }),
                appleWorkout(2, {
                  uuid: randomUUID(),
                  fonte: source,
                  attivita: 'lap_swimming',
                  inizio: `${appleWorkoutDate}T14:00:00Z`,
                  fine: `${appleWorkoutDate}T14:45:00Z`,
                }),
              ],
            }),
          )
        ).status(),
      ).toBe(204);
      uploadedSource = source;
      await page.getByRole('button', { name: 'Refresh status' }).click();
      await expect(page.getByRole('button', { name: `Exclude ${source}` })).toBeVisible();
      await page.goto('/calendar');
      await goToCalendarDate(page, appleWorkoutDate);
      const card = page.getByRole('button', { name: 'Open activity Running', exact: true });
      await expect(card).toContainText('Apple Health');
      const week = page.locator('.calendar-week').filter({ has: card });
      await week.getByRole('button', { name: /^Expand summary/ }).click();
      await week.getByRole('button', { name: 'Show details' }).click();
      await expect(
        week.getByRole('button', { name: 'View recorded session Running', exact: true }),
      ).toContainText('Apple Health');
      const withoutReadings = page.waitForResponse(`**${zonesOperation}`);
      await card.click();
      const calendarDetails = await viewMetrics(page);
      expect(await (await withoutReadings).json()).toEqual({ status: 'unavailable' });
      await expect(calendarDetails).toContainText(`Apple Health · ${source}`);
      await expect(calendarDetails.getByText('Average pace', { exact: true })).toBeVisible();
      await expect(calendarDetails.getByText('171 bpm', { exact: true })).toBeVisible();
      await expect(calendarDetails.getByRole('region', { name: 'Heart-rate zones' })).toHaveCount(
        0,
      );
      await checkWatchReadings(page, baseURL!, headers, calendarDetails);
      const downloaded = page.waitForEvent('download');
      await calendarDetails.getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('button', { name: 'Download GPX', exact: true }).click();
      expect((await downloaded).suggestedFilename()).toBe(`apple-health-${appleWorkoutDate}.gpx`);

      const profileSnapshot = async () => {
        const response = await page.request.get(
          `/api/workspace?from=${appleWorkoutDate}&to=${appleWorkoutDate}`,
        );
        return ((await response.json()) as { state: WorkspaceState }).state;
      };
      const state = await profileSnapshot();
      const profile = state.profile!;
      const activity = state.activities.find(
        (item) => item.sport === 'running' && item.appleHealth?.recordingSource === source,
      )!;
      const denied = await request.post(zonesOperation, {
        headers: { ...headers, Origin: baseURL! },
        data: { activityId: activity.id },
      });
      expect(denied.status()).toBe(401);
      const setZones = async (heartRateZones: typeof profile.heartRateZones) =>
        ownerCommand(page, baseURL!, {
          action: 'profile.set',
          expectedRevision: (await profileSnapshot()).profile!.revision,
          values: { heartRateZones },
        });
      try {
        await setZones({ ...profile.heartRateZones, running: [] });
        const samples = [
          [0, 140],
          [10, 160],
          [30, 170],
          [45, 171],
          [100, 140],
        ] as const;
        const uploaded = await upload(
          appleBatch({
            campioni: samples.map(([seconds, bpm]) =>
              appleHeartRate(1, seconds, bpm, { uuid: randomUUID(), fonte: source }),
            ),
          }),
        );
        expect(uploaded.status(), await uploaded.text()).toBe(204);

        const openActivities = async () => {
          await page.goto('/activities');
          await chooseHistoryDate(page, appleWorkoutDate);
          await page.getByRole('button', { name: 'View Running', exact: true }).click();
          await page.getByRole('button', { name: 'More actions' }).click();
          await expect(
            page.getByRole('button', { name: 'Link a workout', exact: true }),
          ).toBeEnabled();
          await page.getByRole('button', { name: 'Done', exact: true }).click();
          return viewMetrics(page);
        };
        await page.route('**/api/workspace?*', async (route) => {
          const response = await route.fetch();
          const body: WorkspaceEnvelope = await response.json();
          const plugins = body.plugins.filter((plugin) => plugin.id !== 'athlete');
          await route.fulfill({ response, json: { ...body, plugins } });
        });
        const withoutSettings = await openActivities();
        await expect(
          withoutSettings.getByText('Heart-rate zones for running haven’t been set.'),
        ).toBeVisible();
        await expect(
          withoutSettings.getByRole('link', { name: 'Settings → Profile & zones' }),
        ).toHaveCount(0);
        await page.unroute('**/api/workspace?*');

        const details = await openActivities();
        await expect(details.getByRole('button', { name: 'Saving…', exact: true })).toHaveCount(0);
        await details.getByRole('link', { name: 'Settings → Profile & zones' }).click();
        await expect(page.getByRole('tab', { name: 'Profile & zones', exact: true })).toBeVisible();
        await page.getByLabel('Running heart-rate zones').fill('140, 160');
        await page.getByRole('button', { name: 'Save profile', exact: true }).click();
        await expect(page.getByText('Profile saved.', { exact: true })).toBeVisible();
        const activitiesChart = await expectRunningZones(await openActivities());
        await expect(activitiesChart).toBeVisible();

        await page.goto('/calendar');
        await goToCalendarDate(page, appleWorkoutDate);
        if (theme === 'dark')
          await page.route(`**${zonesOperation}`, (route) => route.fulfill({ status: 503 }), {
            times: 1,
          });
        await card.click();
        await viewMetrics(page);
        if (theme === 'dark') {
          await expect(calendarDetails.getByText('Heart-rate zones couldn’t load.')).toBeVisible();
          await calendarDetails.getByRole('button', { name: 'Retry', exact: true }).click();
        }
        const calendarChart = await expectRunningZones(calendarDetails);
        await expect(calendarChart).toBeVisible();

        const zoneRequests: string[] = [];
        page.on('request', (req) => {
          if (req.url().endsWith(zonesOperation)) zoneRequests.push(req.url());
        });
        await page.goto('/activities');
        await chooseHistoryDate(page, appleWorkoutDate);
        await page.getByRole('button', { name: 'View Pool swimming', exact: true }).click();
        const swim = await viewMetrics(page);
        await expect(swim.getByText(`Apple Health · ${source}`)).toBeVisible();
        await expect(swim.getByRole('region', { name: 'Heart-rate zones' })).toHaveCount(0);

        // A disabled plugin keeps its imported activities available in both owner screens.
        await page.route('**/api/workspace?*', async (route) => {
          const response = await route.fetch();
          const body: WorkspaceEnvelope = await response.json();
          const plugins = body.plugins.map((p) =>
            p.id === 'apple-health' ? { ...p, enabled: false } : p,
          );
          await route.fulfill({ response, json: { ...body, plugins } });
        });
        const disabledDetails = await openActivities();
        await expect(disabledDetails.getByText(`Apple Health · ${source}`)).toBeVisible();
        await expect(disabledDetails.getByRole('region', { name: 'Heart-rate zones' })).toHaveCount(
          0,
        );
        await page.goto('/calendar');
        await goToCalendarDate(page, appleWorkoutDate);
        await card.click();
        await viewMetrics(page);
        await expect(calendarDetails.getByText(`Apple Health · ${source}`)).toBeVisible();
        await expect(calendarDetails.getByRole('region', { name: 'Heart-rate zones' })).toHaveCount(
          0,
        );
        expect(zoneRequests).toEqual([]);
      } finally {
        await page.unrouteAll({ behavior: 'wait' });
        await setZones(profile.heartRateZones);
      }

      await page.goto('/apple-health');
      const exclude = page.getByRole('button', { name: `Exclude ${source}` });
      const include = page.getByRole('button', { name: `Include ${source}` });
      const confirmation = page.getByRole('alertdialog', { name: `Exclude ${source}?` });
      const cancel = confirmation.getByRole('button', { name: 'Cancel' });
      const confirm = confirmation.getByRole('button', { name: 'Exclude source' });
      const writes: unknown[] = [];
      page.on('request', (req) => {
        if (req.url().endsWith('/api/plugins/apple-health/set-source'))
          writes.push(req.postDataJSON());
      });
      await exclude.click();
      await expect(cancel).toBeFocused();
      await expect(confirmation).toContainText('return to Planned');
      await expect(confirmation).toContainText('Resend the whole history');
      await expect(confirmation).not.toContainText('Strava-only');
      await cancel.click();
      await expect(exclude).toBeFocused();
      await exclude.click();
      await page.keyboard.press('Escape');
      await expect(exclude).toBeFocused();
      expect(writes).toEqual([]);
      await exclude.click();
      await confirm.click();
      await expect(include).toBeFocused();
      expect(writes).toEqual([{ name: source, excluded: true }]);
      await page.goto('/calendar');
      await goToCalendarDate(page, appleWorkoutDate);
      await expect(card).toHaveCount(0);
      await page.goto('/apple-health');
      await include.click();
      await expect(exclude).toBeVisible();
      await expect(
        page.getByRole('status').filter({ hasText: 'Resend the whole history' }),
      ).toBeVisible();
      expect(writes).toEqual([
        { name: source, excluded: true },
        { name: source, excluded: false },
      ]);
    },
  );
}

test('warns about Strava-only workouts and keeps an exclusion error in the dialog', async ({
  page,
}) => {
  await signIn(page, 'dark');
  await page.route('**/api/plugins/apple-health/status', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        sources: [{ name: 'Strava', excluded: false }],
      },
    });
  });
  await page.route('**/api/plugins/apple-health/set-source', (route) =>
    route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } }),
  );
  await page.goto('/apple-health');
  const exclude = page.getByRole('button', { name: 'Exclude Strava' });
  await exclude.click();
  const prompt = page.getByRole('alertdialog', { name: 'Exclude Strava?' });
  await expect(prompt).toContainText('Strava-only workouts');
  await expect(prompt).toContainText('Apple Health on your iPhone stays unchanged');
  const confirm = prompt.getByRole('button', { name: 'Exclude source' });
  await confirm.click();
  await expect(prompt.getByRole('alert')).toBeVisible();
  await expect(confirm).toBeEnabled();
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(exclude).toBeFocused();
  await expect(page.getByRole('button', { name: 'Include Strava' })).toHaveCount(0);
});

test('shows an automatic Apple link, a rejected correction and prior annotations after deletion', async ({
  page,
  baseURL,
}, info) => {
  const mobile = info.project.name === 'mobile';
  await signIn(page, mobile ? 'dark' : 'light');
  const origin = baseURL!;
  const issued = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: origin },
    data: {},
  });
  expect(issued.ok()).toBe(true);
  const { token } = await issued.json();
  const upload = async (overrides: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(overrides),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
  const id = randomUUID();
  const uuid = randomUUID();
  const date = mobile ? '2020-11-18' : '2020-11-17';
  const workspace = async () => {
    const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    return ((await response.json()) as WorkspaceEnvelope).state;
  };
  const title = `Watch session ${id.slice(0, 8)}`;
  const run = appleWorkout(1, { uuid, inizio: date + 'T10:00:00Z', fine: date + 'T10:45:00Z' });
  await ownerCommand(page, origin, {
    action: 'workout.create',
    values: { id, title, sport: 'running', schedule: { kind: 'independent', date } },
  });
  await upload({ allenamenti: [run] });
  const state = await workspace();
  const activity = state.activities.find((item) => item.externalId === `apple-health:${uuid}`)!;
  expect(state.workouts.find((workout) => workout.id === id)?.completion).toMatchObject({
    source: 'apple-health',
    linkMethod: 'automatic',
    activityId: activity.id,
  });
  await ownerCommand(page, origin, {
    action: 'workout.complete',
    id,
    expectedRevision: 2,
    values: {
      status: 'partial',
      performedDate: date,
      notes: 'Steady effort uphill',
      rpe: 7,
      reason: 'Stopped at the summit',
    },
  });
  await page.goto('/calendar');
  await goToCalendarDate(page, date);
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  const view = page.getByRole('button', { name: /Apple Health Linked automatically/ });
  await view.click();
  const recording = page.getByRole('dialog', { name: activity.title, exact: true });
  await expect(recording.getByRole('button', { name: /Apple Health .*Read-only/ })).toBeVisible();
  await recording.getByRole('button', { name: 'Back to workout' }).click();
  await expect(view).toBeFocused();
  await page.getByRole('button', { name: 'More actions' }).click();
  const unlink = page
    .getByRole('dialog', { name: 'More actions' })
    .getByRole('button', { name: 'Unlink activity' });
  await unlink.click();
  const confirmation = page.getByRole('alertdialog', { name: 'Unlink Apple Health activity?' });
  await expect(confirmation).toContainText('The imported Apple Health activity will be kept.');
  await confirmation.getByRole('button', { name: 'Keep linked' }).click();
  await expect(unlink).toBeFocused();
  await upload({ inviato: '2026-11-28T10:00:00Z', allenamenti: [{ ...run, attivita: 'cycling' }] });
  const otherUuid = randomUUID();
  await upload({ allenamenti: [{ ...run, uuid: otherUuid, attivita: 'archery' }] });
  await page.goto('/activities');
  await chooseHistoryDate(page, date);
  const archery = page.getByRole('button', { name: 'View Archery', exact: true });
  await expect(archery).toBeVisible();
  const initialRefresh = page.waitForResponse(
    (res) => res.url().includes('/api/workspace?') && res.ok(),
  );
  await navigate(page, 'Apple Health');
  await initialRefresh;
  await page.getByText('Unresolved workout issues (1)', { exact: true }).click();
  await expect(page.getByText(new RegExp(`linked to “${title}”`))).toBeVisible();

  await upload({ eliminati: [uuid, otherUuid] });
  await page.getByRole('button', { name: 'Refresh status' }).click();
  await expect(page.getByLabel('Workout imports')).toContainText('2 removed');
  await expect(page.getByText(/Unresolved workout issues/)).toHaveCount(0);
  await navigate(page, 'Activities');
  await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible();
  await expect(archery).toHaveCount(0);
  await navigate(page, 'Training plans');
  await openPlanHistory(page);
  await expect(
    page.getByText(`Automatically linked Apple Health activity to ${title}`, { exact: true }),
  ).toBeVisible();
  const entry = page
    .locator('.training-history-entry')
    .filter({ hasText: 'Apple Health deleted an activity' })
    .first();
  await entry.getByRole('button', { name: 'View details' }).click();
  await expect(entry.getByRole('heading', { name: title })).toBeVisible();
  await expect(entry.getByText('Steady effort uphill', { exact: false })).toBeVisible();
  await expect(entry.getByText('Stopped at the summit', { exact: false })).toBeVisible();
  await expect(entry.getByText('7 / 10', { exact: false })).toBeVisible();
  await expect(entry.locator('dd').filter({ hasText: 'Before: Partial' })).toContainText(
    'After: Planned',
  );
  const restored = (await workspace()).workouts.find((workout) => workout.id === id)!;
  await ownerCommand(page, origin, {
    action: 'workout.delete',
    id,
    expectedRevision: restored.revision,
  });
});

for (const theme of ['light', 'dark'] as const) {
  const source = theme === 'light' ? 'WorkOutDoors' : 'Apple Watch';
  test(`keeps ${source}, a separate Strava session and an undoable match in ${theme}`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const issued = await page.request.post('/api/plugins/apple-health/issue-token', {
      headers: { Origin: baseURL! },
      data: {},
    });
    expect(issued.ok()).toBe(true);
    const { token } = await issued.json();
    const day = (info.project.name === 'mobile' ? 20 : 10) + (theme === 'light' ? 1 : 2);
    const date = `2020-10-${day}`;
    const run = appleWorkout(1, {
      uuid: randomUUID(),
      fonte: source,
      inizio: date + 'T09:00:00Z',
      fine: date + 'T09:45:00Z',
      durata_s: theme === 'light' ? 1500 : 2700,
    });
    const strava = { ...run, fonte: 'Strava', durata_s: 2700 };
    const copies =
      theme === 'light'
        ? ['01', '01', '13'].map((seconds) => ({
            ...strava,
            uuid: randomUUID(),
            inizio: date + 'T09:00:' + seconds + 'Z',
            fine: date + 'T09:45:' + seconds + 'Z',
            metadati: { HKIndoorWorkout: '1' },
          }))
        : [{ ...strava, uuid: randomUUID(), metadati: { HKIndoorWorkout: '1' } }];
    const solo = {
      ...strava,
      uuid: randomUUID(),
      inizio: date + 'T17:00:00Z',
      fine: date + 'T17:45:00Z',
    };
    const upload = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/apple-health/workouts', {
        headers: { Authorization: `Bearer ${token}` },
        data: appleBatch(data),
      });
      expect(response.status(), await response.text()).toBe(204);
    };
    const runs = page.getByRole('button', { name: /^View (Indoor running|Running)$/ });
    // Put the decision on the next page, outside the initial workspace response.
    const laterBatch =
      theme === 'dark'
        ? Array.from({ length: 50 }, (_, index) => {
            const time = (minutes: number) =>
              new Date(Date.UTC(2019, 0, index + 1, 9, minutes)).toISOString();
            const interval = { inizio: time(0), fine: time(45) };
            return [
              { ...run, ...interval, uuid: randomUUID() },
              { ...strava, ...interval, uuid: randomUUID() },
            ];
          }).flat()
        : [];
    const openRuns = async () => {
      await page.goto('/activities');
      await chooseHistoryDate(page, date);
    };
    try {
      await upload({ allenamenti: [...copies, solo] });
      await openRuns();
      await expect(runs).toHaveCount(copies.length + 1);
      await upload({ allenamenti: [run] });
      await openRuns();
      await expect(runs).toHaveCount(2);
      await runs.last().click();
      await expect(
        page.getByRole('button', { name: `Apple Health ${source} · Read-only`, exact: true }),
      ).toBeVisible();
      if (laterBatch.length) await upload({ allenamenti: laterBatch });
      await page.goto('/plans');
      await openPlanHistory(page);
      const entry = page
        .locator('.training-history-entry')
        .filter({
          hasText: `Kept the recording from ${source} and hid the Strava copy of Running on ${date}`,
        })
        .first();
      if (laterBatch.length) {
        await expect(entry).toHaveCount(0);
        await page.getByRole('button', { name: 'Older changes' }).click();
        await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
      }
      await entry.getByRole('button', { name: 'Undo', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
      await expect(entry).toContainText('Undone');
      if (laterBatch.length) await page.getByRole('button', { name: 'Newer changes' }).click();
      await expect(page.locator('.training-history-entry').first()).toContainText(
        'Undo unavailable',
      );
      await upload({ allenamenti: [...copies, solo, run] });
      await openRuns();
      await expect(runs).toHaveCount(3);
    } finally {
      await upload({
        eliminati: [...copies, solo, run, ...laterBatch].map((a) => a.uuid),
      });
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`automatically matches a belt and asks only when a second sensor competes in ${theme}`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const issued = await page.request.post('/api/plugins/apple-health/issue-token', {
      headers: { Origin: baseURL! },
      data: {},
    });
    expect(issued.ok()).toBe(true);
    const { token } = await issued.json();
    const upload = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/apple-health/workouts', {
        headers: { Authorization: `Bearer ${token}` },
        data: appleBatch(data),
      });
      expect(response.status(), await response.text()).toBe(204);
    };
    const date =
      '2021-06-' + ((info.project.name === 'mobile' ? 20 : 10) + (theme === 'light' ? 1 : 2));
    const { workout, belt, watch } = appleBeltRun();
    const at = (value: string) => value.replace(appleWorkoutDate, date);
    const run = {
      ...workout,
      uuid: randomUUID(),
      inizio: at(workout.inizio),
      fine: at(workout.fine),
      percorso: undefined,
    };
    const samples = [...belt, ...watch].map((s) => ({
      ...s,
      uuid: randomUUID(),
      inizio: at(s.inizio),
      fine: at(s.fine),
    }));
    const second = Array.from({ length: 501 }, (_, i) => {
      const s = appleHeartRate(i, 10 * i, 146);
      return {
        ...s,
        uuid: randomUUID(),
        fonte: 'Other sensor',
        inizio: at(s.inizio),
        fine: at(s.fine),
      };
    });
    try {
      await upload({ allenamenti: [run] });
      for (let i = 0; i < samples.length; i += 5000)
        await upload({ campioni: samples.slice(i, i + 5000) });
      await page.goto('/apple-health');
      const reminders = page.getByRole('region', { name: 'Heart-rate readings to review' });
      await expect(page.getByRole('heading', { name: 'Recording sources' })).toBeVisible();
      await expect(reminders).toHaveCount(0);
      await page.goto('/activities');
      await chooseHistoryDate(page, date);
      await page.getByRole('button', { name: 'View Running', exact: true }).first().click();
      await viewMetrics(page);
      const panel = page.getByRole('region', { name: 'Heart-rate source' });
      await expect(panel.getByText('Heart rate matched automatically')).toBeVisible();
      await expect(panel.getByText('Appareil Bluetooth')).toBeVisible();
      await expect(panel.getByText(/99.84%/)).toBeVisible();
      await expect(panel.getByText(/7 readings left out/)).toBeVisible();
      await expect(panel.getByText(/start expiring/)).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'Use for this workout' })).toHaveCount(0);
      await panel.getByRole('button', { name: 'Remove link' }).click();
      await panel.getByRole('button', { name: 'Remove from workout' }).click();
      await expect(panel.getByRole('button', { name: 'Use for this workout' })).toBeVisible();

      // A new workout without a previous withdrawal must ask before choosing
      // between independent, credible sensors.
      await upload({ eliminati: [run.uuid] });
      run.uuid = randomUUID();
      await upload({ allenamenti: [run], campioni: second });
      await page.goto('/apple-health');
      await reminders
        .getByRole('button', { name: /^Review / })
        .first()
        .click();
      const picker = reminders.getByRole('combobox', { name: 'Heart-rate sensor' });
      await expect(picker).toHaveValue('');
      await expect(reminders.getByText(/start expiring/)).toBeVisible();
      await expect(reminders.getByRole('button', { name: 'Use for this workout' })).toHaveCount(0);
      const option = picker.locator('option').filter({ hasText: 'Appareil Bluetooth' });
      await picker.selectOption({ value: (await option.getAttribute('value'))! });
      await expect(panel.getByText(/501 readings left out/)).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await panel.getByRole('button', { name: 'Use for this workout' }).press('Enter');
      await expect(panel.getByText('Heart rate attached')).toBeVisible();
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Recording sources' })).toBeVisible();
      await expect(reminders).toHaveCount(0);
    } finally {
      const ids = [run.uuid, ...[...samples, ...second].map((s) => s.uuid)];
      for (let i = 0; i < ids.length; i += 5000)
        await upload({ eliminati: ids.slice(i, i + 5000) });
      await disconnectApple(page, baseURL!);
    }
  });
}
