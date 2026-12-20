import { openTools, primaryNavigation } from './navigation';
import { test, expect, type Page } from '@playwright/test';
import {
  emptyWorkspace,
  eventSchema,
  healthRecordSchema,
  profileSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import { calendarId } from '../fixtures/calendar';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

function syntheticState(withFacts: boolean) {
  const state = emptyWorkspace();
  state.profile = profileSchema.parse({
    id: 'owner',
    revision: 1,
    displayName: 'Alex (synthetic)',
    timezone: 'Europe/Paris',
    weekStartsOnPreference: 'monday',
    units: 'metric',
  });
  if (!withFacts) return state;
  state.workouts = [
    workoutSchema.parse({
      id: calendarId(9001),
      revision: 1,
      title: 'Threshold intervals',
      sport: 'running',
      schedule: { kind: 'independent', date: '2030-01-10' },
      durationSeconds: 3600,
    }),
  ];
  state.events = [
    eventSchema.parse({
      id: calendarId(9002),
      revision: 1,
      kind: 'race',
      title: 'Synthetic ultra',
      date: '2030-05-03',
    }),
  ];
  state.health = [
    healthRecordSchema.parse({
      id: calendarId(9003),
      revision: 1,
      provider: 'garmin',
      externalId: 'synthetic-sidebar-sleep',
      localDate: '2030-01-10',
      metric: 'sleepDurationSeconds',
      value: 26400,
      measuredAt: '2030-01-10T07:00:00Z',
    }),
  ];
  return state;
}

async function openWorkspace(
  page: Page,
  withFacts: boolean,
  waiting = 0,
  disabled = new Set<string>(),
) {
  const state = syntheticState(withFacts);
  await page.clock.setFixedTime(new Date('2030-01-10T12:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    const { searchParams } = new URL(route.request().url());
    const inRange = (date: string) =>
      date >= searchParams.get('from')! && date <= searchParams.get('to')!;
    await route.fulfill({
      response,
      json: {
        ...envelope,
        plugins: envelope.plugins.map((plugin: { id: string; enabled: boolean }) => ({
          ...plugin,
          enabled: plugin.enabled && !disabled.has(plugin.id),
        })),
        proposals: [],
        pendingProposalsPage: { remaining: waiting, nextBefore: null },
        proposalInbox: { expired: 0, superseded: 0, nextExpiry: null },
        state: {
          ...state,
          workouts: state.workouts.filter(
            (workout) => 'date' in workout.schedule && inRange(workout.schedule.date),
          ),
          health: state.health.filter((record) => inRange(record.localDate)),
        },
        garmin: {
          ...envelope.garmin,
          lastSync: withFacts ? '2030-01-10T06:42:00.000Z' : null,
        },
        activitySources: { ...envelope.activitySources, selected: ['garmin'] },
      },
    });
  });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  if (withFacts) await openTools(page);
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

const entry = (page: Page, name: string) =>
  page.locator('.sidebar, .account-menu').getByRole('link', { name, exact: true });

test('each entry says one plain fact from its own page', async ({ page }) => {
  await openWorkspace(page, true);
  await expect(entry(page, 'Calendar')).toHaveAccessibleDescription(
    'Today: Threshold intervals, 1h',
  );
  await expect(entry(page, 'Races')).toHaveAccessibleDescription('Synthetic ultra: 16 weeks to go');
  await expect(entry(page, 'Health & Recovery')).toHaveAccessibleDescription('Last night 7h 20m');
  await expect(entry(page, 'Garmin import')).toHaveAccessibleDescription(
    /^Garmin synced today at \d\d:\d\d$/,
  );
  await expect(page.getByText('Today: Threshold intervals, 1h', { exact: true })).toBeVisible();
  for (const name of ['Season', 'Progress', 'Settings']) {
    const destination =
      name === 'Settings'
        ? entry(page, name)
        : primaryNavigation(page).getByRole('link', { name, exact: true });
    await expect(destination).toBeVisible();
    await expect(destination).not.toHaveAccessibleDescription(/.+/);
    await expect(destination).not.toHaveAttribute('aria-describedby', /.+/);
  }
  await page.locator('.sidebar, .account-menu').screenshot({
    path: test.info().outputPath('sidebar-facts.png'),
  });
});

function recordTodayReads(page: Page) {
  const reads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/workspace?from=2030-01-10&to=2030-01-10'))
      reads.push(request.url());
  });
  return reads;
}

test('weeks that include today feed the facts, also while browsing, without another read', async ({
  page,
}) => {
  const todayReads = recordTodayReads(page);
  await openWorkspace(page, true);
  await expect(entry(page, 'Calendar')).toHaveAccessibleDescription(
    'Today: Threshold intervals, 1h',
  );
  await page.keyboard.press('Escape');
  const nextWeekLoaded = page.waitForResponse((response) =>
    response.url().includes('/api/workspace?from=2030-01-14'),
  );
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await nextWeekLoaded;
  await openTools(page);
  await expect(entry(page, 'Calendar')).toHaveAccessibleDescription(
    'Today: Threshold intervals, 1h',
  );
  expect(todayReads).toHaveLength(0);
});

test('weeks away from today still show the facts, from one read of today', async ({ page }) => {
  const todayReads = recordTodayReads(page);
  await openWorkspace(page, true);
  await page.goto('/calendar?date=2030-06-03');
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await openTools(page);
  await expect(entry(page, 'Calendar')).toHaveAccessibleDescription(
    'Today: Threshold intervals, 1h',
  );
  await expect(entry(page, 'Health & Recovery')).toHaveAccessibleDescription('Last night 7h 20m');
  expect(todayReads).toHaveLength(1);
});

