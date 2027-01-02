import { pairBrowser } from './pair-agent';
import { openPlanActions, openPlanDetails } from './plan-picker';
import { navigate } from './navigation';
import { checkPublicDemo } from '../../scripts/lib/check-public-demo';
import { randomUUID } from 'node:crypto';
import { checkSetupDialog, standaloneAgent } from '../support/agent-cli';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { goToCalendarDate } from './calendar-picker';
import { addDays, startOfWeek } from '../../packages/ui/src/calendar-dates';
import { syntheticGpx } from '../fixtures/race-analysis';
import { openAccountMenu, switchTheme } from './theme';
import type { LibraryFile } from '@athlete-panel/contracts';

const password = process.env.E2E_PASSWORD;
if (!password && process.env.E2E_PUBLIC_DEMO !== 'true')
  throw new Error('Set E2E_PASSWORD for the isolated synthetic browser-test instance.');

async function login(page: Page) {
  await page.goto('/login');
  if (process.env.E2E_PUBLIC_DEMO === 'true') {
    await expect(page.getByText('Please use made-up data.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Enter Demo', exact: true }).click();
  } else {
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}

async function today(page: Page) {
  return page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
}

async function recordedSessionCount(page: Page) {
  const week = page.locator('.calendar-week').first();
  await week.getByRole('button', { name: /^Expand summary/ }).click();
  await week.getByRole('button', { name: 'Show details', exact: true }).click();
  return week
    .getByRole('region', { name: 'Recorded sessions' })
    .locator('.week-section-heading span');
}

test(
  'private pages and workspace data reject unauthenticated access',
  { tag: '@smoke' },
  async ({ page, request }) => {
    const response = await request.get('/api/workspace?from=2026-10-19&to=2026-11-08');
    expect(response.status()).toBe(401);
    expect(await response.text()).not.toContain('workouts');
    await page.goto('/calendar');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enter Demo' })).toHaveCount(0);
    await expect(page.getByText('Please use made-up data.', { exact: false })).toHaveCount(0);
  },
);

test('the private login page shows a password field and keeps recovery help in a closed fold', async ({
  page,
}) => {
  test.skip(process.env.E2E_PUBLIC_DEMO === 'true', 'The public demo has no password field.');
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByText('Sign in to your training workspace.')).toHaveCount(0);
  await expect(page.getByPlaceholder('Your instance password')).toHaveCount(0);
  await expect(page.getByText('No subscription. No central account.')).toHaveCount(0);

  const recoveryText = page.getByText('Use the owner recovery command from your server console.');
  const recoveryFold = page.locator('details.login-help');
  await expect(recoveryFold).not.toHaveAttribute('open', '');
  await expect(recoveryText).toBeHidden();
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await expect(signIn).toBeEnabled();
  await signIn.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByText('Forgot your password?', { exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(recoveryFold).toHaveAttribute('open', '');
  await expect(recoveryText).toBeVisible();
});

test(
  'a private login persists and refreshes its browser cookie when the workspace opens',
  { tag: '@smoke' },
  async ({ context, page }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
    const origin = process.env.PLAYWRIGHT_BASE_URL!;
    const result = await context.request.post('/api/auth/login', {
      headers: { Origin: origin },
      data: { password },
    });
    expect(result.ok()).toBe(true);
    const sessionCookie = async () =>
      (await context.cookies(origin)).find((cookie) => cookie.name === 'athlete_panel_session');
    const cookie = (await sessionCookie())!;
    const yearFromNow = Date.now() / 1000 + 365 * 86400;
    expect(cookie.expires).toBeGreaterThan(yearFromNow);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });

    await context.addCookies([{ ...cookie, expires: Math.floor(Date.now() / 1000) + 3600 }]);
    await page.goto('/calendar');
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    await expect.poll(async () => (await sessionCookie())?.expires).toBeGreaterThan(yearFromNow);
    await openAccountMenu(page);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(Boolean(await sessionCookie())).toBe(false);
  },
);

