import { expectAxisContrast } from './chart-contrast';
import { test, expect, type Page } from '@playwright/test';
import {
  chartsSummaryInputSchema,
  cyclingPowerSummaryInputSchema,
  emptyWorkspace,
} from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import {
  chartsWorkspace,
  elevationAndHeartRateWorkspace,
  heartRateZonesWorkspace,
  nightsWorkspace,
  trainingLoadWorkspace,
} from '../fixtures/charts';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function openCharts(
  page: Page,
  theme: 'dark' | 'light',
  state = chartsWorkspace(),
  disabledPluginIds: string[] = [],
) {
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.clock.setFixedTime(new Date('2030-01-16T12:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const selections: ReturnType<typeof chartsSummaryInputSchema.parse>[] = [];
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
    const selection = chartsSummaryInputSchema.parse(route.request().postDataJSON());
    selections.push(selection);
    await route.fulfill({ json: chartsSummary(state, selection) });
  });
  // Cycling power is a plugin of its own now, with its own operation. These fixtures carry no
  // ride recorded with power, so the section answers with what is missing, as it did before.
  await page.route('**/api/plugins/cycling-power/summary', async (route) => {
    cyclingPowerSummaryInputSchema.parse(route.request().postDataJSON());
    await route.fulfill({ json: { profile: null } });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.goto('/charts');
  await expect(page.getByRole('heading', { name: 'Charts', exact: true })).toBeVisible();
  return selections;
}
const figureTitled = (page: Page, title: string) =>
  page.getByRole('figure').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const volumeFigure = (page: Page) => figureTitled(page, 'Volume and climbing');
const latestSelection = (selections: { template: string }[], template: string) =>
  selections.filter((selection) => selection.template === template).at(-1);
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
const valueRow = (page: Page, week: string) =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: week, exact: true }) });

async function takeWholePageScreenshot(page: Page, path: string) {
  const viewport = page.viewportSize()!;
  await page.setViewportSize({
    width: viewport.width,
    height: await page.evaluate(() => document.documentElement.scrollHeight),
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path });
  await page.setViewportSize(viewport);
}
async function takeScreenshots(page: Page, name: string, project: string, theme: string) {
  await page.mouse.move(-1, -1);
  await takeWholePageScreenshot(page, `.runtime/charts/${name}-${project}-${theme}.png`);
  if (project !== 'mobile') return;
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await takeWholePageScreenshot(page, `.runtime/charts/${name}-320-${theme}.png`);
}

for (const theme of ['dark', 'light'] as const)
  test(`the page asks one question per chart over one period and shows exact volume values (${theme})`, async ({
    page,
  }, info) => {
    const selections = await openCharts(page, theme);
    const figure = volumeFigure(page);
    await expect(figure).toBeVisible();
    await expect(figureTitled(page, 'Resting heart rate')).toHaveCount(0);
    expect(selections.map((selection) => selection.template).sort()).toEqual([
      'estimated-training-load',
      'resting-heart-rate-hrv',
      'volume-and-climbing',
      'weekly-heart-rate-zones',
    ]);
    for (const selection of selections)
      expect(selection).toEqual({
        template: selection.template,
        weekStart: '2029-10-29',
        weeks: 12,
      });
    await expect(figure.getByRole('list', { name: 'Legend' })).toHaveText(
      /^Running\s*Other sports\s*Planned\s*Race$/,
    );
    await expect(figure).toContainText('Last week 2h recorded against 7h planned.');
    await figure.getByText('View values', { exact: true }).click();
    const table = figure.getByRole('table');
    await expect(table.getByRole('row')).toHaveCount(13);
    await expect(figure.getByRole('columnheader')).toHaveText([
      'Week',
      'Recorded',
      'Running',
      'Other sports',
      'Planned',
      'Elevation gain',
      'Running elevation gain',
      'Elevation loss',
      'Running climb',
      'Races',
    ]);
    await expect(valueRow(page, 'Week of 5 Nov')).toContainText('No sessions recorded');
    await expect(valueRow(page, 'Week of 26 Nov')).toContainText('Hill 15 km');
    await expect(valueRow(page, 'Week of 31 Dec')).toContainText(
      '30m (1 of 2 sessions without duration)',
    );
    await expect(valueRow(page, 'Week of 14 Jan (in progress)')).toContainText('No plan');
    await expectAxisContrast(figure);
    // UX-07. The last column must be readable alongside the row's week.
    const scroll = table.locator('..');
    const left = await scroll.evaluate((el) => el.getBoundingClientRect().left);
    const offset = await scroll.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft;
    });
    if (info.project.name === 'mobile') expect(offset).toBeGreaterThan(0);
    for (const row of [table.getByRole('row').first(), valueRow(page, 'Week of 26 Nov')]) {
      const cells = row.locator('th, td');
      expect((await cells.first().boundingBox())!.x).toBeCloseTo(left, 0);
      expect((await cells.last().boundingBox())!.x).toBeGreaterThan(
        left + (await cells.first().boundingBox())!.width - 1,
      );
    }
    await scroll.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await takeScreenshots(page, 'charts', info.project.name, theme);
  });

