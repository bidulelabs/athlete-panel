import { pairBrowser } from './pair-agent';
import { openPlanDetails } from './plan-picker';
import { randomUUID } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { expect, test, type Page } from '@playwright/test';
import { workspaceStateSchema, type CommandInput } from '@athlete-panel/contracts';
import { tempoTrioSteps } from '../fixtures/cycling-zwo';
import { isApiWrite } from '../support/plugin-write';

const omitted = process.env.ZWO_EXPORT_OMITTED === 'true';
const activationUrl = '/api/plugins/host/plugins';
const pluginId = 'cycling-zwo-export';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
}

async function setZwoActivation(page: Page, active: boolean) {
  const response = await page.request.post(activationUrl, {
    headers: { Origin: new URL(page.url()).origin },
    data: { id: pluginId, enabled: active },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function mutate(page: Page, commands: CommandInput[]) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: new URL(page.url()).origin },
    data: { commands, idempotencyKey: randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function saved(page: Page, date: string) {
  const response = await page.request.get(`/api/workspace?from=${date}&to=${date}&workouts=all`);
  expect(response.ok()).toBe(true);
  return workspaceStateSchema.parse((await response.json()).state);
}

async function setupRide(page: Page, openInspector = true) {
  const date = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
  );
  const id = randomUUID();
  const planId = randomUUID();
  const title = `ZWO ride ${id.slice(0, 8)}`;
  const planTitle = `Undated ${title}`;
  const values = {
    title,
    sport: 'cycling',
    sportSubgroup: 'virtual_ride',
    notes: 'Synthetic export notes.',
    steps: tempoTrioSteps,
  };
  await mutate(page, [
    { action: 'plan.create', values: { id: planId, title: planTitle, startDate: null } },
    {
      action: 'workout.create',
      values: { ...values, id, schedule: { kind: 'independent', date } },
    },
    { action: 'workout.create', values: { ...values, schedule: { kind: 'plan', planId, day: 1 } } },
  ]);
  if (openInspector) {
    await page.reload();
    await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  return { date, id, title, planTitle };
}

async function download(page: Page, filename: string) {
  const button = page.getByRole('button', { name: 'Download ZWO' });
  await button.focus();
  await expect(button).toBeFocused();
  const [file] = await Promise.all([page.waitForEvent('download'), button.press('Enter')]);
  expect(file.suggestedFilename()).toBe(filename);
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream!) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function parseWorkoutSegments(xml: string) {
  const parser = new XMLParser({ ignoreAttributes: false, preserveOrder: true });
  const parsed = parser.parse(xml) as Array<Record<string, unknown>>;
  const root = parsed.find((node) => 'workout_file' in node)?.workout_file as
    Array<Record<string, unknown>> | undefined;
  const workout = root?.find((node) => 'workout' in node)?.workout as
    Array<Record<string, unknown>> | undefined;
  expect(workout).toBeDefined();
  return workout!.map((entry) => {
    const tag = Object.keys(entry).find((key) => key !== ':@')!;
    const attrs = (entry[':@'] as Record<string, string> | undefined) ?? {};
    return {
      tag,
      duration: Number(attrs['@_Duration']),
      power: attrs['@_Power'] === undefined ? undefined : Number(attrs['@_Power']),
    };
  });
}

test('disabled or omitted plugin hides the export and editor validator on a compatible cycling workout', async ({
  page,
  baseURL,
}) => {
  await login(page);
  await setupRide(page);
  await expect(page.getByRole('button', { name: 'Download ZWO' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Zwift workout' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit workout' });
  const row = editor.locator('.interval-editor-row').first();
  await row.getByLabel('Effort target').selectOption('powerPercentFtp');
  await row.getByLabel('Power · % FTP', { exact: true }).fill('105');
  await expect(editor.getByText('Ready for Zwift')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Save workout' }).click();
  await expect(page.getByText('105% FTP', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview ride' })).toHaveCount(0);
  if (omitted) {
    await page.goto('/plugins');
    await expect(page.getByText('Cycling ZWO export', { exact: true })).toHaveCount(0);
    const response = await page.request.post(activationUrl, {
      headers: { Origin: new URL(baseURL!).origin },
      data: { id: pluginId, enabled: true },
    });
    expect(response.status()).toBe(404);
  }
});

test.describe('installed live ZWO export', () => {
  test.skip(omitted, 'This build omits Cycling ZWO export.');

  test.afterEach(async ({ page, baseURL }) => {
    const response = await page.request.post(activationUrl, {
      headers: { Origin: new URL(baseURL!).origin },
      data: { id: pluginId, enabled: false },
    });
    expect(response.ok()).toBe(true);
  });

  for (const theme of ['light', 'dark']) {
    test(`activates live from Plugins, jumps to a ride, previews and verifies downloaded ZWO XML in ${theme}`, async ({
      page,
    }, info) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await login(page);
      const { date, title, planTitle } = await setupRide(page, false);
      const before = await saved(page, date);
      const ftp = before.profile!.ftpWatts!;

      await page.goto('/plugins');
      const zwoRow = page.locator('.plugin-row').filter({ hasText: 'Cycling ZWO export' });
      await expect(zwoRow).toContainText('Off now');
      await expect(zwoRow.getByText('Preview ride')).toHaveCount(0);
      await zwoRow.getByRole('switch', { name: 'Enable Cycling ZWO export' }).click();
      await expect(
        zwoRow.getByRole('switch', { name: 'Disable Cycling ZWO export' }),
      ).toBeChecked();
      await expect(zwoRow).toContainText('Preview ride');
      await expect(zwoRow).toContainText('Download ZWO');
      await expect(zwoRow).toContainText('Calendar or Training plans');
      const jumpLink = zwoRow.locator('a', { hasText: /^Open “/ });
      await expect(jumpLink).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await jumpLink.click();
      await expect(page).toHaveURL(/\/calendar\?date=.*&workout=/);
      await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();

      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();

      const writes: string[] = [];
      page.on('request', (req) => {
        if (isApiWrite(req)) writes.push(req.url());
      });
      await expect(page.getByText(`Your saved FTP is ${ftp} W.`, { exact: false })).toBeVisible();
      await expect(page.getByText('For watt ranges,', { exact: false })).toBeVisible();
      const filename = `${title.toLowerCase().replaceAll(' ', '-')}.zwo`;
      const actions = page.getByRole('button', { name: 'Duplicate', exact: true }).locator('..');
      await expect(actions.getByRole('button', { name: 'Download ZWO' })).toBeVisible();
      async function checkPreview() {
        await page.getByRole('button', { name: 'Preview ride' }).press('Enter');
        const preview = page.getByRole('dialog', { name: 'Ride preview' });
        await expect(preview.getByText('25:00 total')).toBeVisible();
        const list = preview.getByRole('list', { name: 'Ride segments' });
        await list.focus();
        await expect(list.getByRole('listitem')).toHaveCount(8);
        await expect(list.getByRole('listitem').first()).toContainText(
          /Ride at \d+(\.\d)?–\d+(\.\d)?% FTP \(130–160 W\)/,
        );
        await expect(list.getByRole('listitem').nth(6)).toContainText('21:00–23:00');
        await expect(list.getByRole('listitem').nth(6)).toContainText('Recovery · Easy spin.');
        await page.screenshot({
          path: `.runtime/zwo-review/preview-${info.project.name}-${theme}.png`,
          animations: 'disabled',
          scale: 'css',
        });
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Preview ride' })).toBeFocused();
      }
      await checkPreview();
      const first = await download(page, filename);
      expect(first).toContain(`<name>${title}</name>`);
      expect(first).toContain('Easy spin.');
      const segments = parseWorkoutSegments(first);
      expect(segments).toHaveLength(8);
      expect(segments.map((s) => [s.tag, s.duration])).toEqual([
        ['FreeRide', 300],
        ['SteadyState', 240],
        ['SteadyState', 120],
        ['SteadyState', 240],
        ['SteadyState', 120],
        ['SteadyState', 240],
        ['SteadyState', 120],
        ['SteadyState', 120],
      ]);
      expect(segments[0]!.power).toBeUndefined();
      expect(segments[1]!.power).toBeCloseTo(200 / ftp, 4);
      expect(segments[2]!.power).toBeCloseTo(120 / ftp, 4);
      expect(segments[3]!.power).toBeCloseTo(200 / ftp, 4);
      expect(segments[4]!.power).toBeCloseTo(120 / ftp, 4);
      expect(segments[5]!.power).toBeCloseTo(200 / ftp, 4);
      expect(segments[6]!.power).toBeCloseTo(120 / ftp, 4);
      expect(segments[7]!.power).toBeCloseTo(110 / ftp, 4);
      expect(await download(page, filename)).toBe(first);
      await expect(page.getByRole('button', { name: 'Log workout' })).toBeEnabled();
      await expect(page.getByRole('button', { name: 'Complete as planned' })).toBeEnabled();
      await page.screenshot({
        animations: 'disabled',
        scale: 'css',
        path: `.runtime/zwo-review/calendar-${info.project.name}-${theme}.png`,
      });
      await page.goto('/plans');
      await openPlanDetails(page, planTitle);
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await checkPreview();
      expect(await download(page, filename)).toBe(first);
      await expect(page.getByText('Undated plan', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log workout' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Complete as planned' })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        animations: 'disabled',
        scale: 'css',
        path: `.runtime/zwo-review/plan-${info.project.name}-${theme}.png`,
      });
      expect(writes).toEqual([]);
      const after = await saved(page, date);
      expect(after.workouts).toEqual(before.workouts);
      expect(after.activities).toEqual(before.activities);
      expect(after.profile).toEqual(before.profile);

      await page.goto('/plugins');
      await zwoRow.getByRole('switch', { name: 'Disable Cycling ZWO export' }).click();
      await expect(zwoRow).toContainText('Off now');
      await expect(zwoRow.getByText('Preview ride')).toHaveCount(0);
      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByRole('button', { name: 'Download ZWO' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Preview ride' })).toHaveCount(0);
    });

    test(`explains an unsupported repeat child and links a missing FTP in ${theme}`, async ({
      page,
    }) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      const downloads: string[] = [];
      page.on('download', (file) => downloads.push(file.suggestedFilename()));
      await login(page);
      await setZwoActivation(page, true);
      const { date, title } = await setupRide(page);
      const state = await saved(page, date);
      const workout = state.workouts.find(
        (w) => w.title === title && w.schedule.kind === 'independent',
      )!;
      await mutate(page, [
        {
          action: 'workout.update',
          id: workout.id,
          expectedRevision: workout.revision,
          values: {
            steps: [
              {
                kind: 'repeat',
                times: 2,
                steps: [
                  {
                    kind: 'work',
                    durationSeconds: null,
                    distanceMeters: 800,
                    notes: '',
                    target: null,
                  },
                  {
                    kind: 'recovery',
                    durationSeconds: 120,
                    target: { kind: 'powerWatts', min: 120, max: 120 },
                  },
                ],
              },
            ],
          },
        },
      ]);
      await page.reload();
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByText(/Step 1, child 1 needs a power target/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Download ZWO' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Edit workout' });
      const row = editor.locator('.interval-editor-row').first();
      await row.getByRole('button', { name: 'Change to time' }).click();
      const duration = row.getByLabel('Duration · minutes');
      await expect(duration).toBeFocused();
      await expect(duration).toHaveValue('');
      await duration.fill('8');
      await row.getByLabel('Effort target').selectOption('powerRampPercentFtp');
      await row.getByLabel('Start · % FTP').fill('50');
      await row.getByLabel('End · % FTP').fill('75');
      await expect(editor.getByText('Ready for Zwift')).toBeVisible();
      await editor.getByRole('button', { name: 'Save workout' }).click();
      await page.getByRole('button', { name: 'Preview ride' }).click();
      await expect(
        page
          .getByRole('dialog', { name: 'Ride preview' })
          .getByText(/50% → 75% FTP/)
          .first(),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      const profile = state.profile!;
      await mutate(page, [
        { action: 'profile.set', expectedRevision: profile.revision, values: { ftpWatts: null } },
      ]);
      try {
        await page.reload();
        await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
        await expect(page.getByRole('button', { name: 'Download ZWO' })).toHaveCount(0);
        await page.getByRole('link', { name: 'Settings → Profile & zones' }).click();
        await expect(page.getByLabel('Cycling FTP · watts')).toBeVisible();
        expect(downloads).toEqual([]);
      } finally {
        const revised = (await saved(page, date)).profile!;
        await mutate(page, [
          {
            action: 'profile.set',
            expectedRevision: revised.revision,
            values: { ftpWatts: profile.ftpWatts },
          },
        ]);
      }
    });
  }

  test('explains where to create a cycling workout when no saved workouts exist', async ({
    page,
  }) => {
    await login(page);
    await setZwoActivation(page, true);
    await page.route('**/api/workspace?**', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: {
          ...body,
          hasWorkouts: false,
          state: { ...body.state, workouts: [], plans: [] },
        },
      });
    });
    await page.goto('/plugins');
    const zwoRow = page.locator('.plugin-row').filter({ hasText: 'Cycling ZWO export' });
    await expect(zwoRow).toContainText('No cycling workouts are saved yet.');
    await expect(zwoRow.getByRole('link', { name: 'Open Calendar' })).toBeVisible();
    await expect(zwoRow.getByRole('link', { name: 'Open Training plans' })).toBeVisible();
    await page.unrouteAll({ behavior: 'wait' });
  });

  test('enabled inspector hides the Zwift section on rest days and other sports', async ({
    page,
  }) => {
    await login(page);
    await setZwoActivation(page, true);
    const date = await page.evaluate(() =>
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
    );
    const prefix = randomUUID().slice(0, 8);
    const titles = [`Rest ${prefix}`, `Run ${prefix}`];
    const schedule = { kind: 'independent' as const, date };
    await mutate(page, [
      {
        action: 'workout.create',
        values: { title: titles[0], kind: 'rest', sport: null, schedule },
      },
      { action: 'workout.create', values: { title: titles[1], sport: 'running', schedule } },
    ]);
    for (const title of titles) {
      await page.goto('/calendar');
      await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Zwift workout' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Download ZWO' })).toHaveCount(0);
    }
  });

  for (const theme of ['light', 'dark'])
    test(`reviews a preflighted Zwift proposal and blocks cleanly when ZWO is disabled in ${theme}`, async ({
      page,
      request,
    }) => {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await login(page);
      await setZwoActivation(page, true);
      const date = new Date().toISOString().slice(0, 10);
      const owner = (op: string, data: unknown) =>
        page.request.post('/api/plugins/agent-bridge/' + op, {
          headers: { Origin: new URL(page.url()).origin },
          data,
        });
      const { token, grant } = await pairBrowser(page, {
        label: 'Zwift browser fixture',
        workoutDates: { from: date, to: date },
      });
      try {
        const headers = { Authorization: 'Bearer ' + token };
        const ctx = await (await request.get('/api/agent/context', { headers })).json();
        expect(ctx.capabilities.zwiftWorkouts).toBe(true);
        const id = randomUUID(),
          title = 'Zwift ride ' + id.slice(0, 8),
          summary = 'Prepare ' + title;
        const data = {
          contextDigest: ctx.contextDigest,
          idempotencyKey: randomUUID(),
          summary,
          requirements: { zwiftWorkoutIds: [id] },
          commands: [
            {
              action: 'workout.create',
              values: {
                id,
                title,
                sport: 'cycling',
                schedule: { kind: 'independent', date },
                steps: [
                  {
                    kind: 'work',
                    durationSeconds: 240,
                    target: { kind: 'powerPercentFtp', percent: 85 },
                  },
                ],
              },
            },
          ],
        };
        const checked = await request.post('/api/agent/propose-check', { headers, data });
        expect(await checked.json()).toMatchObject({ status: 'checked', readyForZwift: [id] });
        const submitted = await request.post('/api/agent/propose', { headers, data });
        expect(submitted.ok(), await submitted.text()).toBe(true);
        await page.goto('/agent');
        await page
          .locator('.proposal-row')
          .filter({ hasText: summary })
          .getByRole('button', { name: /^Review .+ · / })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
        // Other suites can fill today's calendar. Large reviews start with the week closed.
        const week = dialog.locator('.proposal-week > details');
        await expect(week).toHaveCount(1);
        if ((await week.getAttribute('open')) === null)
          await week.locator('summary').first().click();
        await expect(dialog.locator('.proposal-diff').filter({ hasText: title })).toContainText(
          'Ready for Zwift',
        );
        await page.keyboard.press('Escape');

        await setZwoActivation(page, false);
        await page.reload();
        await page
          .locator('.proposal-row')
          .filter({ hasText: summary })
          .getByRole('button', { name: /^Review .+ · / })
          .click();
        await expect(dialog).toContainText('Blocked');
        await expect(dialog).toContainText('Cycling ZWO export is off.');
        await dialog.getByRole('button', { name: 'Open Plugins', exact: true }).click();
        await expect(page).toHaveURL(/\/plugins$/);
      } finally {
        await owner('revoke', { id: grant.id });
      }
    });
});
