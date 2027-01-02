import { openRecordActions, editWorkout, done } from './record-details';
import { openPlanHistory } from './plan-picker';
import { randomUUID } from 'node:crypto';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { CommandInput } from '@athlete-panel/contracts';

const start = '2026-03-25';
const destination = '2026-03-30';
const mutationRoute = '**/api/plugins/training/mutate';
const day = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);
const card = (page: Page | Locator, id: string) => page.locator(`[data-scheduled-workout="${id}"]`);

async function save(page: Page, commands: CommandInput[]) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: process.env.PLAYWRIGHT_BASE_URL! },
    data: { commands, idempotencyKey: randomUUID() },
  });
  await expect(response).toBeOK();
}

const test = base.extend<{ sessions: { plan: string; run: string; ride: string; rest: string } }>({
  sessions: async ({ page, baseURL }, use) => {
    const login = await page.request.post('/api/auth/login', {
      headers: { Origin: baseURL! },
      data: { password: process.env.E2E_PASSWORD },
    });
    await expect(login).toBeOK();
    const plan = randomUUID(),
      run = randomUUID(),
      ride = randomUUID(),
      rest = randomUUID();
    const inPlan = (day: number) => ({ kind: 'plan' as const, planId: plan, day });
    await save(page, [
      {
        action: 'plan.create',
        values: { id: plan, title: 'Calendar drag test', startDate: start },
      },
      {
        action: 'workout.create',
        values: {
          id: run,
          title: 'Spring run',
          sport: 'running',
          schedule: inPlan(1),
          durationSeconds: 1800,
        },
      },
      {
        action: 'workout.create',
        values: {
          id: ride,
          title: 'Spring ride',
          sport: 'cycling',
          schedule: inPlan(6),
          durationSeconds: 3600,
        },
      },
      {
        action: 'workout.create',
        values: {
          id: rest,
          title: 'Spring rest',
          kind: 'rest',
          sport: null,
          schedule: inPlan(6),
          order: 2,
        },
      },
    ]);
    try {
      await page.clock.setFixedTime(new Date('2026-03-26T12:00:00Z'));
      await use({ plan, run, ride, rest });
    } finally {
      await save(page, [{ action: 'plan.delete', id: plan, expectedRevision: 1 }]);
    }
  },
});

async function hideOfflineCalendarWarning(page: Page) {
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.offline-calendar-warning { display: none; }';
      document.head.append(style);
    });
  });
}

async function openCalendar(page: Page, theme: string, run: string) {
  await page.addInitScript((name) => localStorage.setItem('athlete-panel-theme', name), theme);
  await hideOfflineCalendarWarning(page);
  await page.goto('/calendar');
  await expect(card(day(page, start), run)).toBeVisible();
}

async function holdOver(page: Page, source: Locator, target: Locator) {
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  const x = from.x + 15,
    y = from.y + 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 14, y, { steps: 4 });
  await page.mouse.move(to.x + 12, to.y + 9, { steps: 6 });
  await page.mouse.move(to.x + 13, to.y + 9);
}

async function holdResponse(page: Page, url: string, outcome: 'success' | 'lost' = 'success') {
  let markReady!: () => void;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    url,
    async (route) => {
      const response = await route.fetch();
      await expect(response).toBeOK();
      markReady();
      await held;
      await route.fulfill(outcome === 'success' ? { response } : { status: 502, body: '' });
    },
    { times: 1 },
  );
  return { ready, release };
}