test('a failed read of today leaves the lines out and the Calendar usable', async ({ page }) => {
  const todayReads = recordTodayReads(page);
  await openWorkspace(page, true);
  await page.route('**/api/workspace?from=2030-01-10&to=2030-01-10', (route) => route.abort());
  await page.goto('/calendar?date=2030-06-03');
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await openTools(page);
  await expect.poll(() => todayReads.length).toBe(1);
  await expect(
    primaryNavigation(page).getByRole('link', { name: 'Calendar', exact: true }),
  ).not.toHaveAccessibleDescription(/.+/);
  await expect(page.locator('.fact-link:visible')).toHaveCount(0);
  await expect(page.locator('.nav-fact:not(:empty)')).toHaveCount(0);
});

test('an entry with nothing to say gets no line', async ({ page }) => {
  await openWorkspace(page, false);
  await expect(
    primaryNavigation(page).getByRole('link', { name: 'Calendar', exact: true }),
  ).toBeVisible();
  await openTools(page);
  await expect(page.locator('.nav-fact:not(:empty)')).toHaveCount(0);
  await expect(
    primaryNavigation(page).getByRole('link', { name: 'Calendar', exact: true }),
  ).not.toHaveAccessibleDescription(/.+/);
});

test('the account menu holds the privacy line, the theme switch and Sign out', async ({ page }) => {
  await openWorkspace(page, false);
  await expect(page.getByText('Your server. Your data.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);

  const account = page.getByRole('button', { name: /^Account menu/ });
  await expect(account).toContainText('Alex (synthetic)');
  await expect(account).toContainText('Private instance');
  await account.click();
  await expect(page.getByText('Your server. Your data.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);

  await account.click();
  await expect(
    page.getByRole('button', { name: 'Switch to dark mode', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
  await expect(account).toBeFocused();
});

for (const [name, route] of [
  ['Races', '/races'],
  ['Health & Recovery', '/health'],
  ['Garmin import', '/garmin'],
] as const) {
  test(
    'fact shortcut opens ' + name + ' directly and disappears on disconnect',
    async ({ page, context }) => {
      await openWorkspace(page, true);
      const shortcut = entry(page, name);
      await expect(shortcut).toHaveAttribute('href', route);
      await shortcut.press('Enter');
      await expect.poll(() => new URL(page.url()).pathname).toBe(route);
      if (route === '/garmin') {
        await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
        await expect(page.locator('.workspace-pages')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Back to Activity sources' })).toHaveAttribute(
          'href',
          '/settings?tab=activity-sources',
        );
      } else {
        await expect(page.locator('.workspace-pages [aria-current="page"]')).toHaveText(name);
      }
      await page.goBack();
      await expect(page).toHaveURL(/\/calendar$/);
      await openTools(page);
      await expect(shortcut).toBeVisible();
      await context.setOffline(true);
      await expect(
        page.locator('.nav-fact, .fact-link, [aria-describedby^="nav-fact-"]'),
      ).toHaveCount(0);
      if (await page.locator('.mobile-bar').isVisible())
        await expect(page.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    },
  );
}

test('the Assistant waiting status survives the loss of private fact links', async ({
  page,
  context,
}) => {
  await openWorkspace(page, true, 2);
  const assistant = primaryNavigation(page).getByRole('link', { name: 'Assistant', exact: true });
  await expect(assistant).toHaveAccessibleDescription('2 proposals waiting for review');
  await expect(page.locator('.nav-fact').filter({ hasText: /^2 proposals waiting$/ })).toHaveCount(
    1,
  );
  await context.setOffline(true);
  await expect(page.locator('.nav-fact, .fact-link')).toHaveCount(0);
  await expect(assistant.locator('.nav-dot')).toBeVisible();
  await expect(assistant).toHaveAccessibleDescription('2 proposals waiting for review');
});

test('disabling and restoring contributors keeps the other destinations and their facts intact', async ({
  page,
}) => {
  const disabled = new Set<string>();
  await openWorkspace(page, true, 2, disabled);
  const descriptions = page.locator('.nav-fact:not(:empty)');
  await expect(descriptions).toHaveCount(5);
  await page.keyboard.press('Escape');
  for (const [id, path] of Object.entries({
    'race-analysis': '/races',
    health: '/health',
    garmin: '/garmin',
    'agent-bridge': '/agent',
    calendar: '/calendar',
  })) {
    disabled.add(id);
    await page.goto('/settings');
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
    await openTools(page);
    await expect(descriptions).toHaveCount(4);
    await expect(page.locator('nav a[href="' + path + '"]')).toHaveCount(0);
    await expect(
      primaryNavigation(page).getByRole('link', { name: 'Season', exact: true }),
    ).toHaveAttribute('href', '/plans');
    await expect(
      primaryNavigation(page).getByRole('link', { name: 'Progress', exact: true }),
    ).toHaveAttribute('href', '/charts');
    disabled.clear();
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
    await openTools(page);
    await expect(descriptions).toHaveCount(5);
    await expect(
      page.locator('nav a[href="' + path + '"], .account-facts a[href="' + path + '"]').first(),
    ).toBeVisible();
    await page.keyboard.press('Escape');
  }
});