test('the volume chart answers the keyboard with the focused week', async ({ page }) => {
  await openCharts(page, 'dark');
  await expect(volumeFigure(page).locator('.recharts-bar-rectangle').first()).toBeVisible();
  await volumeFigure(page).getByRole('application').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.charts-tooltip')).toContainText('Week of');
});

test('the keyboard moves the tooltip while the pointer rests on the chart', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'mobile', 'A phone has no resting pointer.');
  await openCharts(page, 'dark');
  const [hours, climbing] = [
    volumeFigure(page).getByRole('application').nth(0),
    volumeFigure(page).getByRole('application').nth(1),
  ];
  await expect(volumeFigure(page).locator('.recharts-bar-rectangle').first()).toBeVisible();
  await hours.scrollIntoViewIfNeeded();
  const hoursBox = (await hours.boundingBox())!;
  const tickBox = (await climbing.getByText('7 Jan', { exact: true }).boundingBox())!;
  await hours.hover({
    position: { x: tickBox.x + tickBox.width / 2 - hoursBox.x, y: hoursBox.height / 2 },
  });
  await expect(page.locator('.charts-tooltip')).toContainText('Week of 7 Jan');
  await hours.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.charts-tooltip')).toContainText('Week of 5 Nov');
});

test('choosing a week fills the readout under the chart', async ({ page }, info) => {
  await openCharts(page, 'dark');
  const figure = volumeFigure(page);
  const readout = figure.locator('.charts-readout');
  await expect(readout).toContainText('Week of 7 January');
  await expect(readout).toContainText('Running climb');
  await expect(readout).toContainText('Descent');
  const hours = figure.getByRole('application').first();
  await expect(figure.locator('.recharts-bar-rectangle').first()).toBeVisible();
  await hours.scrollIntoViewIfNeeded();
  const { width, height } = (await hours.boundingBox())!;
  const yAxisWidth = 48;
  const rightMargin = 8;
  const weeks = 12;
  const position = {
    x: yAxisWidth + (1.5 * (width - yAxisWidth - rightMargin)) / weeks,
    y: height / 2,
  };
  if (info.project.name === 'mobile') await hours.tap({ position });
  else await hours.click({ position });
  await expect(readout).toContainText('Week of 5 November');
  await expect(readout).toContainText('No sessions recorded');
  await expect(readout).not.toContainText('Running climb');
  await expect(readout).not.toContainText('Descent');
  await expect(readout).not.toContainText('Climbing');
  await expect(page.getByText('Three questions about your training')).toHaveCount(0);
});