for (const theme of ['light', 'dark']) {
  test(`calendar placement and inspector controls in ${theme}`, async ({
    page,
    sessions,
  }, info) => {
    const { run, ride, rest } = sessions;
    await openCalendar(page, theme, run);
    const runner = card(page, run);
    if (info.project.name === 'mobile') {
      await expect(runner).toHaveAttribute('draggable', 'false');
      await runner.tap();
      const inspector = page.getByRole('complementary', { name: 'Workout details' });
      await expect(inspector.getByRole('button', { name: 'Log workout' })).toBeVisible();
      await editWorkout(page);
      await expect(page.getByLabel('Day in plan')).toHaveValue('1');
      return;
    }
    await expect(runner).toHaveAttribute('draggable', 'true');
    await expect(card(page, rest)).toHaveAttribute('draggable', 'true');
    let writes = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/training/mutate')) writes++;
    });
    await holdOver(page, runner, day(page, '2026-03-24'));
    await expect(page.getByText('This plan starts on 2026-03-25.')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('[data-drop-target]')).toHaveCount(0);
    await holdOver(page, runner, runner);
    await expect(page.locator('[data-drop-edge], .calendar-drop-end')).toHaveCount(0);
    await page.mouse.up();
    await holdOver(page, card(page, ride), card(page, rest));
    await expect(day(page, destination)).toHaveAttribute('data-drop-target', 'true');
    await expect(page.locator('[data-drop-edge], .calendar-drop-end')).toHaveCount(0);
    await page.mouse.up();
    await runner.dragTo(page.getByRole('heading', { name: 'Training calendar', exact: true }));
    expect(writes).toBe(0);

    await holdOver(page, runner, card(page, rest));
    await expect(card(page, rest)).toHaveAttribute('data-drop-edge', 'before');

    await page.mouse.up();
    const moved = card(day(page, destination), run);
    await expect(moved).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: 'Spring run is now on 30 Mar, position 2.' }),
    ).toBeAttached();
    expect(writes).toBe(1);
    await page.reload();
    await expect(day(page, destination).locator('[data-scheduled-workout] strong')).toHaveText([
      'Spring ride',
      'Spring run',
      'Spring rest',
    ]);
    await moved.press('Enter');
    const actions = await openRecordActions(page);
    await actions.getByText('Reorder day', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Move earlier in day' })).toBeVisible();
    await done(actions);
    await page.getByRole('button', { name: 'Close workout details' }).click();

    await page.goto('/plans');
    await openPlanHistory(page);
    await page
      .locator('.training-history-entry')
      .first()
      .getByRole('button', { name: 'Undo', exact: true })
      .click();
    const undo = page.waitForResponse('**/api/plugins/training/undo');
    await page.getByRole('alertdialog').getByRole('button', { name: /Undo/ }).click();
    expect((await undo).ok()).toBe(true);
    // Undo inserts a new audit entry above the move. Older moves can already be undone.
    await expect(page.locator('.training-history-entry').nth(1)).toContainText('Undone');
    await page.goto('/calendar');
    await expect(card(day(page, start), run)).toBeVisible();
    await expect(day(page, destination).locator('[data-scheduled-workout] strong')).toHaveText([
      'Spring ride',
      'Spring rest',
    ]);

    await card(page, rest).dragTo(card(page, ride), { targetPosition: { x: 12, y: 8 } });
    await expect(card(page, rest)).toBeFocused();
    await expect(day(page, destination).locator('[data-scheduled-workout] strong')).toHaveText([
      'Spring rest',
      'Spring ride',
    ]);
    await runner.dragTo(day(page, '2026-03-27'));
    await expect(card(day(page, '2026-03-27'), run)).toBeFocused();
    await runner.dragTo(day(page, destination).locator('.day-number'));
    await expect(day(page, destination).locator('[data-scheduled-workout] strong')).toHaveText([
      'Spring rest',
      'Spring ride',
      'Spring run',
    ]);
  });
}

test('Escape cancels a valid drop and releasing in the gap inserts between the cards', async ({
  page,
  sessions: { run, ride, rest },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  const runner = card(page, run);
  const first = card(page, ride);
  const second = card(page, rest);
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/training/mutate')) writes++;
  });

  await holdOver(page, runner, second);
  await expect(second).toHaveAttribute('data-drop-edge', 'before');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('[data-drop-target]')).toHaveCount(0);
  await expect(card(day(page, start), run)).toBeVisible();
  expect(writes).toBe(0);

  await holdOver(page, runner, second);
  const upper = (await first.boundingBox())!;
  const lower = (await second.boundingBox())!;
  expect(lower.y).toBeGreaterThan(upper.y + upper.height);
  const gapY = (upper.y + upper.height + lower.y) / 2;
  await page.mouse.move(lower.x + 12, gapY);
  await page.mouse.move(lower.x + 13, gapY);
  await expect(second).toHaveAttribute('data-drop-edge', 'before');
  await page.mouse.up();
  await expect(card(day(page, destination), run)).toBeFocused();
  await page.reload();
  await expect(day(page, destination).locator('[data-scheduled-workout] strong')).toHaveText([
    'Spring ride',
    'Spring run',
    'Spring rest',
  ]);
  expect(writes).toBe(1);
});

test('reports a rejected stale move and reloads without announcing or focusing a move', async ({
  page,
  sessions: { run, ride },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'dark', run);
  await save(page, [
    {
      action: 'workout.update',
      id: run,
      expectedRevision: 1,
      values: { title: 'Updated spring run' },
    },
  ]);
  const runner = card(day(page, start), run);
  const rejected = page.waitForResponse((response) => response.url().endsWith('/training/mutate'));
  await runner.dragTo(card(page, ride));
  expect((await rejected).status()).toBe(409);
  const calendar = page.getByRole('region', { name: 'Training calendar workspace' });
  await expect(calendar.getByRole('alert')).toContainText(
    'This item changed. Reload before saving.',
  );
  await expect(page.getByText(/The move could not be confirmed/)).toHaveCount(0);
  await calendar.getByRole('button', { name: 'Reload saved data' }).press('Enter');
  await expect(runner).toContainText('Updated spring run');
  await expect(runner).toHaveAttribute('draggable', 'true');
  await expect(page.locator('.calendar-sticky [role="status"]')).toHaveText(
    'Saved schedule reloaded.',
  );
  await expect(runner).not.toBeFocused();
});

