import { navigate } from './navigation';
import { expectAxisContrast } from './chart-contrast';
import { expectPhoneDayAtTop, firstCalendarWeek, goToCalendarDate } from './calendar-picker';
import { test, expect, type Page } from '@playwright/test';
import { chartsSummaryInputSchema, emptyWorkspace, profileSchema } from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import { health } from '../fixtures/calendar';
import { chooseHistoryDate } from './history-picker';
import { addDays } from '../../packages/ui/src/calendar-dates';
import { switchTheme } from './theme';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function preview(
  page: Page,
  timezone = 'Europe/Paris',
  weekStartsOnPreference = 'monday',
  disabledPluginIds: string[] = [],
) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  const response = await page.request.get('/api/workspace?from=2026-10-04&to=2026-11-02');
  expect(response.ok()).toBe(true);
  const envelope = await response.json();
  const state = emptyWorkspace();
  state.profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    displayName: 'Alex (synthetic)',
    timezone,
    weekStartsOnPreference,
  });
  state.health = [
    ...Array.from({ length: 90 }, (_, index) =>
      health(
        1000 + index,
        addDays('2026-11-02', -index),
        'sleepDurationSeconds',
        index % 8 === 3 ? null : 7 * 3600 + (index % 5) * 900,
      ),
    ),
    health(2000, '2026-11-02', 'steps', 0),
    health(2001, '2026-11-02', 'hrvMilliseconds', 54),
    health(2004, '2026-11-02', 'restingHeartRateBpm', 48),
    health(2005, '2026-11-02', 'sleepScore', 83),
    health(2006, '2026-11-02', 'bodyBattery', 71),
    health(2007, '2026-11-02', 'stress', 28),
    health(2002, '2026-11-03', 'sleepDurationSeconds', 20 * 3600),
  ];
  const requests: { from: string; to: string }[] = [];
  await page.clock.setFixedTime(new Date('2026-11-02T00:30:00Z'));
  await page.route('**/api/workspace?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from')!;
    const to = params.get('to')!;
    requests.push({ from, to });
    await route.fulfill({
      json: {
        ...envelope,
        plugins: envelope.plugins.map((plugin: { id: string; enabled: boolean }) => ({
          ...plugin,
          enabled: plugin.enabled && !disabledPluginIds.includes(plugin.id),
        })),
        state: {
          ...state,
          health: state.health.filter(
            (record) => record.localDate >= from && record.localDate <= to,
          ),
        },
      },
    });
  });
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  return { requests, state };
}