test('the period asks the server for the season and custom weeks and refuses a reversed range', async ({
  page,
}) => {
  const selections = await openCharts(page, 'dark');
  await page.getByRole('combobox', { name: 'Period' }).selectOption('season');
  await expect
    .poll(() => latestSelection(selections, 'volume-and-climbing'))
    .toMatchObject({ weekStart: '2029-12-31', weeks: 3 });
  await expect
    .poll(() => latestSelection(selections, 'resting-heart-rate-hrv'))
    .toMatchObject({ weekStart: '2029-12-31', weeks: 3 });
  await page.getByRole('combobox', { name: 'Period' }).selectOption('custom');
  await page.getByRole('textbox', { name: 'From' }).fill('2029-12-05');
  await page.getByRole('textbox', { name: 'To' }).fill('2030-01-02');
  await expect
    .poll(() => latestSelection(selections, 'volume-and-climbing'))
    .toMatchObject({ weekStart: '2029-12-03', weeks: 5 });
  await page.getByRole('textbox', { name: 'To' }).fill('2029-11-01');
  await expect(page.getByText('Choose an end date on or after the start date.')).toBeVisible();
  await expect(page.getByRole('figure')).toHaveCount(0);
});

test('the period stays in the address and an unknown one opens the default', async ({ page }) => {
  await openCharts(page, 'dark');
  const period = page.getByRole('combobox', { name: 'Period' });
  await period.selectOption('season');
  await expect(page).toHaveURL(/\/charts\?period=season$/);
  await page.reload();
  await expect(period).toHaveValue('season');
  await period.selectOption('12');
  await expect(page).toHaveURL(/\/charts$/);

  for (const unknown of ['bogus', 'toString', 'phases']) {
    await page.goto(`/charts?period=${unknown}`);
    await expect(period).toHaveValue('12');
  }
});

test('the period follows the sidebar link to the same page and the browser history', async ({
  page,
}) => {
  await openCharts(page, 'dark');
  const period = page.getByRole('combobox', { name: 'Period' });
  await period.selectOption('season');
  await expect(page).toHaveURL(/\/charts\?period=season$/);

  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Progress', exact: true })
    .click();
  await expect(page).toHaveURL(/\/charts$/);
  await expect(period).toHaveValue('12');

  await page.goBack();
  await expect(page).toHaveURL(/\/charts\?period=season$/);
  await expect(period).toHaveValue('season');
  await page.goForward();
  await expect(page).toHaveURL(/\/charts$/);
  await expect(period).toHaveValue('12');
  await page.waitForLoadState('networkidle');
});

test('changing the period loads only the charts, without reloading the workspace or announcing a save', async ({
  page,
}) => {
  await openCharts(page, 'dark');
  await expect(volumeFigure(page)).toBeVisible();
  const workspaceRequestUrls: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/workspace')) workspaceRequestUrls.push(request.url());
  });
  await page.getByRole('combobox', { name: 'Period' }).selectOption('4');
  const figure = volumeFigure(page);
  await figure.getByText('View values', { exact: true }).click();
  await expect(figure.getByRole('table').getByRole('row')).toHaveCount(5);
  await expect(page.getByText(/Your change was saved/)).toHaveCount(0);
  expect(workspaceRequestUrls).toEqual([]);
});

test('a failed chart shows Try again and hides its old weeks while the others stay', async ({
  page,
}) => {
  const selections = await openCharts(page, 'dark', nightsWorkspace());
  await figureTitled(page, 'Resting heart rate').waitFor();
  let failed = false;
  await page.route('**/api/plugins/charts/summary', (route) => {
    const selection = chartsSummaryInputSchema.parse(route.request().postDataJSON());
    if (selection.template !== 'volume-and-climbing' || failed) return route.fallback();
    failed = true;
    return route.fulfill({ status: 500 });
  });
  await page.getByRole('combobox', { name: 'Period' }).selectOption('4');
  await expect(page.getByText('This chart could not load for these dates.')).toBeVisible();
  await expect(volumeFigure(page)).toHaveCount(0);
  await expect(figureTitled(page, 'Resting heart rate')).toBeVisible();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  const figure = volumeFigure(page);
  await figure.getByText('View values', { exact: true }).click();
  await expect(figure.getByRole('table').getByRole('row')).toHaveCount(5);
  expect(latestSelection(selections, 'volume-and-climbing')).toMatchObject({
    weekStart: '2029-12-24',
    weeks: 4,
  });
  await expect(page.getByText('This chart could not load for these dates.')).toHaveCount(0);
});