test('reloads a changed destination and an uncertain save without replaying the move', async ({
  page,
  sessions,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  const { run, ride, plan } = sessions;
  await openCalendar(page, 'dark', run);
  const runner = card(page, run);
  await holdOver(page, runner, card(page, ride));
  await expect(card(page, ride)).toHaveAttribute('data-drop-edge', 'before');
  await save(page, [
    {
      action: 'workout.create',
      values: {
        title: 'Concurrent addition',
        sport: 'running',
        schedule: { kind: 'plan', planId: plan, day: 6 },
        order: 3,
      },
    },
  ]);
  await page.mouse.up();
  const reload = page.getByRole('button', { name: 'Reload saved data' });
  await expect(reload).toBeVisible();
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(day(page, start)).toHaveCount(0);
  await reload.click();
  await expect(reload).toHaveCount(0);
  await expect(day(page, start)).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(card(day(page, start), run)).toBeVisible();
  await expect(day(page, destination).getByText('Concurrent addition')).toBeVisible();
  let writes = 0;
  await page.route(mutationRoute, async (route) => {
    writes++;
    expect((await route.fetch()).ok()).toBe(true);
    await route.fulfill({ status: 502, body: '' });
  });
  await runner.dragTo(day(page, '2026-03-27'));
  await expect(reload).toBeVisible();
  await expect(card(day(page, start), run)).toBeVisible();
  await reload.click();
  await expect(card(day(page, '2026-03-27'), run)).toBeFocused();
  await expect(page.locator('.calendar-sticky [role="status"]')).toHaveText(
    'The saved schedule shows Spring run on 27 Mar, position 1.',
  );
  expect(writes).toBe(1);

  await page.unroute(mutationRoute);
  await page.route('**/api/workspace?**', (route) => route.fulfill({ status: 503, body: '' }), {
    times: 1,
  });
  await runner.dragTo(day(page, start));
  await expect(
    page.getByText(/Your change was saved, but the workspace could not refresh/),
  ).toBeVisible();
  await expect(card(day(page, '2026-03-27'), run)).toHaveAttribute('draggable', 'false');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(card(day(page, start), run)).toBeFocused();
  await expect(card(day(page, start), run)).toHaveAttribute('draggable', 'true');
});

test('reports the saved position when an unanswered move never reached the server', async ({
  page,
  sessions: { run, ride },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  await page.route(mutationRoute, (route) => route.fulfill({ status: 502, body: '' }), {
    times: 1,
  });
  const runner = card(day(page, start), run);
  await runner.dragTo(card(page, ride));
  await expect(page.getByText(/The move could not be confirmed/)).toBeVisible();
  await page.getByRole('button', { name: 'Reload saved data' }).click();
  await expect(page.locator('.calendar-sticky [role="status"]')).toHaveText(
    'The saved schedule shows Spring run on 25 Mar, position 1.',
  );
  await expect(runner).toHaveAttribute('draggable', 'true');
  await expect(runner).not.toBeFocused();
});

test('a proposal count read during Reload saved data does not discard the reload', async ({
  page,
  sessions: { run },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  await page.route(
    mutationRoute,
    async (route) => {
      expect((await route.fetch()).ok()).toBe(true);
      await route.fulfill({ status: 502, body: '' });
    },
    { times: 1 },
  );
  const runner = card(page, run);
  await runner.dragTo(day(page, '2026-03-27'));
  const reload = page.getByRole('button', { name: 'Reload saved data' });
  await expect(reload).toBeVisible();
  let proposalCountReads = 0;
  page.on('request', (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/workspace' && searchParams.get('from') === searchParams.get('to'))
      proposalCountReads++;
  });
  await page.clock.fastForward(20_000);
  const heldReload = await holdResponse(page, '**/api/workspace?**');
  await reload.click();
  await heldReload.ready;
  await page.clock.fastForward(11_000);
  await expect.poll(() => proposalCountReads).toBeGreaterThan(0);
  heldReload.release();
  await expect(card(day(page, '2026-03-27'), run)).toBeFocused();
  await expect(page.locator('.calendar-sticky [role="status"]')).toHaveText(
    'The saved schedule shows Spring run on 27 Mar, position 1.',
  );
});

test('keeps move recovery when returning to Calendar after a lost response', async ({
  page,
  sessions: { run, ride },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'dark', run);
  const move = await holdResponse(page, mutationRoute, 'lost');
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/training/mutate')) writes++;
  });
  const target = card(day(page, destination), ride);
  await holdOver(page, card(day(page, start), run), target);
  await expect(target).toHaveAttribute('data-drop-edge', 'before');
  await page.mouse.up();
  await move.ready;
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Season', exact: true }).click();
  await expect(page).toHaveURL(/\/plans$/);
  const lost = page.waitForResponse(
    (r) => r.url().endsWith('/training/mutate') && r.status() === 502,
  );
  move.release();
  await lost;
  await nav.getByRole('link', { name: 'Calendar', exact: true }).click();
  const reload = page.getByRole('button', { name: 'Reload saved data' });
  await expect(reload).toBeVisible();
  await expect(card(day(page, start), run)).toHaveAttribute('draggable', 'false');
  await page.route('**/api/workspace?**', (route) => route.fulfill({ status: 503, body: '' }), {
    times: 1,
  });
  await reload.click();
  await expect(page.getByText(/Saved data could not reload/)).toBeVisible();
  await reload.click();
  await expect(reload).toHaveCount(0);
  await expect(card(day(page, start), run)).toHaveCount(0);
  await expect(card(day(page, destination), run)).toHaveAttribute('draggable', 'true');
  await expect(page.locator('.calendar-sticky [role="status"]')).toHaveText(
    'The saved schedule shows Spring run on 30 Mar, position 1.',
  );
  expect(writes).toBe(1);
});

test('shows the committed move when returning to Calendar during the Training plans refresh', async ({
  page,
  sessions: { run, ride },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  const move = await holdResponse(page, mutationRoute);
  await card(page, run).dragTo(card(page, ride));
  await move.ready;

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Season', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training plans' })).toBeVisible();
  const plansRefresh = await holdResponse(page, '**/api/workspace?**&workouts=plans');
  move.release();
  await plansRefresh.ready;

  await nav.getByRole('link', { name: 'Calendar', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  const original = card(day(page, start), run);
  await expect(original.and(page.locator('[draggable="true"]'))).toHaveCount(0);
  plansRefresh.release();

  const moved = card(day(page, destination), run);
  await expect(moved).toHaveAttribute('draggable', 'true');
  await expect(original).toHaveCount(0);
  // A second move must use the revisions saved by the first one.
  await moved.dragTo(day(page, start));
  await expect(original).toBeFocused();
});

test('keeps the move pending through a round trip and reloads the currently selected week', async ({
  page,
  sessions: { run, ride },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  const move = await holdResponse(page, mutationRoute, 'lost');
  await card(page, run).dragTo(card(page, ride));
  await move.ready;
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Season', exact: true }).click();
  await nav.getByRole('link', { name: 'Calendar', exact: true }).click();
  await expect(card(day(page, start), run)).toHaveAttribute('draggable', 'false');
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(day(page, start)).toHaveCount(0);
  move.release();
  const reload = page.getByRole('button', { name: 'Reload saved data' });
  await reload.click();
  await expect(reload).toHaveCount(0);
  await expect(day(page, start)).toHaveCount(0);
  await expect(card(day(page, destination), run)).toHaveAttribute('draggable', 'true');
});

test('keeps keyboard focus on week navigation when a slow move finishes', async ({
  page,
  sessions: { run, rest },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'light', run);
  const move = await holdResponse(page, mutationRoute);
  await card(page, run).dragTo(card(page, rest), { targetPosition: { x: 12, y: 8 } });
  await move.ready;
  const next = page.getByRole('button', { name: 'Next week', exact: true });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(day(page, start)).toHaveCount(0);
  await expect(next).toBeFocused();
  move.release();
  await expect(
    page.getByRole('status').filter({ hasText: 'Spring run is now on 30 Mar, position 2.' }),
  ).toBeAttached();
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(day(page, destination)).toHaveCount(0);
});

test('keeps focus on a control chosen in the same week while saving', async ({
  page,
  sessions: { run, rest },
}, info) => {
  test.skip(info.project.name !== 'desktop', 'The drag gesture uses a desktop pointer.');
  await openCalendar(page, 'dark', run);
  const move = await holdResponse(page, mutationRoute);
  await card(page, run).dragTo(card(page, rest), { targetPosition: { x: 12, y: 8 } });
  await move.ready;
  const date = page.getByRole('button', { name: 'Go to date', exact: true });
  await date.focus();
  move.release();
  await expect(
    page.getByRole('status').filter({ hasText: 'Spring run is now on 30 Mar, position 2.' }),
  ).toBeAttached();
  await expect(date).toBeFocused();
});
