import { openRecordActions, editWorkout, expandExercise } from './record-details';
import { openTools } from './navigation';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  calendarDateOption,
  expectPhoneDayAtTop,
  firstCalendarWeek,
  goToCalendarDate,
} from './calendar-picker';
import { addDays, localDate } from '../../packages/ui/src/calendar-dates';
import { offlineRange } from '../../plugins/calendar/offline/snapshot';
import type { Profile, WorkspaceState } from '@athlete-panel/contracts';
import { openAccountMenu } from './theme';
import { connectAgent } from './agent-connection';

const origin = process.env.PLAYWRIGHT_BASE_URL!;
const headers = { Origin: origin };
async function signIn(api: APIRequestContext) {
  const response = await api.post('/api/auth/login', {
    headers,
    data: { password: process.env.E2E_PASSWORD },
  });
  expect(response.ok()).toBe(true);
}
async function mutate(api: APIRequestContext, commands: unknown[]) {
  const response = await api.post('/api/plugins/training/mutate', {
    headers,
    data: { idempotencyKey: randomUUID(), commands },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
const savedDates = (page: Page) => page.locator('.calendar-workspace footer').getByText(/^Saved /);
const onlineDetails = (page: Page) =>
  page.locator('.calendar-workspace footer').getByText('Offline details', { exact: true });

function interruptOfflineWrites() {
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const result = put.apply(this, args);
    if (this.name === 'calendar') this.transaction.abort();
    return result;
  };
}

function calendarAppearance(page: Page) {
  return page.evaluate(() => {
    const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
    return {
      background: style('body').backgroundColor,
      nav: style('.calendar-nav-controls').display,
      weekHeading: style('.week-summary-heading').position,
      calendar: style('.calendar-days').display,
      dayGap: style('.calendar-days').gap,
      day: style('.day-number').fontSize,
      title: style('.calendar-toolbar h1').fontSize,
      sidebar: style('.workspace-main').paddingLeft,
      sticky: style('.calendar-sticky').position,
    };
  });
}

test('switching between live and saved calendars keeps the day scrolled into view on a phone', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name === 'desktop', 'Phone day-list positioning');
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  const first = (await firstCalendarWeek(page).getAttribute('data-week-start'))!;
  const date = addDays(first, 9);
  const day = page.locator(`[data-date="${date}"]`);
  await day.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await expectPhoneDayAtTop(page, date);
  await context.setOffline(true);
  await expect(page.getByText('Saved workouts are read-only.')).toBeAttached();
  await expectPhoneDayAtTop(page, date);
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toBeAttached();
  await expectPhoneDayAtTop(page, date);
});

test('a phone that opens the saved calendar during a workspace outage resumes the reviewed workout without reloading', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name === 'desktop', 'Phone day-list positioning');
  await signIn(context.request);
  const reviewed = addDays(localDate(new Date(), 'Europe/Paris'), -8);
  const title = 'Workout reviewed during outage';
  const id = randomUUID();
  await mutate(context.request, [
    {
      action: 'workout.create',
      values: { id, title, sport: 'running', schedule: { kind: 'independent', date: reviewed } },
    },
  ]);
  try {
    await page.goto('/calendar');
    await expect(savedDates(page)).toBeAttached();
    await page.addInitScript(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.origin);
        if (
          sessionStorage.getItem('workspace-outage') &&
          ['/api/workspace', '/api/auth/status'].includes(url.pathname)
        )
          return new Response(null, { status: 503 });
        if (url.pathname === '/api/workspace' && sessionStorage.getItem('hold-recovery')) {
          sessionStorage.setItem('requested-week', url.searchParams.get('from')!);
          await new Promise<void>((resolve) =>
            window.addEventListener('release-recovery', () => resolve(), { once: true }),
          );
        }
        return fetch(input, init);
      };
    });
    await page.evaluate(() => sessionStorage.setItem('workspace-outage', '1'));
    await page.reload();
    await expect(page.getByText('Saved workouts are read-only.')).toBeAttached();
    await expectPhoneDayAtTop(page);
    const firstDate = addDays(reviewed, 16);
    await goToCalendarDate(page, firstDate);
    const firstWeek = await firstCalendarWeek(page).getAttribute('data-week-start');
    const documentStart = await page.evaluate(() => performance.timeOrigin);
    await page.evaluate(() => {
      sessionStorage.removeItem('workspace-outage');
      sessionStorage.setItem('hold-recovery', '1');
      window.dispatchEvent(new Event('online'));
    });
    const requestedWeek = () => page.evaluate(() => sessionStorage.getItem('requested-week'));
    await expect.poll(requestedWeek).toBe(firstWeek);
    await expectPhoneDayAtTop(page, firstDate);

    // Browse again before the first live response arrives.
    await goToCalendarDate(page, reviewed);
    const reviewedWeek = await firstCalendarWeek(page).getAttribute('data-week-start');
    await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('release-recovery')));
    await expect.poll(requestedWeek).toBe(reviewedWeek);
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', reviewedWeek!);
    await expect(page.getByText('Saved workouts are read-only.')).toBeAttached();
    await expect(page.locator('.inspector').getByRole('heading', { name: title })).toBeVisible();
    await page.evaluate(() => {
      sessionStorage.removeItem('hold-recovery');
      window.dispatchEvent(new Event('release-recovery'));
    });
    await expect(page.getByRole('button', { name: 'Log workout', exact: true })).toBeVisible();
    await expect(
      page.locator('.inspector').getByRole('heading', { name: title, exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close workout details' }).click();
    await expectPhoneDayAtTop(page, reviewed);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
    await expect(page).toHaveURL(origin + '/calendar');
    await page.reload();
    await expectPhoneDayAtTop(page);
  } finally {
    await mutate(context.request, [{ action: 'workout.delete', id, expectedRevision: 1 }]);
  }
});