test('a private login opens the workspace without Web Locks and skips cookie renewal', async ({
  page,
}) => {
  test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  const [read] = await Promise.all([page.waitForRequest('**/api/workspace?*'), login(page)]);
  expect(read.headers()['x-athlete-renew-session']).toBeUndefined();
});

for (const theme of ['light', 'dark']) {
  test(`public demo connects an agent, rejects and applies its proposals, and disconnects in ${theme}`, async ({
    page,
    baseURL,
  }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    await navigate(page, 'Agent workspace');
    await page.getByRole('button', { name: 'Connect an agent', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Access lasts up to 1 hour');
    await expect(dialog).toContainText('Use made-up data only.');
    await checkSetupDialog(page, baseURL!);
    const label = 'Demo coach ' + randomUUID().slice(0, 8);
    const agent = await standaloneAgent(baseURL!);
    const command = agent.invoke('connect', '--no-open', '--label', label);
    try {
      await expect.poll(command.output).toContain('Approval code:');
      const code = command.output().match(/Approval code: ([A-F0-9-]+)/)![1];
      const preview = page.waitForRequest('**/agent-bridge/preview-role');
      await page.goto(command.output().match(/Open: (http[^\s]+)/)![1]);
      await expect(page.getByLabel('Approval code', { exact: true })).toHaveValue(code);
      await expect(page).toHaveURL(/\/agent\?connect=[a-f0-9-]{36}$/);
      await expect(page.getByLabel('Access duration')).toHaveCount(0);
      const approval = page.getByRole('region', { name: 'Access summary' });
      const { reviewedAt } = (await preview).postDataJSON();
      await expect(approval.locator('time')).toHaveAttribute(
        'datetime',
        new Date(Date.parse(reviewedAt) + 3600000).toISOString(),
      );
      await expect(approval).toContainText('Full coaching');
      await expect(approval).not.toContainText('Past race matching');
      await expect(approval).not.toContainText('Can search and download');
      await expect(page.getByLabel('Read the full file library')).toHaveCount(0);
      await expect(page.getByText('Match past races', { exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Access approved for ' + label }),
      ).toBeVisible();
      expect(await command.done).toBe(0);
      await agent.checkSourceInfo(page);
      expect(command.output()).not.toContain('Use race-matches');
      expect(command.output()).not.toContain('Use file-library');
      const denied = agent.invoke('file-library');
      expect(await denied.done).toBe(1);
      expect(denied.output()).toContain('outside the approved role');
      await agent.propose('Demo ride');
      await agent.propose('Alternative ride');
      await page.goto('/agent');
      await expect(page.getByRole('tab', { name: 'Proposals · 3' })).toBeVisible();

      const sample = page.locator('.agent-proposal-row').filter({ hasText: 'Sample' });
      await expect(sample.getByRole('checkbox')).toHaveCount(0);
      await sample.getByRole('button', { name: /Review/ }).click();
      await expect(dialog.getByRole('heading', { name: '3 changes', exact: true })).toBeVisible();
      // Earlier demo edits can put the same workout in Changed context.
      const edits = dialog.getByRole('region', { name: 'Proposed edits', exact: true });
      await expect(edits.getByText('Easy run', { exact: true })).toBeVisible();
      await expect(edits.getByText('Long endurance ride', { exact: true })).toBeVisible();
      await edits.getByRole('button', { name: 'Find changes' }).click();
      await edits.getByRole('searchbox', { name: 'Search changes' }).fill('Rest day');
      await expect(edits.getByText('Rest day', { exact: true })).toBeVisible();
      await expect(edits.getByText('Easy run', { exact: true })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Apply all 3 changes' })).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Reject proposal' })).toBeDisabled();
      await dialog.getByRole('button', { name: 'Review later' }).click();
      await page.getByRole('checkbox', { name: /Select .*Alternative ride/ }).check();
      await page.getByRole('button', { name: 'Reject selected' }).click();
      await page.getByRole('button', { name: 'Confirm rejection' }).click();
      await expect(page.getByRole('tab', { name: 'Proposals · 2' })).toBeVisible();
      // Inserting the ride can reorder another workout already on the same day.
      const ride = page.locator('.agent-proposal-row').filter({ hasText: 'Demo ride' });
      const count = await ride.locator('.agent-row-info span').first().innerText();
      await ride.getByRole('button', { name: /Review .*Demo ride/ }).click();
      const apply = dialog.getByRole('button', {
        name: count === '1 change' ? 'Apply 1 change' : 'Apply all ' + count,
        exact: true,
      });
      await expect(apply).toBeEnabled();
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await apply.click();
      await expect(page.getByText('Proposal applied', { exact: true })).toBeVisible();
      await page.getByRole('tab', { name: 'Connected agents' }).click();
      await expect(page.getByRole('button', { name: /^Renew for/ })).toHaveCount(0);
      await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await page.getByRole('button', { name: 'Disconnect agent', exact: true }).click();
      await expect(page.getByText(/Inactive connections/)).toBeVisible();
      const revoked = agent.invoke('context');
      expect(await revoked.done).toBe(1);
      expect(revoked.output()).toContain('expired or was disconnected');
      await agent.success('disconnect');
    } finally {
      if (command.child.exitCode === null) command.child.kill('SIGTERM');
      await agent.dispose();
    }
  });

  test(`public demo shows a partial workout and its Garmin recording on one card in ${theme}`, async ({
    page,
  }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    const date = await today(page);
    const monday = startOfWeek(date, 1);
    const week = page.locator(`[data-week-start="${monday}"]`);
    await expect(week.locator('.is-today')).toBeVisible();
    if (date > monday) {
      const ride = week.getByRole('button', { name: 'Open Easy miles', exact: true });
      await expect(ride).toContainText('Completed');
      await expect(ride).toContainText('Garmin linked');
    }
    const tuesday = addDays(monday, 1);
    const partialDate = date > tuesday ? tuesday : addDays(monday, -12);
    if (partialDate < monday) await goToCalendarDate(page, partialDate);
    const day = page.locator(`[data-date="${partialDate}"]`);
    const session = day.getByRole('button', { name: 'Open Threshold intervals', exact: true });
    await expect(session).toContainText('Partial');
    await expect(session).toContainText('Recorded 48m');
    await expect(session).toContainText('Garmin linked');
    await expect(day.getByRole('button', { name: /^Open activity / })).toHaveCount(0);
    await session.click();
    const source = page.getByRole('button', { name: /Garmin Linked automatically · Read-only/ });
    await source.click();
    await expect(page.getByRole('dialog', { name: 'Threshold trainer session' })).toBeVisible();
  });

  test(
    `create, edit, log completion and reload a manual workout in ${theme}`,
    { tag: '@smoke' },
    async ({ page }, info) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      const title = `E2E ${info.project.name} ride ${Date.now()}`;
      await login(page);
      const recordedDate = `${info.project.name === 'mobile' ? '2013' : '2014'}-${theme === 'light' ? '03' : '09'}-12`;
      await goToCalendarDate(page, recordedDate);
      const previousCount = Number.parseInt(
        await (await recordedSessionCount(page)).innerText(),
        10,
      );
      const scheduledDate = addDays(recordedDate, 28);
      await goToCalendarDate(page, scheduledDate);
      await page.getByRole('button', { name: 'Add workout', exact: true }).click();
      const create = page.getByRole('dialog');
      await create.getByLabel('Workout title').fill(title);
      await create
        .getByRole('combobox', { name: 'Sport group', exact: true })
        .selectOption('running');
      await create.getByLabel('Duration · minutes', { exact: true }).fill('45');
      await create.getByLabel('Distance · km', { exact: true }).fill('8');
      await create.getByLabel('Scheduled date').fill(scheduledDate);
      await create.getByRole('button', { name: 'Add workout', exact: true }).click();
      await expect(create).not.toBeVisible();
      const trigger = page.getByRole('button', { name: title });
      await expect(trigger).toBeVisible();
      await trigger.scrollIntoViewIfNeeded();
      const position = await page.evaluate(() => scrollY);
      await trigger.click();
      const inspector = page.getByRole('complementary', { name: 'Workout details' });
      await inspector.getByRole('button', { name: 'More actions' }).click();
      const more = page.getByRole('dialog', { name: 'More actions' });
      await more.getByRole('button', { name: 'Edit workout', exact: true }).click();
      const edit = page.getByRole('dialog', { name: 'Edit workout', exact: true });
      await edit.getByLabel('Workout description').fill('Keep the effort conversational.');
      await edit.getByRole('button', { name: 'Save workout', exact: true }).click();
      await expect(edit).not.toBeVisible();
      await expect(more).toBeHidden();
      await expect(inspector.getByText('Keep the effort conversational.')).toBeVisible();
      await inspector.getByRole('button', { name: 'Log workout', exact: true }).click();
      const completion = page.getByRole('dialog', { name: 'Log completion', exact: true });
      await completion.getByLabel('Performed date').fill(recordedDate);
      await completion.getByLabel('Actual duration · minutes').fill('42');
      await completion.getByLabel('Actual distance · km').fill('7.5');
      await completion.getByLabel('Perceived effort · RPE 1–10').fill('4');
      await completion.getByRole('button', { name: 'Save completion' }).click();
      await expect(completion).not.toBeVisible();
      await expect(inspector.getByText('Completed', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Close workout details' }).click();
      if (info.project.name === 'mobile') {
        await expect(trigger).toBeFocused();
        await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
      }
      const workoutId = await trigger.getAttribute('data-scheduled-workout');
      await page.goto(`/calendar?date=${scheduledDate}&workout=${workoutId}`);
      await expect(inspector.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await page.reload();
      await expect(inspector.getByText('Completed', { exact: true })).toBeVisible();
      await expect(inspector.locator('.record-numbers')).toContainText('42 min');
      await expect(inspector.locator('.record-numbers')).toContainText('7.5 km');
      await expect(inspector.getByText('4 / 10', { exact: true })).toBeVisible();
      if (info.project.name === 'mobile') {
        const rect = await inspector.boundingBox();
        expect(rect!.y).toBeGreaterThanOrEqual(8);
        expect(rect!.y + rect!.height).toBeCloseTo(page.viewportSize()!.height, 0);
        expect(rect!.height).toBeGreaterThan(600);
      }
      await page.keyboard.press('Escape');
      // The single card stays on the planned day and names the day it was performed.
      const card = page.getByRole('button', { name: `Open ${title}`, exact: true });
      await expect(card).toContainText('42m');
      await expect(card).toContainText('Performed');
      await goToCalendarDate(page, recordedDate);
      await expect(card).toHaveCount(0);
      await expect(await recordedSessionCount(page)).toHaveText(`${previousCount + 1} total`);
      if (process.env.E2E_PUBLIC_DEMO === 'true') {
        await page.goto('/garmin');
        await expect(
          page.getByText(
            'Garmin imports, background worker syncs and credential changes are disabled in the shared public demo.',
            { exact: false },
          ),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Connect Garmin', exact: true }),
        ).toBeDisabled();
        const configureResponse = await page.request.post('/api/plugins/garmin/configure', {
          headers: { Origin: new URL(page.url()).origin },
          data: { apiKey: 'synthetic-demo-browser-fixture' },
        });
        expect(configureResponse.status()).toBe(403);
        expect(await configureResponse.json()).toMatchObject({
          error: {
            code: 'public_demo_restricted',
            message: 'This action is unavailable in the public demo.',
          },
        });
      }
    },
  );
}

test('a plan opens with sessions beyond the displayed calendar dates', async ({ page }, info) => {
  const planTitle = `E2E ${info.project.name} block ${Date.now()}`;
  await login(page);
  await navigate(page, 'Training plans');
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Create plan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Plan title').fill(planTitle);
  await dialog.getByLabel('Start date').fill(await today(page));
  await dialog.getByLabel('Description').fill('Synthetic browser test plan.');
  await dialog.getByRole('button', { name: 'Create plan', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: `Your plans, ${planTitle}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add first workout' })).toBeVisible();
  await openPlanDetails(page, planTitle);
  const plan = page.getByRole('dialog', { name: planTitle, exact: true });
  await plan.getByRole('button', { name: 'Add workout', exact: true }).click();
  const workoutEditor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await workoutEditor.getByLabel('Workout title').fill(`${planTitle} session`);
  await workoutEditor.getByLabel('Duration · minutes', { exact: true }).fill('60');
  await workoutEditor.getByLabel('Day in plan').fill('42');
  await workoutEditor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(workoutEditor).not.toBeVisible();
  await expect(
    plan.getByRole('button', { name: `Open ${planTitle} session`, exact: true }),
  ).toBeVisible();
  await page.reload();
  await openPlanDetails(page, planTitle);
  await expect(
    plan.getByRole('button', { name: `Open ${planTitle} session`, exact: true }),
  ).toBeVisible();
  await expect(plan.getByRole('heading', { name: /Day 42/ })).toBeVisible();
});

test(
  'keyboard dialog controls, theme persistence and failed-save recovery',
  { tag: '@smoke' },
  async ({ page }, info) => {
    await login(page);
    await switchTheme(page, info.project.name, 'light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const add = page.getByRole('button', { name: 'Add workout', exact: true });
    await add.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Workout title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await add.click();
    const title = `E2E retry ${info.project.name} ${Date.now()}`;
    await dialog.getByLabel('Workout title').fill(title);
    let failed = false;
    await page.route('**/api/plugins/training/mutate', async (route) => {
      if (!failed) {
        failed = true;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Synthetic outage. Please retry.' } }),
        });
      } else await route.continue();
    });
    await dialog.getByRole('button', { name: 'Add workout', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Synthetic outage');
    await expect(dialog.getByLabel('Workout title')).toHaveValue(title);
    await dialog.getByRole('button', { name: 'Add workout', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: title })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  },
);

test('agent grants cannot apply changes and owner mutations reject foreign origins', async ({
  page,
  request,
}) => {
  await login(page);
  const origin = new URL(page.url()).origin;
  const date = await today(page);
  for (const operation of ['constructor', 'toString', '__proto__', 'unknown-operation']) {
    const response = await page.request.post(`/api/plugins/training/${operation}`, {
      headers: { Origin: origin },
      data: {},
    });
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
  }
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic browser permission check',
    workoutDates: { from: date, to: date },
    expiresInHours: 1,
  });
  expect(typeof token).toBe('string');
  const context = await request.get('/api/agent/context', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(context.status()).toBe(200);
  const apply = await request.post('/api/agent/apply', {
    headers: { Authorization: `Bearer ${token}` },
    data: {},
  });
  expect(apply.status()).toBe(403);
  const ownerMutation = await request.post('/api/plugins/training/mutate', {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
    data: {},
  });
  expect(ownerMutation.status()).toBe(401);
  const foreignOrigin = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: 'https://untrusted.invalid' },
    data: {},
  });
  expect(foreignOrigin.status()).toBe(403);
  const revoke = await page.request.post('/api/plugins/agent-bridge/revoke', {
    headers: { Origin: origin },
    data: { id: grant.id },
  });
  expect(revoke.status()).toBe(200);
  const revokedContext = await request.get('/api/agent/context', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(revokedContext.status()).toBe(401);
});

test('public demo saved workout notes keep external links as plain text', async ({ page }) => {
  test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
  await login(page);
  const id = crypto.randomUUID();
  const title = 'Saved demo workout ' + id;
  const save = (commands: unknown[]) =>
    page.request.post('/api/plugins/training/mutate', {
      headers: { Origin: process.env.PLAYWRIGHT_BASE_URL! },
      data: { idempotencyKey: crypto.randomUUID(), commands },
    });
  const response = await save([
    {
      action: 'workout.create',
      values: {
        id,
        title,
        sport: 'running',
        schedule: { kind: 'independent', date: await today(page) },
        notes: '[Workout reference](https://example.org/reference)',
      },
    },
  ]);
  expect(response.ok(), await response.text()).toBe(true);
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: title })).toBeVisible();
    await expect(page.locator('.calendar-workspace footer').getByText(/^Saved /)).toBeAttached();
    await page.goto('/offline-calendar.html');
    await page.getByRole('button', { name: title }).click();
    await expect(
      page.getByText('Workout reference (https://example.org/reference)', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Workout reference' })).toHaveCount(0);
  } finally {
    expect((await save([{ action: 'workout.delete', id, expectedRevision: 1 }])).ok()).toBe(true);
  }
});

test('public demo workspace reads do not renew the session cookie', async ({ page }) => {
  test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
  await login(page);
  const workspace = await page.request.get('/api/workspace?from=2026-10-19&to=2026-10-25', {
    headers: { 'X-Athlete-Renew-Session': '1' },
  });
  expect(workspace.status()).toBe(200);
  expect('set-cookie' in workspace.headers()).toBe(false);
});

test('public demo does not offer to sign out other devices', async ({ page }) => {
  test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
  await login(page);
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Change password' })).toHaveCount(0);
  await page.getByRole('link', { name: /^Athlete profile/ }).click();
  await expect(page.getByRole('button', { name: 'Save profile', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out other devices' })).toHaveCount(0);
});

test('public demo smoke check reads this week and catches failed sign-in with healthy schema', async ({
  page,
  baseURL,
}) => {
  test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ status: 503, json: { error: { message: 'Sign-in unavailable' } } }),
  );
  await expect(checkPublicDemo(page, baseURL!)).rejects.toThrow('Enter Demo returned HTTP 503');
  await page.unroute('**/api/auth/login');
  await checkPublicDemo(page, baseURL!);
});

test('public demo explains why a GPS course cannot be uploaded', async ({ page }) => {
  test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
  await login(page);
  await page.goto('/races');
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await page.getByRole('button', { name: 'Replace GPX', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX course file', { exact: true }).setInputFiles({
    name: 'synthetic.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx()),
  });
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(
    dialog.getByText('GPS file uploads are disabled because everyone shares this public demo.'),
  ).toBeVisible();
});

for (const theme of ['light', 'dark']) {
  test(`public demo enables ZWO export and Smart trainer control and locks plugin changes in ${theme}`, async ({
    page,
  }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO !== 'true');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    await page.goto('/plugins');
    await expect(page.getByRole('heading', { name: 'Plugins', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(
      page.getByText(
        'Plugin settings are locked in the public demo so everyone sees the same workspace.',
      ),
    ).toBeVisible();
    const zwoSwitch = page.getByRole('switch', { name: 'Disable Cycling ZWO export', exact: true });
    const trainerSwitch = page.getByRole('switch', {
      name: 'Disable Smart trainer control',
      exact: true,
    });
    const printableSwitch = page.getByRole('switch', {
      name: 'Enable Printable training week',
      exact: true,
    });
    await expect(zwoSwitch).toBeChecked();
    await expect(zwoSwitch).toBeDisabled();
    await expect(trainerSwitch).toBeChecked();
    await expect(trainerSwitch).toBeDisabled();
    await expect(printableSwitch).not.toBeChecked();
    await expect(printableSwitch).toBeDisabled();
    await expect(
      page
        .getByRole('button', { name: 'Disable Health history on next deployment', exact: true })
        .first(),
    ).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    const origin = new URL(page.url()).origin;
    const response = await page.request.post('/api/plugins/host/plugins', {
      headers: { Origin: origin },
      data: { id: 'cycling-zwo-export', enabled: false },
    });
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'public_demo_restricted' } });
  });
}

test('workout file privacy and public demo restrictions', async ({ page, request, baseURL }) => {
  const demo = process.env.E2E_PUBLIC_DEMO === 'true';
  const url = '/api/plugins/training/downloads/file?id=' + randomUUID();
  expect((await request.get(url)).status()).toBe(401);
  await login(page);
  const headers = { Origin: baseURL! };
  const api = page.context().request;
  const data = { archived: false, format: 'all', offset: 0, search: '' };
  expect((await api.post('/api/plugins/training/file-library', { headers, data })).status()).toBe(
    demo ? 403 : 200,
  );
  expect((await api.get(url)).status()).toBe(demo ? 403 : 404);
  expect((await api.post('/api/plugins/training/uploads/file', { headers })).status()).toBe(
    demo ? 403 : 400,
  );
  await page.goto('/plans');
  await expect(page.getByRole('heading', { name: 'Training plans', exact: true })).toBeVisible();
  await openPlanActions(page);
  const button = page.getByRole('button', { name: 'File library', exact: true });
  if (demo) {
    await expect(button).toHaveCount(0);
    return;
  }
  await button.click();
  const modal = page.getByRole('dialog', { name: 'File library' });
  const file = workoutGif('mobility-' + randomUUID());
  const { name } = file;
  await modal.locator('input[type=file]').setInputFiles(file);
  await modal.getByLabel('Search files').fill(name);
  const item = modal.locator('.file-item').filter({ hasText: name });
  await item.getByText('Where used').click();
  await expect(item.getByText('No workout links')).toBeVisible();
  await item.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(item).toHaveCount(0);
  await modal.getByText('Show archive').click();
  await item.getByRole('button', { name: 'Restore' }).click();
  await expect(item).toHaveCount(0);
  await modal.getByText('Show active').click();
  await item.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(item).toHaveCount(0);
  await modal.getByText('Show archive').click();
  await item.getByRole('button', { name: 'Delete permanently' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(item).toHaveCount(0);
});

function workoutGif(name: string) {
  return {
    name: name + '.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
  };
}

async function findTestFiles(
  api: APIRequestContext,
  headers: { Origin: string },
  search: string,
): Promise<LibraryFile[]> {
  const response = await api.post('/api/plugins/training/file-library', {
    headers,
    data: { archived: false, format: 'gif', offset: 0, search },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).items;
}

async function deleteTestFiles(
  api: APIRequestContext,
  headers: { Origin: string },
  items: LibraryFile[],
) {
  for (const file of items) {
    const response = await api.post('/api/plugins/training/manage-file', {
      headers,
      data: {
        id: file.id,
        revision: file.revision,
        action: 'delete',
        confirm: true,
        idempotencyKey: randomUUID(),
      },
    });
    expect(response.ok()).toBe(true);
  }
}

async function expectLogLocked(page: Page) {
  const log = page.getByRole('dialog', { name: 'Log completion' });
  await expect(log.locator('form')).toHaveAttribute('inert', '');
  await expect(log.locator('button').filter({ hasText: /^Cancel$/ })).toBeDisabled();
  const remove = log.locator('button').filter({ hasText: 'Remove file' }).first();
  await remove.focus();
  await expect(remove).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(log).toBeVisible();
}

test('workout file drafts retry a failed upload and reuse the original from the library', async ({
  page,
  baseURL,
}) => {
  test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
  await login(page);
  const api = page.context().request;
  const headers = { Origin: baseURL! };
  const title = 'File retry ' + randomUUID().slice(0, 8);
  const unique = randomUUID().slice(0, 8);
  const first = workoutGif('squat-' + unique),
    last = workoutGif('stretch-' + unique);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route('**/api/plugins/training/uploads/file', async (route) => {
    attempts++;
    if (attempts === 2)
      await route.fulfill({ status: 503, json: { error: { message: 'Interrupted upload' } } });
    else {
      if (attempts === 4) await blocked;
      await route.continue();
    }
  });
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  const form = page.getByRole('dialog').filter({ hasText: 'Build a session' });
  await form.getByLabel('Workout title').fill(title);
  await form.getByRole('combobox', { name: 'Sport group', exact: true }).selectOption('running');
  await form.getByLabel('Scheduled date').fill('2011-07-07');
  const group = form.getByRole('group', { name: 'Workout files', exact: true });
  await group.locator('input[type=file]').setInputFiles([first, last]);
  expect(attempts).toBe(0);
  const submit = form.getByRole('button', { name: 'Add workout', exact: true });
  await submit.click();
  await expect(form.getByText(/Workout not saved/)).toBeVisible();
  await submit.click();
  await expect(form).not.toBeVisible();
  expect(attempts).toBe(3);
  await goToCalendarDate(page, '2011-07-07');
  await page
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click();
  await page.getByRole('button', { name: 'Log workout', exact: true }).click();
  const log = page.getByRole('dialog', { name: 'Log completion' });
  const logFiles = log.getByRole('group', { name: 'Workout log files' });
  await logFiles.getByRole('button', { name: 'Library' }).click();
  const picker = page.getByRole('dialog', { name: 'File library' });
  await picker.getByLabel('Search files').fill(first.name);
  await picker
    .locator('.file-item')
    .filter({ hasText: first.name })
    .getByRole('button', { name: 'Attach' })
    .click();
  await expect(log.getByText(first.name, { exact: true })).toBeVisible();
  const after = workoutGif('after-' + unique);
  await logFiles.locator('input[type=file]').setInputFiles(after);
  await log.getByRole('button', { name: 'Save completion' }).click();
  try {
    await expect.poll(() => attempts).toBe(4);
    await expectLogLocked(page);
  } finally {
    release();
  }
  await expect(log).not.toBeVisible();
  expect(attempts).toBe(4);
  const items = await findTestFiles(api, headers, unique);
  expect(items).toHaveLength(3);
  const id = items.find((f) => f.name === first.name)!.id;
  const uses = await (
    await api.post('/api/plugins/training/file-uses', { headers, data: { id } })
  ).json();
  expect(uses).toHaveLength(2);
  const workoutId = uses[0].workoutId;
  const uploadedId = items.find((f) => f.name === after.name)!.id;
  const afterUses = await api.post('/api/plugins/training/file-uses', {
    headers,
    data: { id: uploadedId },
  });
  expect(await afterUses.json()).toMatchObject([{ workoutId, usage: 'log' }]);
  const cleanup = await api.post('/api/plugins/training/mutate', {
    headers,
    data: {
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'workout.clearCompletion', id: workoutId, expectedRevision: 2 },
        { action: 'workout.delete', id: workoutId, expectedRevision: 2 },
      ],
    },
  });
  expect(cleanup.ok()).toBe(true);
  await deleteTestFiles(api, headers, items);
});

for (const theme of ['light', 'dark']) {
  test(
    'file library retries an interrupted batch without duplicates in ' + theme,
    async ({ page, baseURL }) => {
      test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await login(page);
      await page.goto('/plans');
      await openPlanActions(page);
      await page.getByRole('button', { name: 'File library', exact: true }).click();
      const modal = page.getByRole('dialog', { name: 'File library' });
      const search = randomUUID().slice(0, 8);
      const files = ['squat', 'stretch', 'press'].map((name) => workoutGif(name + '-' + search));
      let attempts = 0;
      await page.route('**/api/plugins/training/uploads/file', async (route) => {
        attempts++;
        if (attempts !== 2) return route.continue();
        // Commit the second upload and lose its response before the browser receives it.
        const saved = await route.fetch();
        expect(saved.ok()).toBe(true);
        await route.fulfill({ status: 503, json: { error: { message: 'Interrupted response' } } });
      });
      await modal.locator('input[type=file]').setInputFiles(files);
      await expect(modal.getByRole('alert')).toContainText(
        'Confirmed 1 of 3 uploads. ' + files[1].name,
      );
      await modal.getByText('Uploaded files', { exact: true }).click();
      await expect(modal.locator('details')).toContainText(files[0].name);
      await modal.getByRole('button', { name: 'Retry import' }).click();
      await expect(modal.getByRole('button', { name: 'Add files' })).toBeEnabled();
      expect(attempts).toBe(4);
      await modal.getByLabel('Search files').fill(search);
      await expect(modal.locator('.file-item').filter({ hasText: search })).toHaveCount(3);
      const api = page.context().request;
      const headers = { Origin: baseURL! };
      const items = await findTestFiles(api, headers, search);
      expect(items.map((item) => item.name).sort()).toEqual(files.map((file) => file.name).sort());
      await deleteTestFiles(api, headers, items);
    },
  );
}
