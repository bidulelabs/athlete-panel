import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { workspaceStateSchema, type CommandInput } from '@athlete-panel/contracts';
import { tempoTrioSteps } from '../fixtures/cycling-zwo';

const enabled = process.env.ZWO_EXPORT_ENABLED === 'true';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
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

async function setupRide(page: Page) {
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
  await page.reload();
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  return { date, title, planTitle };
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

test('disabled composition hides the export from a compatible cycling workout', async ({
  page,
}) => {
  test.skip(enabled, 'Checks the default composition.');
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
});

for (const theme of ['light', 'dark']) {
  test(`exports the saved Calendar and undated plan prescription in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!enabled, 'Requires the enabled composition.');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    const { date, title, planTitle } = await setupRide(page);
    const before = await saved(page, date);
    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && req.url().includes('/api/')) writes.push(req.url());
    });
    await expect(
      page.getByText(`Your saved FTP is ${before.profile!.ftpWatts} W.`, { exact: false }),
    ).toBeVisible();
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
    expect(await download(page, filename)).toBe(first);
    await page.screenshot({
      animations: 'disabled',
      scale: 'css',
      path: `.runtime/zwo-review/calendar-${info.project.name}-${theme}.png`,
    });
    await page.goto('/plans');
    await page.getByRole('button', { name: `Open ${planTitle}`, exact: true }).click();
    await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
    await checkPreview();
    expect(await download(page, filename)).toBe(first);
    await expect(page.getByRole('button', { name: 'Log workout' })).toBeVisible();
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
  });
  test(`explains an unsupported repeat child and links a missing FTP in ${theme}`, async ({
    page,
  }) => {
    test.skip(!enabled, 'Requires the enabled composition.');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    const downloads: string[] = [];
    page.on('download', (file) => downloads.push(file.suggestedFilename()));
    await login(page);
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

test('enabled inspector hides the Zwift section on rest days and other sports', async ({
  page,
}) => {
  test.skip(!enabled, 'Requires the enabled composition.');
  await login(page);
  const date = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()),
  );
  const prefix = randomUUID().slice(0, 8);
  const titles = [`Rest ${prefix}`, `Run ${prefix}`];
  const schedule = { kind: 'independent' as const, date };
  await mutate(page, [
    { action: 'workout.create', values: { title: titles[0], kind: 'rest', sport: null, schedule } },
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
  test(`reviews a preflighted Zwift proposal in ${theme}`, async ({ page, request }) => {
    test.skip(!enabled, 'Requires the enabled composition.');
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    const date = new Date().toISOString().slice(0, 10);
    const owner = (op: string, data: unknown) =>
      page.request.post('/api/plugins/agent-bridge/' + op, {
        headers: { Origin: new URL(page.url()).origin },
        data,
      });
    const access = await owner('grant', { label: 'Zwift browser fixture', from: date, to: date });
    expect(access.ok()).toBe(true);
    const { token, grant } = await access.json();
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
        .getByRole('button', { name: 'Review', exact: true })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
      await expect(dialog.locator('.proposal-diff').filter({ hasText: title })).toContainText(
        'Ready for Zwift',
      );
    } finally {
      await owner('revoke', { id: grant.id });
    }
  });