test('the volume chart shows an empty state instead of empty axes', async ({ page }, info) => {
  await openCharts(page, 'dark', emptyWorkspace());
  await expect(page.getByRole('heading', { name: 'No training in this period' })).toBeVisible();
  await expect(volumeFigure(page)).toHaveCount(0);
  await page.screenshot({ path: `.runtime/charts/charts-empty-${info.project.name}.png` });
});

for (const theme of ['dark', 'light'] as const)
  test(`resting heart rate and HRV show nights, average and usual range (${theme})`, async ({
    page,
  }, info) => {
    await openCharts(page, theme, nightsWorkspace());
    const resting = figureTitled(page, 'Resting heart rate');
    const hrv = figureTitled(page, 'Heart rate variability (HRV)');
    await expect(resting.getByRole('list', { name: 'Legend' })).toHaveText(
      /^Last 7 nights\s*7-night average\s*Usual range$/,
    );
    await expect(resting.locator('.charts-answer')).toHaveText(
      /^Last 7 nights average \d+ bpm, (inside|below|above) your usual range of \d+ to \d+ bpm/,
    );
    await expect(hrv.locator('.charts-big-number')).toHaveText(/^\d+ms$/);
    const recentNightDots = resting.locator('.recharts-line-dots circle');
    await expect(recentNightDots.first()).toBeVisible();
    expect(await recentNightDots.count()).toBeLessThanOrEqual(7);
    await expect(resting.locator('.recharts-reference-dot')).toHaveCount(1);
    await expect(resting).toContainText(
      /On \d+ nights the resting heart rate is a possible daily minimum/,
    );
    await resting.getByText('View values', { exact: true }).click();
    await expect(resting.getByRole('table')).toContainText('(possible daily minimum)');
    await hrv.getByText('View values', { exact: true }).click();
    const night = (date: string) =>
      hrv.getByRole('row').filter({ has: page.getByRole('cell', { name: date, exact: true }) });
    await expect(night('20 Dec').getByRole('cell')).toHaveText([
      '20 Dec',
      /^\d+ ms$/,
      /^\d+ ms$/,
      /^\d+ to \d+ ms$/,
    ]);
    await expect(night('22 Dec').getByRole('cell')).toHaveText([
      '22 Dec',
      'No measure',
      /^\d+ ms \(6 of 7 nights\)$/,
      /^\d+ to \d+ ms$/,
    ]);
    await expect(hrv.locator('.recharts-area-area')).toHaveCount(1);
    await takeScreenshots(page, 'resting-heart-rate-hrv', info.project.name, theme);
  });

test('resting heart rate and HRV count a single possible daily minimum as one night', async ({
  page,
}) => {
  const state = nightsWorkspace();
  const onlyMinimum = state.health.find(
    (record) => record.metric === 'restingHeartRateBpm' && record.localDate >= '2030-01-01',
  )!.localDate;
  state.health = state.health.map((record) =>
    record.metric === 'restingHeartRateBpm'
      ? {
          ...record,
          provenance: {
            ...record.provenance!,
            restingHeartRateMayBeMinimum: record.localDate === onlyMinimum,
          },
        }
      : record,
  );
  await openCharts(page, 'dark', state);
  await expect(figureTitled(page, 'Resting heart rate')).toContainText(
    'On 1 night the resting heart rate is a possible daily minimum',
  );
});

test('resting heart rate and HRV show an empty state without nights', async ({ page }) => {
  await openCharts(page, 'dark', chartsWorkspace());
  await expect(
    page.getByRole('heading', { name: 'No overnight data in this period' }),
  ).toBeVisible();
});