test('the regular calendar opens saved workouts when the phone has Wi-Fi but the server is unreachable', async ({
  page,
  context,
}) => {
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  const week = (await firstCalendarWeek(page).getAttribute('data-week-start'))!;
  const title = await page.locator('.calendar-session strong').first().innerText();
  // Keep the phone's Wi-Fi signal up while cutting off actual requests to the private server.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    window.addEventListener('offline', (event) => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
    });
  });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await goToCalendarDate(page, week);
  await page
    .getByRole('button', { name: 'Open ' + title, exact: true })
    .first()
    .click();
  await expect(
    page.locator('.inspector').getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close workout details' }).click();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toBeVisible();
  await expect(page.getByText('You’re offline', { exact: true })).toHaveCount(0);
});

test('an add workout draft survives a disconnect and can be cancelled offline', async ({
  page,
  context,
}) => {
  await context.addInitScript(() => localStorage.setItem('athlete-panel-theme', 'dark'));
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add workout' });
  const title = editor.getByRole('textbox', { name: 'Workout title', exact: true });
  const save = editor.getByRole('button', { name: 'Add workout', exact: true });
  await title.fill('Easy recovery ride');
  await context.setOffline(true);
  await expect(editor.getByRole('status')).toHaveText(
    'You’re offline. Reconnect to save this draft.',
  );
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Easy recovery ride');
  await expect(save).toBeDisabled();
  await context.setOffline(false);
  await expect(save).toBeEnabled();
  await expect(title).toHaveValue('Easy recovery ride');
  await context.setOffline(true);
  await expect(save).toBeDisabled();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
  await expect(editor).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toBeVisible();
  await expect(editor).toHaveCount(0);
});

for (const concurrentEdit of [false, true]) {
  const name = concurrentEdit
    ? 'a reconnecting log draft retains its text when another device has already edited the workout'
    : 'workout completion notes are kept in the open form and saved once after reconnecting';
  test(name, async ({ page, context }) => {
    const api = context.request;
    await context.addInitScript(
      (theme) => localStorage.setItem('athlete-panel-theme', theme),
      concurrentEdit ? 'dark' : 'light',
    );
    await signIn(api);
    const date = localDate();
    const id = randomUUID();
    const title = 'Workout for a connection change';
    await mutate(api, [
      {
        action: 'workout.create',
        values: { id, title, sport: 'running', schedule: { kind: 'independent', date } },
      },
    ]);
    const workspace = async (): Promise<WorkspaceState> =>
      (await (await api.get(`/api/workspace?from=${date}&to=${date}`)).json()).state;
    try {
      await page.goto('/calendar');
      await expect(savedDates(page)).toBeAttached();
      await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
      await page.getByRole('button', { name: 'Log workout', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Log completion' });
      const notes = editor.getByRole('textbox', { name: /Completion notes/ });
      const save = editor.getByRole('button', { name: 'Save completion' });
      const text = 'Finished with an easy jog.';
      await notes.fill(text);
      let submissions = 0;
      page.on('request', (req) => {
        if (req.url().endsWith('/api/plugins/training/mutate')) submissions++;
      });
      await context.setOffline(true);
      await expect(save).toBeDisabled();
      await expect(notes).toHaveValue(text);
      await editor.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
      if (concurrentEdit) {
        await mutate(api, [
          {
            action: 'workout.update',
            id,
            expectedRevision: 1,
            values: { notes: 'Revised on desktop.' },
          },
        ]);
      }
      await context.setOffline(false);
      await expect(save).toBeEnabled();
      await expect(notes).toHaveValue(text);
      expect(submissions).toBe(0);
      await save.click();
      if (concurrentEdit) {
        await expect(editor.getByRole('button', { name: 'Reload saved data' })).toBeVisible();
        await expect(notes).toHaveValue(text);
        expect((await workspace()).workouts.find((w) => w.id === id)?.completion).toBeNull();
      } else {
        await expect(editor).toHaveCount(0);
        expect((await workspace()).workouts.find((w) => w.id === id)?.completion?.notes).toBe(text);
      }
      expect(submissions).toBe(1);
    } finally {
      const workout = (await workspace()).workouts.find((w) => w.id === id)!;
      await mutate(api, [
        ...(workout.completion
          ? [{ action: 'workout.clearCompletion', id, expectedRevision: workout.revision }]
          : []),
        { action: 'workout.delete', id, expectedRevision: workout.revision },
      ]);
    }
  });
}

test('a gateway denial preserves the saved weeks and their original deadline', async ({
  page,
  context,
}) => {
  // WebKit can bypass Playwright network routes once the service worker controls the page.
  function denyAtGateway({ path, status }: { path: string; status: number }) {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.pathname !== path) return fetch(input, init);
      return Promise.resolve(
        new Response('Sign in at the gateway', {
          status,
          headers: { 'Content-Type': 'text/html' },
        }),
      );
    };
  }
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  await onlineDetails(page).click();
  const range = await savedDates(page).innerText();
  const deadline = await page.getByText(/^Offline access until /).innerText();
  await page.evaluate(denyAtGateway, { path: '/api/workspace', status: 403 });
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
  await page.getByText('Offline details', { exact: true }).click();
  await expect(page.getByText(range, { exact: true })).toBeVisible();
  await expect(page.getByText(deadline, { exact: true })).toBeVisible();

  for (const status of [403, 401]) {
    const reader = await context.newPage();
    await reader.addInitScript(denyAtGateway, { path: '/api/auth/status', status });
    await reader.goto('/offline-calendar.html');
    await reader.getByText('Offline details', { exact: true }).click();
    await expect(reader.getByText(range, { exact: true })).toBeVisible();
    await expect(reader.getByText(deadline, { exact: true })).toBeVisible();
    await reader.close();
  }
  await page.goto('/calendar');
  await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toBeVisible();
});

