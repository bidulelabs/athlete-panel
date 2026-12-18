import { test, expect, type Page } from '@playwright/test';
import { chartsSummaryInputSchema } from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import { todayDate, todayWorkspace, todayWorkspaceWithoutData } from '../fixtures/today';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function openToday(
  page: Page,
  {
    theme = 'dark',
    state = todayWorkspace(),
    disabledPluginIds = [] as string[],
    chartsFailures = { remaining: 0 },
  } = {},
) {
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.clock.setFixedTime(new Date(`${todayDate}T12:00:00Z`));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    await route.fulfill({
      response,
      json: {
        ...envelope,
        plugins: envelope.plugins.map((plugin: { id: string; enabled: boolean }) => ({
          ...plugin,
          enabled: plugin.enabled && !disabledPluginIds.includes(plugin.id),
        })),
        state,
      },
    });
  });
  await page.route('**/api/plugins/charts/summary', async (route) => {
    if (chartsFailures.remaining > 0) {
      chartsFailures.remaining -= 1;
      return route.fulfill({ status: 503, json: { error: { message: 'Synthetic failure' } } });
    }
    const selection = chartsSummaryInputSchema.parse(route.request().postDataJSON());
    await route.fulfill({ json: chartsSummary(state, selection) });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

const fact = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });
const factTitles = ['Sleep', 'Next race', 'Overnight heart rate', 'Training load'];

async function takeScreenshots(page: Page, project: string, theme: string, name: string) {
  const viewport = page.viewportSize()!;
  await page.mouse.move(-1, -1);
  await page.setViewportSize({
    width: viewport.width,
    height: await page.evaluate(() => document.documentElement.scrollHeight),
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `.runtime/today/${name}-${project}-${theme}.png` });
  await page.setViewportSize(viewport);
  if (project !== 'mobile') return;
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `.runtime/today/${name}-320-${theme}.png`, fullPage: true });
}

for (const theme of ['dark', 'light'] as const)
  test(`names the day and gathers the facts of every plugin with today's workouts (${theme})`, async ({
    page,
  }, info) => {
    await openToday(page, { theme });
    await expect(
      page.getByRole('heading', { name: 'Wednesday 16 January: 2 workouts planned.' }),
    ).toBeVisible();
    await expect(fact(page, 'Sleep')).toContainText(
      'Last night 7h 30m, against a 30-night average of 7h 23m.',
    );
    await expect(fact(page, 'Next race')).toHaveText(/Winter 10 km, 4 February: 2 weeks to go\./);
    await expect(fact(page, 'Overnight heart rate')).toContainText(
      'Resting heart rate. Last 7 nights average 49 bpm, inside your usual range of 47 to 51 bpm.',
    );
    await expect(fact(page, 'Overnight heart rate')).toContainText(
      'Heart rate variability (HRV). Last 7 nights average 58 ms, inside your usual range of 53 to 60 ms.',
    );
    await expect(fact(page, 'Training load')).toContainText(
      'Last 7 days average 65 a day, the same as your 42-day average of 65.',
    );
    await expect(page.getByRole('main')).not.toContainText(/readiness|score|on track|ratio/i);
    const workouts = page.getByRole('region', { name: 'Workouts', exact: true });
    await expect(workouts.getByRole('button', { name: 'Open Easy run' })).toBeVisible();
    await expect(workouts.getByRole('button', { name: 'Open Hill repeats' })).toBeVisible();
    await takeScreenshots(page, info.project.name, theme, 'full');
  });

test('adds nothing for a plugin that is switched off and keeps the other facts', async ({
  page,
}) => {
  await openToday(page, { disabledPluginIds: ['charts'] });
  await expect(fact(page, 'Sleep')).toBeVisible();
  await expect(fact(page, 'Next race')).toBeVisible();
  await expect(fact(page, 'Overnight heart rate')).toHaveCount(0);
  await expect(fact(page, 'Training load')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openToday(page, { disabledPluginIds: ['health', 'race-analysis'] });
  await expect(fact(page, 'Sleep')).toHaveCount(0);
  await expect(fact(page, 'Next race')).toHaveCount(0);
  await expect(fact(page, 'Overnight heart rate')).toBeVisible();
  await expect(fact(page, 'Training load')).toBeVisible();
});

test('keeps the sentence and the workouts when every fact plugin is off', async ({ page }) => {
  await openToday(page, { disabledPluginIds: ['charts', 'health', 'race-analysis'] });
  await expect(page.getByRole('heading', { name: /2 workouts planned/ })).toBeVisible();
  for (const title of factTitles) await expect(fact(page, title)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open Easy run' })).toBeVisible();
});

test('says what is missing in the words of Charts, Health and Races', async ({ page }, info) => {
  await openToday(page, { state: todayWorkspaceWithoutData() });
  await expect(
    page.getByRole('heading', { name: 'Wednesday 16 January: no workout planned.' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Workouts', exact: true })).toHaveCount(0);
  await expect(fact(page, 'Sleep')).toHaveText(
    /No sleep duration recorded in the last 30 nights\./,
  );
  await expect(fact(page, 'Overnight heart rate')).toHaveText(
    /No overnight data in the last 12 weeks\./,
  );
  await expect(fact(page, 'Training load')).toContainText(
    'Set your resting and maximum heart rate in Settings.',
  );
  await expect(fact(page, 'Next race')).toHaveCount(0);
  await takeScreenshots(page, info.project.name, 'dark', 'empty');
});

test('shows too little history as Charts does', async ({ page }) => {
  const state = todayWorkspace();
  state.health = state.health.filter(
    (record) => record.metric !== 'hrvMilliseconds' || record.localDate > '2030-01-14',
  );
  state.health = state.health.filter(
    (record) => record.metric !== 'restingHeartRateBpm' || record.localDate > '2030-01-14',
  );
  await openToday(page, { state });
  await expect(fact(page, 'Overnight heart rate')).toContainText(
    'Resting heart rate. Last 7 nights: not enough measured nights for an average.',
  );
});

test('shows a failed fact with Try again and keeps the other facts', async ({ page }) => {
  const chartsFailures = { remaining: 2 };
  await openToday(page, { chartsFailures });
  await expect(fact(page, 'Overnight heart rate')).toContainText(
    'Overnight heart rate could not load.',
  );
  await expect(fact(page, 'Training load')).toContainText('Training load could not load.');
  await expect(fact(page, 'Sleep')).toContainText('Last night 7h 30m');
  await fact(page, 'Overnight heart rate').getByRole('button', { name: 'Try again' }).click();
  await expect(fact(page, 'Overnight heart rate')).toContainText('Last 7 nights average 49 bpm');
  await expect(fact(page, 'Training load')).toContainText('Training load could not load.');
});

test('is in the navigation, opens a workout on the Calendar, and leaves the start page alone', async ({
  page,
}) => {
  await openToday(page);
  await page.getByRole('button', { name: 'Open Easy run' }).click();
  await expect(page).toHaveURL(/\/calendar\?date=2030-01-16&workout=/);
  await expect(page.getByRole('heading', { name: 'Easy run' })).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(/\/calendar$/);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.start_url).toBe('/calendar');
});
