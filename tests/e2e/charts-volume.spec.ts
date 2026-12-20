import { test, expect, type Page } from '@playwright/test';
import { chartsSummaryInputSchema, periodSchema } from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import { activity, elevationAndHeartRateWorkspace } from '../fixtures/charts';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function openCharts(page: Page, theme = 'dark', state = elevationAndHeartRateWorkspace()) {
  const selections: ReturnType<typeof chartsSummaryInputSchema.parse>[] = [];
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.clock.setFixedTime(new Date('2030-01-16T12:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state } });
  });
  await page.route('**/api/plugins/charts/summary', async (route) => {
    const input = chartsSummaryInputSchema.parse(route.request().postDataJSON());
    selections.push(input);
    await route.fulfill({ json: chartsSummary(state, input) });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.goto('/charts');
  await expect(volumeFigure(page)).toBeVisible();
  return selections;
}
const volumeFigure = (page: Page) =>
  page
    .getByRole('figure')
    .filter({ has: page.getByRole('heading', { name: 'Volume and climbing', exact: true }) });
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

for (const theme of ['dark', 'light']) {
  test(`volume and climbing splits running from other sports and shows elevation (${theme})`, async ({
    page,
  }, info) => {
    await openCharts(page, theme);
    const figure = volumeFigure(page);
    await expect(figure.getByRole('list', { name: 'Legend' })).toHaveText(
      /^Running\s*Other sports\s*Planned\s*Descent\s*Race$/,
    );
    await figure.getByText('View values', { exact: true }).click();
    const row = (week: string) =>
      figure.getByRole('row').filter({ has: page.getByRole('cell', { name: week, exact: true }) });
    await expect(row('Week of 12 Nov').getByRole('cell').nth(8)).toHaveText('Not measured');
    await expect(row('Week of 5 Nov').getByRole('cell').nth(8)).toHaveText('No running');
    await expect(row('Week of 29 Oct').getByRole('cell').nth(8)).toHaveText(/^\d+ m\/km$/);
    await expect(row('Week of 12 Nov').getByRole('cell').nth(6)).toHaveText('Elevation missing');
    await expect(row('Week of 29 Oct').getByRole('cell').nth(7)).toHaveText('1,620 m');
    await expect(row('Week of 19 Nov').getByRole('cell').nth(7)).toHaveText('1,317 m (partial)');
    await expect(row('Week of 12 Nov').getByRole('cell').nth(7)).toHaveText('Not measured');
    await expect(row('Week of 5 Nov').getByRole('cell').nth(7)).toHaveText('No sessions recorded');
    await page.mouse.move(-1, -1);
    if (info.project.name === 'mobile') {
      await page.setViewportSize({ width: 320, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.screenshot({
      path: `.runtime/charts/volume-and-climbing-${info.project.name}-${theme}.png`,
      fullPage: true,
    });
  });

  test(`52 weeks keep the bars, the outline of the week in progress and the phase strip (${theme})`, async ({
    page,
  }, info) => {
    const state = elevationAndHeartRateWorkspace();
    state.activities.push(activity(9902, '2030-01-15', 1800));
    await openCharts(page, theme, state);
    await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption('52');
    const figure = volumeFigure(page);
    await expect(figure).toHaveAttribute('aria-busy', 'false');
    await figure.getByText('View values', { exact: true }).click();
    await expect(figure.getByRole('table').getByRole('row')).toHaveCount(53);
    await figure.getByText('View values', { exact: true }).click();
    for (const width of info.project.name === 'mobile' ? [412, 320] : [1440]) {
      await page.setViewportSize({ width, height: 915 });
      await expect
        .poll(() =>
          figure
            .locator('.charts-plot-hours .recharts-bar-rectangle .recharts-rectangle')
            .evaluateAll((bars) => ({
              hasFilledBars: bars.some((bar) => {
                const { width: barWidth, height } = (bar as SVGGraphicsElement).getBBox();
                return (
                  barWidth > 0 &&
                  height > 0 &&
                  !['none', 'transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(bar).fill)
                );
              }),
              hasOutlinedWeekInProgress: bars.some(
                (bar) =>
                  bar.getAttribute('fill') === 'transparent' &&
                  getComputedStyle(bar).stroke !== 'none' &&
                  Number.parseFloat(getComputedStyle(bar).strokeWidth) > 0,
              ),
            })),
        )
        .toEqual({ hasFilledBars: true, hasOutlinedWeekInProgress: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `.runtime/charts/volume-and-climbing-52-weeks-${width}-${theme}.png`,
        fullPage: true,
      });
    }
  });
}

const winterBuild = periodSchema.parse({
  id: '30000000-0000-4000-8000-000000000001',
  revision: 1,
  name: 'Winter build',
  role: 'build',
  startDate: '2029-12-01',
  endDate: '2030-03-31',
  weeklyDurationSeconds: {
    firstWeek: { min: 28800, max: 32400 },
    lastWeek: { min: 36000, max: 39600 },
  },
  weeklyElevationGainMeters: {
    firstWeek: { min: 1000, max: 1200 },
    lastWeek: { min: 1600, max: 1800 },
  },
});

test('a phase shows its name and target under the weeks and both targets in the values', async ({
  page,
}) => {
  const state = elevationAndHeartRateWorkspace();
  state.periods = [winterBuild];
  const selections = await openCharts(page, 'dark', state);
  await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption('Plan phases');
  await expect
    .poll(() => selections.filter((selection) => selection.weeks > 16).length)
    .toBeGreaterThan(0);
  const figure = volumeFigure(page);
  await expect(figure.getByRole('list', { name: 'Legend' })).toContainText('Phase target');
  const phases = figure.getByRole('list', { name: 'Plan phases' });
  await expect(phases).toContainText('Winter build');
  await expect(phases).toContainText('8 to 11 h/week');
  await figure.getByRole('application').first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.charts-tooltip')).toContainText(/Target\d/);
  await figure.getByText('View values').click();
  await expect(figure.getByRole('columnheader', { name: 'Hours target' })).toBeVisible();
  await expect(figure.getByRole('columnheader', { name: 'Elevation target' })).toBeVisible();
  await expect(figure.getByRole('row').last()).toContainText('10h–11h');
  await expect(figure.getByRole('row').last()).toContainText('1,600 m–1,800 m');
});

test('a one-week target and an equal minimum and maximum stay visible', async ({ page }) => {
  const state = elevationAndHeartRateWorkspace();
  const hours = (min: number, max: number) => ({
    firstWeek: { min: min * 3600, max: max * 3600 },
    lastWeek: { min: min * 3600, max: max * 3600 },
  });
  state.periods = [
    periodSchema.parse({
      id: '30000000-0000-4000-8000-000000000002',
      revision: 1,
      name: 'Christmas week',
      role: 'recovery',
      startDate: '2029-12-24',
      endDate: '2029-12-30',
      weeklyDurationSeconds: hours(8, 9),
    }),
    periodSchema.parse({
      id: '30000000-0000-4000-8000-000000000003',
      revision: 1,
      name: 'Steady base',
      role: 'base',
      startDate: '2030-01-07',
      endDate: '2030-01-20',
      weeklyDurationSeconds: hours(10, 10),
    }),
  ];
  await openCharts(page, 'dark', state);
  const bands = volumeFigure(page).locator('.charts-plot-hours rect[fill="var(--chart-target)"]');
  await expect(bands).toHaveCount(3);
  for (const band of await bands.all()) {
    await expect(band).toBeVisible();
    const box = (await band.boundingBox())!;
    expect(box.width).toBeGreaterThan(10);
    expect(box.height).toBeGreaterThanOrEqual(3);
  }
});