test('a linked workout stays open when the connection drops while viewing its recording', async ({
  page,
  context,
}) => {
  const api = context.request;
  await signIn(api);
  const today = localDate();
  const response = await api.get(`/api/workspace?from=${addDays(today, -10)}&to=${today}`);
  const { state }: { state: WorkspaceState } = await response.json();
  const recording = state.activities.find(
    (a) =>
      a.externalId.startsWith('synthetic:activity:') &&
      !state.workouts.some((w) => w.completion?.activityId === a.id),
  );
  if (!recording) throw new Error('Expected an unlinked demo recording in the saved weeks.');
  const id = randomUUID();
  const title = 'Offline review of a linked workout';
  await mutate(api, [
    {
      action: 'workout.create',
      values: {
        id,
        title,
        sport: recording.sport,
        schedule: { kind: 'independent', date: recording.localDate },
      },
    },
    { action: 'workout.link', id, expectedRevision: 1, activityId: recording.id },
  ]);
  try {
    await page.goto('/calendar');
    await expect(savedDates(page)).toBeAttached();
    await goToCalendarDate(page, recording.localDate);
    await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    const actions = await openRecordActions(page);
    const view = actions.getByRole('button', { name: 'View imported activity' });
    const unlink = actions.getByRole('button', { name: 'Unlink activity' });
    const imported = page.getByRole('dialog', { name: recording.title, exact: true });
    await view.click();
    await expect(imported).toBeVisible();

    await context.setOffline(true);
    await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
    await expect(imported).toHaveCount(0);
    await expect(inspector.getByRole('heading', { name: title })).toBeVisible();
    await expect(inspector.getByText('Completed', { exact: true })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'More actions' })).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect(unlink).toHaveCount(0);

    await context.setOffline(false);
    await openRecordActions(page);
    await expect(unlink).toBeVisible();
    await view.click();
    await expect(imported).toBeVisible();
  } finally {
    await mutate(api, [
      { action: 'workout.unlink', id, expectedRevision: 1 },
      { action: 'workout.delete', id, expectedRevision: 1 },
    ]);
  }
});

for (const view of ['live calendar', 'offline reader']) {
  test(`a server-revoked login clears the device copy from the ${view}`, async ({
    page,
    context,
    playwright,
  }) => {
    await signIn(context.request);
    await page.goto('/calendar');
    await expect(savedDates(page)).toBeAttached();
    const other = await playwright.request.newContext({
      baseURL: origin,
      storageState: await context.storageState(),
    });
    try {
      if (view === 'offline reader') {
        await context.setOffline(true);
        await page.reload();
        await expect(page.getByRole('button', { name: 'Go to date', exact: true })).toBeVisible();
      }
      expect((await other.post('/api/auth/logout', { headers })).ok()).toBe(true);
      if (view === 'offline reader') await context.setOffline(false);
      else await page.getByRole('button', { name: 'Next week', exact: true }).click();
      await expect(page).toHaveURL((url) => url.pathname === '/login');
      await context.setOffline(true);
      await page.goto('/calendar');
      await expect(page.getByText(/No saved calendar available/)).toBeVisible();
    } finally {
      await other.dispose();
    }
  });
}

test('an active app advances the saved weeks while browsing another month', async ({
  page,
  context,
}) => {
  await signIn(context.request);
  const week = 7 * 86400000;
  const first = new Date(Date.now() - 2 * week);
  const following = new Date(first.getTime() + week);
  await page.clock.install({ time: first });
  await page.goto('/calendar');
  await onlineDetails(page).click();
  await expect(savedDates(page)).toBeVisible();
  const previous = await savedDates(page).innerText();
  await goToCalendarDate(page, '2020-02-10');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', /2020-02-/);
  await expect(savedDates(page)).toHaveText(previous);
  await page.clock.setSystemTime(following);
  await page.clock.fastForward(61000);
  await expect(savedDates(page)).not.toHaveText(previous);
});

test('opening a different month saves both ends of the five weeks only after their read succeeds', async ({
  page,
  context,
}) => {
  const api = context.request;
  await signIn(api);
  const today = localDate();
  const { state }: { state: WorkspaceState } = await (
    await api.get(`/api/workspace?from=${today}&to=${today}`)
  ).json();
  const range = offlineRange(
    state.profile,
    new Date(),
    await page.evaluate(() => navigator.language),
  );
  const workouts = [
    {
      id: randomUUID(),
      date: range.from,
      title: 'First saved day',
      notes: 'Start with ten easy minutes.',
    },
    {
      id: randomUUID(),
      date: range.to,
      title: 'Last saved day',
      notes: 'Finish with four strides.',
    },
  ];
  await mutate(
    api,
    workouts.map(({ date, ...values }) => ({
      action: 'workout.create',
      values: { ...values, sport: 'running', schedule: { kind: 'independent', date } },
    })),
  );
  try {
    await page.addInitScript(({ from, to }) => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (
          url.pathname === '/api/workspace' &&
          url.searchParams.get('from') === from &&
          url.searchParams.get('to') === to &&
          !sessionStorage.getItem('allow-five-week-read')
        )
          return Promise.resolve(new Response('Temporarily unavailable', { status: 503 }));
        return fetch(input, init);
      };
    }, range);
    await page.goto('/calendar?date=2020-02-10');
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', /2020-02-/);
    await expect(
      page.getByText(
        'Workouts could not be saved for offline use. Calendar will try again on its next online refresh.',
      ),
    ).toBeVisible();
    await expect(savedDates(page)).toHaveCount(0);
    await page.evaluate(() => sessionStorage.setItem('allow-five-week-read', 'yes'));
    const completeRead = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/workspace' &&
        url.searchParams.get('from') === range.from &&
        url.searchParams.get('to') === range.to &&
        url.searchParams.get('workouts') !== 'all' &&
        response.ok()
      );
    });
    await page.getByRole('button', { name: 'Next week', exact: true }).click();
    await completeRead;
    await expect(savedDates(page)).toBeAttached();
    await onlineDetails(page).click();
    const updated = await page.getByText(/^Updated /).innerText();
    await page.evaluate(() => sessionStorage.removeItem('allow-five-week-read'));
    await page.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Your previous copy is still available.' }),
    ).toBeVisible();
    await expect(page.getByText(updated, { exact: true })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    for (const { date, title, notes } of workouts) {
      await goToCalendarDate(page, date);
      await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
      await expect(page.getByText(notes, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Close workout details' }).click();
    }
  } finally {
    await context.setOffline(false);
    await mutate(
      api,
      workouts.map(({ id }) => ({ action: 'workout.delete', id, expectedRevision: 1 })),
    );
  }
});