for (const theme of ['dark', 'light']) {
  test(`Health history stays separate from Calendar and renders all periods in ${theme}`, async ({
    page,
  }, info) => {
    const { requests } = await preview(page);
    if (theme === 'light') await switchTheme(page, info.project.name, 'light');
    await goToCalendarDate(page, '2030-01-07');
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
    await navigate(page, 'Health', true);
    await expect(page.locator('.history-range')).toHaveText('4 Oct – 2 Nov 2026');
    await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
    await expect(page.locator('.health-hero-label')).toHaveText('26 of 30 nights recorded');
    await expect(page.locator('.health-hero-value')).toHaveText('7h 29m');
    await expect(page.locator('.health-sleep-answer')).toHaveText(
      /^Last night 7h( 0m)?, against a 30-night average of 7h 29m\.$/,
    );
    await expect(page.locator('.health-sleep-legend')).toHaveText(
      /^Night\s*Average 7h 29m\s*Not recorded$/,
    );
    await expect(page.locator('.health-sleep-plot .recharts-bar-rectangle')).toHaveCount(26);
    await expectAxisContrast(page.locator('.health-sleep-plot'));
    await expect(page.locator('.health-sleep-plot .recharts-line-dots circle')).toHaveCount(4);
    await expect(page.locator('.health-hero')).not.toContainText(/Latest|resting|HRV/i);
    await expect(page.locator('.health-metric > span')).toHaveText([
      'Sleep score',
      'Body Battery',
      'Daily steps',
      'Stress',
    ]);
    await expect(page.locator('.health-metric > strong')).toHaveText([
      '83 / 100',
      '71 / 100',
      '0 steps',
      '28 / 100',
    ]);
    await expect(page.getByText('No measurement available')).toHaveCount(0);
    await expect(page.getByLabel('Health metric').locator('option')).toHaveText([
      'Sleep duration',
      'Deep sleep',
      'Light sleep',
      'REM sleep',
      'Awake during sleep',
      'Sleep score',
      'Body Battery',
      'Daily steps',
      'Stress',
    ]);
    expect(requests).toContainEqual({ from: '2026-10-04', to: '2026-11-02' });
    await expect(page.getByRole('button', { name: 'Next period' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Today', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Jump to date', { exact: true })).not.toBeVisible();
    const rangeButton = page.getByRole('button', { name: /^Choose history dates/ });
    await rangeButton.focus();
    await page.keyboard.press('Enter');
    const dateInput = page.getByLabel('Jump to date', { exact: true });
    await expect(dateInput).toBeFocused();
    await expect(dateInput).toHaveAttribute('max', '2026-11-02');
    await dateInput.fill('2026-11-03');
    await expect(page.getByRole('button', { name: 'Show period', exact: true })).toBeDisabled();
    await dateInput.fill('2025-01-01');
    await expect(page.locator('.history-range')).toHaveText('4 Oct – 2 Nov 2026');
    await page.keyboard.press('Escape');
    await expect(dateInput).not.toBeVisible();
    await expect(rangeButton).toBeFocused();
    for (const days of [7, 90, 30]) {
      await page.getByRole('radio', { name: `${days} days`, exact: true }).click();
      await expect(page.getByRole('radio', { name: `${days} days`, exact: true })).toBeChecked();
      await expect(page.locator('.health-history-values dl > div')).toHaveCount(days);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: info.project.name === 'mobile' ? 320 : 900, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    expect(
      await page.locator('.history-controls button').evaluateAll((buttons) =>
        buttons
          .map((button) => ({
            label: button.getAttribute('aria-label') || button.textContent,
            width: button.getBoundingClientRect().width,
            height: button.getBoundingClientRect().height,
          }))
          .filter(({ width, height }) => width < 44 || height < 44),
      ),
    ).toEqual([]);
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: 'Previous period' }).click();
    await expect(page.locator('.history-range')).toHaveText('4 Sept – 3 Oct 2026');
    await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
    await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
    await chooseHistoryDate(page, '2026-10-30');
    await expect(page.locator('.history-range')).toHaveText('1 Oct – 30 Oct 2026');
    await page.getByRole('button', { name: 'Next period' }).click();
    await expect(page.locator('.history-range')).toHaveText('4 Oct – 2 Nov 2026');
    await page.getByLabel('Health metric').selectOption('steps');
    await expect(page.getByRole('img', { name: /2 Nov: 0/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /4 Oct: unknown/ })).toBeVisible();
    await page.locator('.health-history-values summary').click();
    const values = page.getByRole('region', { name: 'Daily measurements', exact: true });
    await expect(values.locator('dl > div').first()).toHaveText('2 Nov 20260 steps');
    await expect(values.locator('dl > div').last()).toHaveText('4 Oct 2026Not recorded');
    await chooseHistoryDate(page, '2025-01-01');
    await expect(page.locator('.history-range')).toHaveText('3 Dec 2024 – 1 Jan 2025');
    if (info.project.name === 'mobile') {
      await page.setViewportSize({ width: 320, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await page.setViewportSize(viewport);
    }
    await expect(
      page.getByRole('heading', { name: 'No health records for these dates' }),
    ).toBeVisible();
    await expect(page.locator('.health-hero')).toHaveCount(0);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(rangeButton).toBeFocused();
    await page.getByRole('radio', { name: '7 days', exact: true }).click();
    const expectCalendarReturn = async () => {
      if (info.project.name === 'mobile') await expectPhoneDayAtTop(page, '2026-11-02');
      else await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
    };
    await navigate(page, 'Calendar', true);
    await expectCalendarReturn();
    if (info.project.name === 'mobile') await goToCalendarDate(page, '2030-01-07');
    await navigate(page, 'Health', true);
    await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
    await expect(page.locator('.history-range')).toHaveText('4 Oct – 2 Nov 2026');
    await page.getByRole('radio', { name: '90 days', exact: true }).click();
    await page.goBack();
    await expect(page).toHaveURL(/\/charts$/);
    await page.goBack();
    await expectCalendarReturn();
    await page.goForward();
    await expect(page).toHaveURL(/\/charts$/);
    await page.goForward();
    await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
    await page.reload();
    await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
  });
}

test('Health shows one watch at a time when Garmin and COROS both measured', async ({ page }) => {
  const { state } = await preview(page);
  const coros = (id: number, date: string, value: number) => ({
    ...health(id, date, 'sleepDurationSeconds', value),
    provider: 'coros' as const,
  });
  state.health.push(coros(3000, '2026-11-01', 5 * 3600), coros(3001, '2026-11-02', 6 * 3600));
  await navigate(page, 'Health', true);
  const watch = page.getByLabel('Watch', { exact: true });
  await expect(watch.locator('option')).toHaveText(['Garmin', 'COROS']);
  await expect(watch).toHaveValue('garmin');
  await expect(page.locator('.health-hero-value')).toHaveText('7h 29m');
  await expect(page.locator('.health-hero-label')).toHaveText('26 of 30 nights recorded');
  await watch.selectOption('coros');
  await expect(page.locator('.health-hero-value')).toHaveText('5h 30m');
  await expect(page.locator('.health-hero-label')).toHaveText('2 of 30 nights recorded');
  await expect(page.locator('.health-metric > strong').first()).toHaveText('—');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Health points to Charts for resting heart rate and HRV when Charts is enabled', async ({
  page,
}) => {
  const { state } = await preview(page);
  await page.route('**/api/plugins/charts/summary', async (route) => {
    const selection = chartsSummaryInputSchema.parse(route.request().postDataJSON());
    await route.fulfill({ json: chartsSummary(state, selection) });
  });
  await navigate(page, 'Health', true);
  const pointer = page.getByRole('region', { name: 'Resting heart rate and HRV' });
  await expect(pointer.locator('p')).toHaveText('Compared with your usual range, on Charts.');
  await expect(pointer).not.toContainText(/sleep duration/i);
  await pointer.getByRole('button', { name: 'Open Charts' }).click();
  await expect(page.getByRole('heading', { name: 'Charts', exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Resting heart rate', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Heart rate variability (HRV)', exact: true }),
  ).toBeVisible();
});

test('Health shows the pointer to Charts when the selected period has no records', async ({
  page,
}) => {
  await preview(page);
  await navigate(page, 'Health', true);
  await chooseHistoryDate(page, '2026-01-15');
  await expect(page.getByText('No health records for these dates')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Manage import' })).toHaveCount(1);
  await expect(page.getByText('Review your sleep and daily health measurements.')).toHaveCount(0);
  await expect(
    page
      .getByRole('region', { name: 'Resting heart rate and HRV' })
      .getByRole('button', { name: 'Open Charts' }),
  ).toBeVisible();
});

test('Health shows no pointer to Charts when Charts is disabled', async ({ page }) => {
  await preview(page, 'Europe/Paris', 'monday', ['charts']);
  await navigate(page, 'Health', true);
  await expect(page.locator('.health-metric')).toHaveCount(4);
  await expect(page.getByRole('region', { name: 'Resting heart rate and HRV' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open Charts' })).toHaveCount(0);
});

test('Health uses the athlete timezone independently of Sunday week starts', async ({ page }) => {
  const { requests } = await preview(page, 'America/Los_Angeles', 'sunday');
  await navigate(page, 'Health', true);
  await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
  await expect(page.locator('.history-range')).toHaveText('3 Oct – 1 Nov 2026');
  expect(requests).toContainEqual({ from: '2026-10-03', to: '2026-11-01' });
  await chooseHistoryDate(page, '2026-03-09');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.locator('.history-range')).toHaveText('3 Oct – 1 Nov 2026');
});

test('Health hides stale data during failed and overlapping range requests, then retries', async ({
  page,
}) => {
  await preview(page);
  await navigate(page, 'Health', true);
  await expect(page.locator('.health-history-values dl > div')).toHaveCount(30);
  await page.route('**/api/workspace?from=2026-10-27&to=2026-11-02', (route) =>
    route.fulfill({ status: 503, json: { error: { message: 'Synthetic outage' } } }),
  );
  await page.getByRole('radio', { name: '7 days', exact: true }).click();
  await expect(page.locator('.health-history-error').getByRole('alert')).toContainText(
    'Unable to load health history',
  );
  await expect(page.locator('.health-hero')).toHaveCount(0);
  await expect(page.locator('.mini-chart, .health-sleep-plot')).toHaveCount(0);
  await page.unroute('**/api/workspace?from=2026-10-27&to=2026-11-02');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('.health-history-values dl > div')).toHaveCount(7);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/workspace?from=2026-10-04&to=2026-11-02', async (route) => {
    await pending;
    await route.fallback();
  });
  await page.getByRole('radio', { name: '30 days', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Loading health history');
  await expect(page.locator('.health-hero')).toHaveCount(0);
  await page.getByRole('radio', { name: '90 days', exact: true }).click();
  await expect(page.locator('.health-history-values dl > div')).toHaveCount(90);
  release();
  await expect(page.locator('.history-range')).toHaveText('5 Aug – 2 Nov 2026');
  await expect(page.locator('.health-history-values dl > div')).toHaveCount(90);
});