for (const theme of ['dark', 'light'] as const)
  test(`estimated training load shows its averages as lines with the last values (${theme})`, async ({
    page,
  }, info) => {
    await openCharts(page, theme, trainingLoadWorkspace());
    const figure = figureTitled(page, 'Estimated training load');
    await expect(figure.getByRole('list', { name: 'Legend' })).toHaveText(
      /^7-day average\s*42-day average\s*Race$/,
    );
    await expect(figure).toContainText(
      /Last 7 days average \d+ a day, (above|below|the same as) your 42-day average of \d+\./,
    );
    await expect(figure.locator('.recharts-line')).toHaveCount(2);
    await expect(figure.locator('.charts-end-label')).toHaveText(
      info.project.name === 'mobile' ? [/^\d+$/, /^\d+$/] : [/^7 days · \d+$/, /^42 days · \d+$/],
    );
    await expect(figure.locator('.recharts-bar-rectangle')).toHaveCount(0);
    await expect(figure).toContainText('An estimate, not a measurement');
    await expect(figure).toContainText('between your resting 47 and maximum 196 bpm');
    await figure.getByText('View values', { exact: true }).click();
    const day = (date: string) =>
      figure.getByRole('row').filter({ has: page.getByRole('cell', { name: date, exact: true }) });
    await expect(day('29 Oct').getByRole('cell')).toHaveText([
      '29 Oct',
      /^\d+$/,
      /^\d+$/,
      /^\d+ \(40 of 42 days\)$/,
    ]);
    await expect(day('20 Dec').getByRole('cell').nth(1)).toHaveText('No sessions recorded');
    await expect(day('19 Nov').getByRole('cell')).toHaveText([
      '19 Nov',
      'No heart rate',
      /^\d+ \(6 of 7 days\)$/,
      /^\d+ \(40 of 42 days\)$/,
    ]);
    await expect(day('17 Jan').getByRole('cell')).toHaveText([
      '17 Jan',
      'Upcoming',
      'Upcoming',
      'Upcoming',
    ]);
    await expect(figure.getByRole('row')).toHaveCount(85);
    await takeScreenshots(page, 'estimated-training-load', info.project.name, theme);
  });

test('estimated training load keeps the averages of earlier sessions through a rest week', async ({
  page,
}) => {
  const state = trainingLoadWorkspace();
  state.activities = state.activities.filter((activity) => activity.localDate === '2030-01-06');
  await openCharts(page, 'dark', state);
  await page.getByRole('combobox', { name: 'Period' }).selectOption('custom');
  await page.getByRole('textbox', { name: 'From' }).fill('2030-01-07');
  await page.getByRole('textbox', { name: 'To' }).fill('2030-01-13');
  const figure = figureTitled(page, 'Estimated training load');
  await expect(figure).toBeVisible();
  await figure.getByText('View values', { exact: true }).click();
  await expect(figure.getByRole('row')).toHaveCount(8);
  await expect(
    figure
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: '7 Jan', exact: true }) })
      .getByRole('cell'),
  ).toHaveText(['7 Jan', 'No sessions recorded', /^\d+$/, /^\d+$/]);
});

test('estimated training load counts a single day without duration as one day', async ({
  page,
}) => {
  const state = trainingLoadWorkspace();
  state.activities = state.activities
    .filter((activity) => activity.localDate === '2030-01-08')
    .map((activity) => ({ ...activity, durationSeconds: null }));
  await openCharts(page, 'dark', state);
  await page.getByRole('combobox', { name: 'Period' }).selectOption('custom');
  await page.getByRole('textbox', { name: 'From' }).fill('2030-01-07');
  await page.getByRole('textbox', { name: 'To' }).fill('2030-01-13');
  await expect(figureTitled(page, 'Estimated training load')).toContainText(
    '1 day has a session without duration; it is left out of the averages.',
  );
});