test('removal survives browsing and sign-out clears a saved calendar in another tab', async ({
  page,
  context,
}) => {
  await signIn(context.request);
  await page.goto('/calendar');
  await onlineDetails(page).click();
  await page.getByRole('button', { name: 'Remove offline data' }).click();
  await expect(page.getByText('Offline data removed')).toBeVisible();
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  const other = await context.newPage();
  await other.goto('/offline-calendar.html');
  await expect(other.getByText(/No saved calendar available/)).toBeVisible();
  await page.reload();
  await expect(savedDates(page)).toBeAttached();
  await other.reload();
  await expect(other.getByRole('button', { name: 'Go to date', exact: true })).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(other.getByText(/No saved calendar available/)).toBeVisible();
  await context.setOffline(true);
  await other.goto('/calendar');
  await expect(other.getByText(/No saved calendar available/)).toBeVisible();
});

test('an offline editor closes at the offline access deadline', async ({
  page,
  context,
  request,
}, info) => {
  await page.clock.install();
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  const agent = await connectAgent(page, request, 'Synthetic offline sidebar');
  try {
    await agent.submit(`Offline sidebar ${info.project.name} ${randomUUID().slice(0, 6)}`);
    await page.reload();
    await expect(savedDates(page)).toBeAttached();
    const sidebarFacts = page.locator('.nav-fact:not(:empty)');
    const waitingLine = sidebarFacts.filter({ hasText: /proposals? waiting$/ });

    await openTools(page);
    await expect(sidebarFacts.filter({ hasNotText: /proposals? waiting$/ })).not.toHaveCount(0);
    await expect(waitingLine).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add workout', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Add workout' });
    await editor.getByRole('textbox', { name: 'Workout title', exact: true }).fill('Offline draft');
    await context.setOffline(true);
    await expect(editor.getByRole('button', { name: 'Add workout' })).toBeDisabled();
    await page.clock.fastForward(8 * 86400000);
    await expect(editor).toHaveCount(0);
    await expect(page.getByText(/No saved calendar available/)).toBeVisible();
    await openTools(page);
    await expect(sidebarFacts).toHaveCount(0);
    await expect(waitingLine).toHaveCount(0);
    await expect(page.getByRole('listitem').filter({ hasText: 'Assistant' })).toContainText(
      /proposals? waiting for review/,
    );
  } finally {
    await context.setOffline(false);
    await agent.disconnect();
  }
});

test('a saved workout expires after seven days offline', async ({ page, context }) => {
  await signIn(context.request);
  await page.goto('/calendar');
  await expect(savedDates(page)).toBeAttached();
  await page.close();
  await context.setOffline(true);
  const cold = await context.newPage();
  const afterExpiry = new Date(Date.now() + 8 * 86400000);
  await cold.clock.setFixedTime(afterExpiry);
  await cold.goto('/calendar');
  await expect(cold.getByText(/No saved calendar available/)).toBeVisible();
  await context.setOffline(false);
  const renewal = cold.getByText('Open Calendar online to refresh offline access.', {
    exact: true,
  });
  await expect(renewal).toBeVisible();
  await goToCalendarDate(cold, addDays(localDate(afterExpiry), 7));
  await onlineDetails(cold).click();
  await expect(cold.getByText('No saved calendar available.', { exact: true })).toBeVisible();
  await expect(renewal).toBeVisible();
});