test('estimated training load asks for resting and maximum heart rate first', async ({ page }) => {
  await openCharts(page, 'dark', elevationAndHeartRateWorkspace());
  await expect(
    page.getByRole('heading', { name: 'Set your resting and maximum heart rate in Settings' }),
  ).toBeVisible();
  await expect(figureTitled(page, 'Estimated training load')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Settings', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: /Resting heart rate/ })).toBeVisible();
});

test('training load explains missing heart rates without a shortcut when Athlete is disabled', async ({
  page,
}) => {
  await openCharts(page, 'light', elevationAndHeartRateWorkspace(), ['athlete']);
  await expect(
    page.getByRole('heading', {
      name: 'Training load requires your resting and maximum heart rate',
    }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Settings' })).toHaveCount(0);
});

test('the page points to Health for sleep and daily measurements when Health is enabled', async ({
  page,
}) => {
  await openCharts(page, 'dark');
  await expect(
    page.getByText('Sleep duration, Body Battery, steps and stress are in Health.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open Health', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Health & sleep', exact: true })).toBeVisible();
});

test('the page shows no pointer to Health when Health is disabled', async ({ page }) => {
  await openCharts(page, 'dark', chartsWorkspace(), ['health']);
  await expect(figureTitled(page, 'Volume and climbing')).toBeVisible();
  await expect(page.getByText('are in Health.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open Health' })).toHaveCount(0);
});

for (const theme of ['dark', 'light'] as const)
  test(`time in heart rate zones stacks the five zones per week and keeps weeks without zones apart (${theme})`, async ({
    page,
  }, info) => {
    await openCharts(page, theme, heartRateZonesWorkspace());
    const figure = figureTitled(page, 'Time in heart rate zones');
    await expect(figure.getByRole('list', { name: 'Legend' })).toHaveText(
      /^Zone 1\s*Zone 2\s*Zone 3\s*Zone 4\s*Zone 5$/,
    );
    await expect(figure).toContainText('in zones, ');
    await expect(figure).toContainText('4 sessions without zone data are left out.');
    await expect(figure.locator('.recharts-bar')).toHaveCount(5);
    await figure.getByText('View values', { exact: true }).click();
    await expect(figure.getByRole('columnheader')).toHaveText([
      'Week',
      'Zone 1',
      'Zone 2',
      'Zone 3',
      'Zone 4',
      'Zone 5',
      'Sessions',
    ]);
    await expect(figure.getByRole('row')).toHaveCount(13);
    await expect(valueRow(page, 'Week of 29 Oct').getByRole('cell')).toHaveText([
      'Week of 29 Oct',
      '1h 12m',
      '3h 18m',
      '54m',
      '29m',
      '7m',
      '2 sessions',
    ]);
    await expect(valueRow(page, 'Week of 5 Nov').getByRole('cell').last()).toHaveText(
      'No sessions recorded',
    );
    await expect(valueRow(page, 'Week of 12 Nov').getByRole('cell')).toHaveText([
      'Week of 12 Nov',
      '—',
      '—',
      '—',
      '—',
      '—',
      'No zone data (2 sessions)',
    ]);
    await expect(valueRow(page, 'Week of 26 Nov')).toContainText('1 of 2 sessions with zone data');
    await takeScreenshots(page, 'heart-rate-zones', info.project.name, theme);
  });

test('time in heart rate zones shows an empty state without zone data', async ({ page }) => {
  await openCharts(page, 'dark', chartsWorkspace());
  await expect(
    page.getByRole('heading', { name: 'No heart rate zones in this period' }),
  ).toBeVisible();
});

test('shortcuts distinguish short charts that share the bottom of a tall viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await openCharts(page, 'light', emptyWorkspace());
  await expect(
    page.getByRole('heading', { name: 'No heart rate zones in this period' }),
  ).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Chart sections' });
  for (const name of ['Load', 'HR & HRV', 'Zones', 'HR & HRV']) {
    const button = bar.getByRole('button', { name, exact: true });
    await button.press('Enter');
    await expect(page.locator('.charts-section:focus')).toHaveAttribute(
      'id',
      (await button.getAttribute('aria-controls'))!,
    );
    await expect(button).toHaveAttribute('aria-current', 'location');
  }
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await expect(bar.getByRole('button', { name: 'Volume' })).toHaveAttribute(
    'aria-current',
    'location',
  );
});

test('enlarged Training labels fit the phone without splitting words or obscuring the period', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openCharts(page, 'dark');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const bar = page.getByRole('navigation', { name: 'Chart sections' });
  for (const name of ['Volume', 'Load', 'HR & HRV', 'Zones', 'Cycling power']) {
    const button = bar.getByRole('button', { name, exact: true });
    expect((await button.boundingBox())!.height).toBeLessThanOrEqual(46);
    await button.click();
    await expect(button).toHaveAttribute('aria-current', 'location');
  }
  await bar.getByRole('button', { name: 'Back to chart period' }).click();
  const period = page.getByRole('combobox', { name: 'Period' });
  await expect(period).toBeInViewport({ ratio: 1 });
  const box = (await period.boundingBox())!;
  const icon = (await page
    .locator('.chart-period [data-slot="native-select-icon"]')
    .boundingBox())!;
  expect(icon.x).toBeGreaterThanOrEqual(box.x + box.width - 32);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('Training shortcuts keep five sections and all five full-year tables available', async ({
  page,
}) => {
  const data = heartRateZonesWorkspace();
  data.health = nightsWorkspace().health;
  data.profile = trainingLoadWorkspace().profile;
  data.activities = data.activities.map((activity) => ({ ...activity, averageHeartRateBpm: 145 }));
  const selections = await openCharts(page, 'dark', data);
  await page.getByRole('combobox', { name: 'Period' }).selectOption('52');
  const bar = page.getByRole('navigation', { name: 'Chart sections' });
  const sections = page.locator('.charts-section');
  await expect(sections).toHaveCount(5);
  // The fifth section is the power curve, which has no table in a workspace with no
  // cycling ride recorded with power: it shows what is missing instead of a figure.
  const tables = page.locator('.charts-section table');
  await expect(tables).toHaveCount(5);
  const sizes = [52, 364, 364, 364, 52];
  for (const [index, rows] of sizes.entries()) {
    await expect(tables.nth(index).locator('tbody tr')).toHaveCount(rows);
  }
  const reads = selections.length;
  for (const [index, name] of ['Volume', 'Load', 'HR & HRV', 'Zones', 'Cycling power'].entries()) {
    const button = bar.getByRole('button', { name, exact: true });
    await button.press('Enter');
    await expect(sections.nth(index)).toBeFocused();
    await expect(sections.nth(index)).toBeInViewport();
    await expect(button).toHaveAttribute('aria-current', 'location');
    // Scrolling here without touching the shortcut bar has to say the same thing: the
    // section names itself above its content, the power section's empty state included.
    const heading = sections.nth(index).getByRole('heading', { name, exact: true, level: 2 });
    await expect(heading).toBeVisible();
    await expect(heading).toBeInViewport();
  }
  for (const summary of await page.getByText('View values', { exact: true }).all()) {
    await summary.click();
  }
  for (const table of await tables.all()) {
    const last = table.locator('tbody tr').last();
    await last.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await expect(last).toBeInViewport();
    const rect = (await last.boundingBox())!;
    const phone = page.locator('.phone-navigation');
    expect(rect.y + rect.height).toBeLessThanOrEqual(
      (await phone.isVisible()) ? (await phone.boundingBox())!.y : page.viewportSize()!.height,
    );
  }
  await bar.getByRole('button', { name: 'Back to chart period' }).click();
  await expect(page.getByRole('combobox', { name: 'Period' })).toBeInViewport();
  expect(selections).toHaveLength(reads);
});