test('removing the saved calendar clears other open tabs without BroadcastChannel', async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  });
  await signIn(context.request);
  await page.goto('/calendar');
  await onlineDetails(page).click();
  await expect(savedDates(page)).toBeVisible();
  const saved = await context.newPage();
  await saved.goto('/offline-calendar.html');
  await expect(saved.getByRole('button', { name: 'Go to date', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Remove offline data' }).click();
  await expect(saved.getByText(/No saved calendar available/)).toBeVisible();
});

test('overlapping saves time out together and a later week retries reader preparation', async ({
  page,
  context,
}) => {
  await signIn(context.request);
  await page.clock.install();
  await page.addInitScript(() => {
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = () => {
      navigator.serviceWorker.register = register;
      return new Promise<ServiceWorkerRegistration>(() => {});
    };
  });
  await page.goto('/calendar');
  const next = page.getByRole('button', { name: 'Next week', exact: true });
  await expect(next).toBeEnabled();
  const first = (await firstCalendarWeek(page).getAttribute('data-week-start'))!;
  await next.click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', addDays(first, 7));
  await page.clock.fastForward(16_000);
  const warning = page.getByText(
    'Workouts could not be saved for offline use. Calendar will try again on its next online refresh.',
  );
  await expect(warning).toBeVisible();
  await page.getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(savedDates(page)).toBeAttached();
  await expect(warning).toHaveCount(0);
});

test('the first save is silent until a failure needs attention', async ({ page, context }) => {
  await signIn(context.request);
  await page.addInitScript(() => {
    const start = new Promise<void>((resolve) => {
      window.addEventListener('start-offline-save', () => resolve(), { once: true });
    });
    const register = ServiceWorkerContainer.prototype.register;
    ServiceWorkerContainer.prototype.register = async function (...args) {
      await start;
      return register.apply(this, args);
    };
  });
  await page.addInitScript(interruptOfflineWrites);
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await expect(
    page.getByText(/Saving workouts for offline use|Preparing offline calendar|Ready offline/),
  ).toBeHidden();
  await expect(page.locator('.offline-calendar-warning')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('start-offline-save')));
  await expect(
    page.getByRole('status').filter({ hasText: 'Workouts could not be saved for offline use.' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toBeVisible();
  await expect(savedDates(page)).toHaveCount(0);
  await onlineDetails(page).click();
  await expect(page.getByText('No saved calendar available.', { exact: true })).toBeVisible();
});

test('an interrupted device write keeps the previous update time and access deadline', async ({
  page,
  context,
}) => {
  await signIn(context.request);
  await page.goto('/calendar');
  await onlineDetails(page).click();
  const updated = await page.getByText(/^Updated /).innerText();
  const deadline = await page.getByText(/^Offline access until /).innerText();
  await page.evaluate(interruptOfflineWrites);
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Your previous copy is still available.' }),
  ).toBeVisible();
  await expect(page.getByText(updated, { exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await page.getByText('Offline details', { exact: true }).click();
  await expect(page.getByText(updated, { exact: false })).toBeVisible();
  await expect(page.getByText(deadline, { exact: true })).toBeVisible();
});

async function seedPastWorkouts(request: APIRequestContext, locale: string) {
  const today = localDate();
  const envelope = await (await request.get(`/api/workspace?from=${today}&to=${today}`)).json();
  const range = offlineRange(envelope.state.profile as Profile, new Date(), locale);
  const id = randomUUID(),
    title = 'Aerobic intervals';
  const strengthId = randomUUID(),
    strengthTitle = 'Single-leg strength';
  const schedule = { kind: 'independent', date: range.from };
  const cues = 'Stay relaxed and check your form between efforts.\n\n'.repeat(20);
  await mutate(request, [
    {
      action: 'workout.create',
      values: {
        id,
        title,
        sport: 'running',
        schedule,
        durationSeconds: 2400,
        distanceMeters: 6000,
        notes: cues + 'Finish with an easy jog.',
        steps: [
          {
            kind: 'repeat',
            times: 3,
            steps: [
              {
                kind: 'work',
                durationSeconds: 120,
                target: { kind: 'heartRateBpm', min: 140, max: 150 },
              },
            ],
          },
        ],
      },
    },
    {
      action: 'workout.create',
      values: {
        id: strengthId,
        title: strengthTitle,
        notes: cues,
        sport: 'fitness_equipment',
        sportSubgroup: 'strength_training',
        schedule,
        durationSeconds: 1800,
        exercises: [
          {
            name: 'Split squat',
            sets: 3,
            repetitions: '8 per side',
            restSeconds: 60,
            instructions: 'Use the low step.',
          },
        ],
      },
    },
  ]);
  return { range, id, title, strengthId, strengthTitle };
}

for (const theme of ['light', 'dark']) {
  test(`cold offline workout review and reconnect in ${theme}`, async ({
    page,
    context,
    request,
  }) => {
    await signIn(request);
    await signIn(context.request);
    const { range, id, title, strengthId, strengthTitle } = await seedPastWorkouts(
      request,
      await page.evaluate(() => navigator.language),
    );
    try {
      await mutate(request, [
        {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: { status: 'completed', performedDate: range.from },
        },
      ]);
      await context.addInitScript((t) => localStorage.setItem('athlete-panel-theme', t), theme);
      await page.goto('/calendar');
      await expect(savedDates(page)).toBeAttached();
      await expect(savedDates(page)).toBeHidden();
      await expect(page.getByText(/Ready offline|Preparing offline calendar/)).toHaveCount(0);
      await expect(page.locator('.offline-calendar-warning')).toHaveCount(0);
      await expect(page.getByText(title, { exact: true })).toHaveCount(0);

      const manifest = await (await request.get('/manifest.webmanifest')).json();
      expect(manifest).toMatchObject({ start_url: '/calendar', display: 'standalone' });
      for (const icon of manifest.icons)
        expect((await request.get(icon.src)).headers()['content-type']).toContain('image/png');

      const appearance = await calendarAppearance(page);
      const onlineWeek = (await firstCalendarWeek(page).getAttribute('data-week-start'))!;
      await onlineDetails(page).click();
      await expect(savedDates(page)).toBeVisible();
      const stamp = await page.getByText(/^Updated /).innerText();
      await context.setOffline(true);
      await expect(page.getByText('You’re offline', { exact: true })).toBeVisible();
      await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', onlineWeek);
      await expect(page.getByRole('button', { name: 'Add workout', exact: true })).toHaveCount(0);
      expect(await calendarAppearance(page)).toEqual(appearance);
      await goToCalendarDate(page, onlineWeek);
      await page.getByRole('button', { name: 'Next week', exact: true }).click();
      await expect(firstCalendarWeek(page)).toHaveAttribute(
        'data-week-start',
        addDays(onlineWeek, 7),
      );
      await page.getByText('Offline details', { exact: true }).click();
      await expect(page.getByText(stamp, { exact: true })).toBeVisible();
      await page.close();
      const cold = await context.newPage();
      const linkedDate = theme === 'dark' ? addDays(onlineWeek, 2) : undefined;
      const address = linkedDate ? '/calendar?date=' + linkedDate : manifest.start_url;
      await cold.goto(address);
      await expect(cold.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
      await expect(cold.getByText('You’re offline', { exact: true })).toBeVisible();
      await expect(cold.getByRole('button', { name: 'Go to date', exact: true })).toBeVisible();
      await expect(cold.locator('html')).toHaveAttribute('data-theme', theme);
      if (test.info().project.name !== 'desktop') await expectPhoneDayAtTop(cold, linkedDate);
      await goToCalendarDate(cold, range.from);
      const interval = cold.getByRole('button', { name: 'Open ' + title, exact: true });
      await expect(interval).toHaveClass(/calendar-session/);
      await expect(interval).toHaveAttribute('data-status', 'completed');
      await expect(
        cold.getByRole('button', { name: 'Open ' + strengthTitle, exact: true }),
      ).toHaveAttribute('draggable', 'false');
      expect(await calendarAppearance(cold)).toEqual(appearance);
      await cold.evaluate(() => window.scrollTo(0, 0));
      await expect(interval).toBeVisible();
      const desktop = test.info().project.name === 'desktop';
      if (desktop) await cold.setViewportSize({ width: 1600, height: 940 });
      await interval.click();
      const run = cold.locator('.inspector').filter({ hasText: title });
      await expect(run.getByText('Completed', { exact: true })).toBeVisible();
      await expect(run.getByRole('button', { name: 'Edit completion' })).toHaveCount(0);
      await expect(run.getByText('Repeat 3 times')).toBeVisible();
      await expect(run.getByText('3 × 2 min · 140–150 bpm', { exact: true })).toBeVisible();
      await expect(run.getByText('140–150 bpm', { exact: true })).toBeVisible();
      await expect(run.getByText('Finish with an easy jog.')).toBeVisible();
      if (desktop) {
        await run.evaluate((panel) => panel.scrollTo(0, panel.scrollHeight));
        await expect.poll(() => run.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(100);
      } else {
        await cold.getByRole('button', { name: 'Close workout details' }).click();
      }
      await cold.getByRole('button', { name: 'Open ' + strengthTitle, exact: true }).click();
      const strength = cold.locator('.inspector').filter({ hasText: strengthTitle });
      await expect(strength.getByRole('heading', { name: strengthTitle })).toBeInViewport();
      if (desktop) await expect(strength).toHaveJSProperty('scrollTop', 0);
      await expandExercise(strength, /Split squat/);
      await strength.getByText('Instructions', { exact: true }).click();
      await expect(strength.getByText('Use the low step.')).toBeVisible();
      await cold.getByRole('button', { name: 'Close workout details' }).click();
      expect(await cold.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await (await calendarDateOption(cold, addDays(range.from, -1))).click();
      await expect(cold.locator('.calendar-unavailable').first()).toBeFocused();
      await expect(cold.getByText('Unavailable offline', { exact: true }).first()).toBeVisible();

      await goToCalendarDate(cold, range.from);
      await interval.click();
      await mutate(request, [{ action: 'workout.delete', id: strengthId, expectedRevision: 1 }]);
      await context.setOffline(false);
      await expect(
        cold.getByRole('button', { name: 'Edit completion', exact: true }),
      ).toBeVisible();
      await expect(cold).toHaveURL(origin + address);
      await expect(run.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await context.setOffline(true);
      await expect(
        cold.locator('.inspector').getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      await expect(cold.getByRole('button', { name: 'Edit completion', exact: true })).toHaveCount(
        0,
      );
      await context.setOffline(false);
      await expect(
        cold.getByRole('button', { name: 'Edit completion', exact: true }),
      ).toBeVisible();
      await expect(
        cold.locator('.inspector').getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      await cold.getByRole('button', { name: 'Close workout details' }).click();

      await cold.reload();
      await expect(savedDates(cold)).toBeAttached();
      await expect(cold.locator('.inspector')).toHaveCount(0);
      if (test.info().project.name !== 'desktop') await expectPhoneDayAtTop(cold, linkedDate);
      await context.setOffline(true);
      await cold.reload();
      await goToCalendarDate(cold, range.from);
      await expect(cold.getByText(title, { exact: true })).toBeVisible();
      await expect(cold.getByText(strengthTitle, { exact: true })).toHaveCount(0);
      await cold.getByText('Offline details', { exact: true }).click();
      await cold.getByRole('button', { name: 'Remove offline data' }).click();
      await cold.reload();
      await expect(cold.getByText(/No saved calendar available/)).toBeVisible();
      await context.setOffline(false);
      await expect(savedDates(cold)).toBeAttached();
    } finally {
      const { state } = await (
        await request.get(`/api/workspace?from=${range.from}&to=${range.to}`)
      ).json();
      const cleanup = state.workouts
        .filter((w: { id: string }) => w.id === id || w.id === strengthId)
        .flatMap((w: { id: string; revision: number; completion: unknown }) => [
          ...(w.completion
            ? [{ action: 'workout.clearCompletion', id: w.id, expectedRevision: w.revision }]
            : []),
          {
            action: 'workout.delete',
            id: w.id,
            expectedRevision: w.revision,
          },
        ]);
      if (cleanup.length) await mutate(request, cleanup);
    }
  });
}

for (const theme of ['light', 'dark']) {
  test(
    'workout attachments open after a cold offline launch in ' + theme,
    async ({ page, context }) => {
      const title = 'Strength and mobility ' + randomUUID().slice(0, 8);
      const date = localDate(new Date(), 'Europe/Paris');
      const id = randomUUID();
      const pdf = await PDFDocument.create();
      pdf.addPage([340, 480]).drawText('Strength circuit', { x: 20, y: 420 });
      const last = pdf.addPage([340, 480]);
      last.drawText('Stretching', { x: 20, y: 420 });
      const swatch = await pdf.embedPng(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      );
      last.drawImage(swatch, { x: 20, y: 20, width: 300, height: 360 });
      const pdfBytes = Buffer.from(await pdf.save());
      const gif = Buffer.from(
        '47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b',
        'hex',
      );
      const input = (name: string) =>
        page.getByRole('group', { name, exact: true }).locator('input[type=file]');
      await context.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await signIn(context.request);
      await mutate(context.request, [
        {
          action: 'workout.create',
          values: {
            id,
            title,
            sport: 'fitness_equipment',
            sportSubgroup: 'strength_training',
            schedule: { kind: 'independent', date },
            exercises: [
              { name: 'Squat', repetitions: '8' },
              { name: 'Hip flexor stretch', repetitions: '30 seconds' },
            ],
          },
        },
      ]);
      try {
        await page.goto('/calendar');
        await page
          .getByRole('button', { name: new RegExp(title) })
          .first()
          .click();
        const actions = await editWorkout(page);
        await input('Workout files').setInputFiles({
          name: 'circuit.pdf',
          mimeType: 'application/pdf',
          buffer: pdfBytes,
        });
        await input('Exercise 1 files').setInputFiles({
          name: 'squat.gif',
          mimeType: 'image/gif',
          buffer: gif,
        });
        await page.getByRole('button', { name: 'Save workout', exact: true }).click();
        await actions.getByRole('button', { name: 'Done' }).click();
        await expandExercise(page.locator('.inspector'), /Squat/);
        await expect(page.getByRole('button', { name: 'Preview squat.gif' })).toBeVisible();
        await page.getByRole('button', { name: 'Log workout', exact: true }).click();
        await page
          .getByRole('dialog', { name: 'Log completion' })
          .getByRole('button', { name: /02 Hip flexor stretch/ })
          .click();
        await input('Exercise 2 log files').setInputFiles({
          name: 'after.gif',
          mimeType: 'image/gif',
          buffer: gif,
        });
        await page.getByRole('button', { name: 'Review log' }).click();
        await page.getByRole('button', { name: 'Save completion' }).click();
        await expandExercise(page.locator('.inspector'), /Hip flexor stretch/);
        await expect(page.getByRole('button', { name: 'Preview after.gif' })).toBeVisible();
        await page.getByRole('button', { name: 'Close workout details' }).click();
        await onlineDetails(page).click();
        await expect(page.getByText(/^2 of 2 files available offline/)).toBeVisible();
        await page.close();
        await context.setOffline(true);
        const cold = await context.newPage();
        await cold.goto('/calendar?date=' + date);
        await cold.getByRole('button', { name: 'Open ' + title, exact: true }).click();
        await expect(cold.getByText('after.gif')).toHaveCount(0);
        await expect(cold.locator('html')).toHaveAttribute('data-theme', theme);
        await expandExercise(cold.locator('.inspector'), /Squat/);
        const thumb = cold.getByRole('button', { name: 'Preview squat.gif' });
        await expect(thumb.locator('img')).toBeVisible();
        await thumb.click();
        await cold.getByRole('button', { name: 'Play GIF' }).click();
        await expect(cold.getByRole('img', { name: 'squat.gif' })).toBeVisible();
        await cold.getByRole('button', { name: 'Stop GIF' }).click();
        await cold.getByRole('button', { name: 'Close preview' }).click();
        await cold.getByRole('button', { name: 'Preview circuit.pdf' }).click();
        await expect(cold.getByText('Page 1 of 2')).toBeVisible();
        const reader = cold.getByRole('dialog', { name: 'circuit.pdf' });
        await reader.getByRole('button', { name: 'Next', exact: true }).click();
        await reader.getByRole('button', { name: 'Zoom in' }).click();
        await expect(reader.getByText('150%')).toBeVisible();
        await expect(reader.locator('canvas')).toHaveAttribute('aria-label', 'PDF page 2');
        await expect
          .poll(() =>
            reader.locator('canvas').evaluate((element) => {
              const canvas = element as HTMLCanvasElement;
              const pixel = canvas
                .getContext('2d')!
                .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
              return canvas.width > 1800 && pixel[3] === 255 && pixel[0] === 0;
            }),
          )
          .toBe(true);
        await reader.getByRole('button', { name: 'Close preview' }).click();
        await expect(thumb).toBeVisible();
        await cold.close();
      } finally {
        await context.setOffline(false);
        const response = await context.request.post('/api/plugins/training/workout-files', {
          headers,
          data: { workoutIds: [id], preparationOnly: false },
        });
        const links = (await response.json()) as {
          file: { id: string; revision: number };
          usage: string;
        }[];
        const revision = links.some((l) => l.usage === 'log') ? 3 : links.length ? 2 : 1;
        if (revision === 3)
          await mutate(context.request, [
            { action: 'workout.clearCompletion', id, expectedRevision: 3 },
          ]);
        await mutate(context.request, [
          { action: 'workout.delete', id, expectedRevision: revision === 3 ? 4 : revision },
        ]);
        for (const { file } of links)
          await context.request.post('/api/plugins/training/manage-file', {
            headers,
            data: {
              id: file.id,
              revision: file.revision,
              action: 'delete',
              confirm: true,
              idempotencyKey: randomUUID(),
            },
          });
      }
    },
  );
}

test('workout file sync retries an interrupted write, shares bytes between boundary days and removes them', async ({
  page,
  context,
}) => {
  const api = context.request;
  await signIn(api);
  const today = localDate();
  const envelope = await (await api.get('/api/workspace?from=' + today + '&to=' + today)).json();
  const range = offlineRange(
    envelope.state.profile,
    new Date(),
    await page.evaluate(() => navigator.language),
  );
  const ids = [randomUUID(), randomUUID()];
  const fileName = 'boundary-' + randomUUID() + '.gif';
  const response = await api.post('/api/plugins/training/uploads/file', {
    headers,
    multipart: {
      metadata: JSON.stringify({ idempotencyKey: randomUUID() }),
      file: {
        name: fileName,
        mimeType: 'image/gif',
        buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      },
    },
  });
  expect(response.ok()).toBe(true);
  const file = await response.json();
  const commands = ids.map((id, i) => ({
    action: 'workout.create',
    values: {
      id,
      title: 'Boundary ' + id.slice(0, 6),
      sport: 'running',
      schedule: { kind: 'independent', date: i ? range.to : range.from },
    },
  }));
  const fileEdits = ids.map((workoutId) => ({
    workoutId,
    fileId: file.id,
    exerciseId: null,
    usage: 'preparation',
    remove: false,
  }));
  expect(
    (
      await api.post('/api/plugins/training/mutate', {
        headers,
        data: { commands, fileEdits, idempotencyKey: randomUUID() },
      })
    ).ok(),
  ).toBe(true);
  try {
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const result = put.apply(this, args);
        if (
          this.name === 'calendar' &&
          String(args[1]).startsWith('file:') &&
          !sessionStorage.getItem('fail-once')
        ) {
          sessionStorage.setItem('fail-once', '1');
          this.transaction.abort();
        }
        return result;
      };
    });
    await page.goto('/calendar');
    await expect(page.locator('.offline-calendar-warning')).toContainText(fileName);
    await onlineDetails(page).click();
    await expect(page.getByText('0 of 1 files available offline')).toBeVisible();
    await page.reload();
    await onlineDetails(page).click();
    await expect(page.getByText('1 of 1 files available offline')).toBeVisible();
    const keys = () =>
      page.evaluate(
        () =>
          new Promise<IDBValidKey[]>((resolve, reject) => {
            const open = indexedDB.open('athlete-panel-offline-calendar-v1', 1);
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const req = open.result.transaction('calendar').objectStore('calendar').getAllKeys();
              req.onsuccess = () => {
                open.result.close();
                resolve(req.result);
              };
            };
          }),
      );
    expect(await keys()).toEqual(['copy', 'file:' + file.id]);
    await context.setOffline(true);
    await page.reload();
    for (const [index, date] of [range.from, range.to].entries()) {
      await goToCalendarDate(page, date);
      await page
        .getByRole('button', { name: 'Open ' + commands[index]!.values.title, exact: true })
        .click();
      await expect(
        page.getByRole('button', { name: 'Preview ' + fileName }).locator('img'),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Close workout details' }).click();
    }
    await page.getByText('Offline details', { exact: true }).click();
    await page.getByRole('button', { name: 'Remove offline data' }).click();
    await expect.poll(keys).toEqual(['copy']);
  } finally {
    await context.setOffline(false);
    await mutate(
      api,
      ids.map((id) => ({ action: 'workout.delete', id, expectedRevision: 1 })),
    );
    await api.post('/api/plugins/training/manage-file', {
      headers,
      data: {
        id: file.id,
        revision: file.revision,
        action: 'delete',
        confirm: true,
        idempotencyKey: randomUUID(),
      },
    });
  }
});

test('removing the saved calendar during a download keeps late file writes out', async ({
  page,
  context,
}) => {
  const api = context.request;
  await signIn(api);
  const id = randomUUID(),
    date = localDate();
  const created = await api.post('/api/plugins/training/uploads/file', {
    headers,
    multipart: {
      metadata: JSON.stringify({ idempotencyKey: randomUUID() }),
      file: {
        name: 'late.gif',
        mimeType: 'image/gif',
        buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      },
    },
  });
  const file = await created.json();
  const commands = [
    {
      action: 'workout.create',
      values: {
        id,
        title: 'Delayed download',
        sport: 'running',
        schedule: { kind: 'independent', date },
      },
    },
  ];
  expect(
    (
      await api.post('/api/plugins/training/mutate', {
        headers,
        data: {
          commands,
          fileEdits: [
            {
              workoutId: id,
              fileId: file.id,
              exerciseId: null,
              remove: false,
              usage: 'preparation',
            },
          ],
          idempotencyKey: randomUUID(),
        },
      })
    ).ok(),
  ).toBe(true);
  try {
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]).includes('/downloads/thumbnail?')) {
          document.documentElement.dataset.delayed = 'true';
          await new Promise<void>((resolve) =>
            window.addEventListener('release-thumbnail', () => resolve(), { once: true }),
          );
          document.documentElement.dataset.delayed = 'released';
        }
        return response;
      };
    });
    await page.goto('/calendar');
    await expect(page.locator('html')).toHaveAttribute('data-delayed', 'true');
    await onlineDetails(page).click();
    await page.getByRole('button', { name: 'Remove offline data' }).click();
    await expect(page.getByText('Offline data removed')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('release-thumbnail')));
    await expect(page.locator('html')).toHaveAttribute('data-delayed', 'released');
    await context.setOffline(true);
    const reader = await context.newPage();
    await reader.goto('/calendar');
    await expect(reader.getByText(/No saved calendar|No offline calendar/).first()).toBeVisible();
    await expect(reader.getByText('Delayed download')).toHaveCount(0);
    await reader.close();
  } finally {
    await context.setOffline(false);
    await mutate(api, [{ action: 'workout.delete', id, expectedRevision: 1 }]);
    await api.post('/api/plugins/training/manage-file', {
      headers,
      data: {
        id: file.id,
        revision: file.revision,
        action: 'delete',
        confirm: true,
        idempotencyKey: randomUUID(),
      },
    });
  }
});
