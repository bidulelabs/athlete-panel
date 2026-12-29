import { navigate } from './navigation';
import { isolatedDatabaseUrl } from '../support/test-database';
import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { appleConnectionTest } from '../fixtures/apple-health';

const target = isolatedDatabaseUrl('E2E_DATABASE_URL');
const sql = postgres(target, { max: 1, onnotice: () => {} });
let savedProfile: any;
async function setSetup(status = 'pending') {
  await sql`insert into host.settings(key,value) values('onboarding',${sql.json({ version: 1, status, step: 1, revision: 1, updatedAt: new Date().toISOString(), completedAt: null })}) on conflict(key) do update set value=excluded.value`;
}
test.beforeEach(async () => {
  [savedProfile] = await sql`select * from athlete.records where kind='profile' and id='owner'`;
  await setSetup();
  await clearActivitySources();
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
  if (savedProfile)
    await sql`insert into athlete.records(kind,id,data,revision,deleted) values('profile','owner',${sql.json(savedProfile.data)},${savedProfile.revision},${savedProfile.deleted}) on conflict(kind,id) do update set data=excluded.data,revision=excluded.revision,deleted=excluded.deleted`;
  await setSetup('existing-owner');
  await clearActivitySources();
});
test.afterAll(async () => {
  await sql.end();
});
async function clearActivitySources() {
  await sql`delete from host.settings where key in ('garmin','garminToken','activitySources','activityFileImports')`;
  await sql`delete from host.jobs where plugin_id='garmin'`;
  await sql`update apple_health.connection
    set token_hash=null,tested_at=null,last_upload_at=null,last_error=null where singleton`;
}
async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Welcome to Athlete Panel' });

async function startSetup(page: Page, name: string, resume = false) {
  await page
    .getByRole('button', { name: (resume ? 'Continue ' : 'Set up ') + name, exact: true })
    .click();
  const setup = page.getByRole('dialog', { name: 'Set up ' + name, exact: true });
  await setup.getByRole('button', { name: 'Continue', exact: true }).click();
  const form = page.getByRole('dialog', { name: name + ' setup', exact: true });
  await expect(form).toBeVisible();
  return form;
}

async function expectSourceShortcuts(page: Page, chosen: string[]) {
  await expect(dialog(page)).toBeHidden();
  await navigate(page, 'Settings');
  const sources = page.getByRole('link', { name: /^Activity sources/ });
  await sources.click();
  for (const name of ['Garmin import', 'Apple Health']) {
    const source = name === 'Garmin import' ? 'Garmin' : name;
    const selected = chosen.includes(name);
    await expect(page.getByRole('button', { name: `Manage ${source}`, exact: true })).toHaveCount(
      selected ? 1 : 0,
    );
    await expect(page.getByRole('button', { name: `Set up ${source}`, exact: true })).toHaveCount(
      selected ? 0 : 1,
    );
  }
  await page.goBack();
  await expect(sources).toBeFocused();
  await page.goBack();
}

test('Escape closes onboarding after a backdrop click moves focus to body', async ({ page }) => {
  await login(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const welcome = dialog(page);
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Finish setup', exact: true }).click();
    }
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expect(welcome.getByRole('heading', { name: /Step 1 of 3/ })).toBeFocused();
    await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 2, y: 2 } });
    await expect(welcome).toBeVisible();
    await expect(page.locator('body')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(welcome).not.toBeVisible();
    await expect
      .poll(
        async () =>
          (await sql`select value from host.settings where key='onboarding'`)[0].value.status,
      )
      .toBe('deferred');
  }
});

test('welcome setup keeps its steps, fields and buttons without the extra sentences', async ({
  page,
}) => {
  await sql`delete from athlete.records where kind='profile' and id='owner'`;
  await login(page);
  const welcome = dialog(page);
  const droppedSentences = [
    'Choose your preferences and activity sources.',
    'You can change these anytime in Settings.',
    'Heart-rate zones, FTP and other training settings can wait.',
    'Saved steps are kept. You can finish later in Settings.',
  ];
  await expect(welcome.getByRole('heading', { name: /Step 1 of 3/ })).toBeFocused();
  await expect(welcome.getByLabel('Timezone', { exact: true })).toBeVisible();
  await expect(welcome.getByLabel('Measurement units')).toBeVisible();
  await expect(welcome.getByLabel('First day of the week')).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Finish setup later' })).toBeVisible();
  for (const sentence of droppedSentences) await expect(welcome).not.toContainText(sentence);
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  await expect(welcome.getByRole('heading', { name: /Step 2 of 3/ })).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Set up Garmin', exact: true })).toBeVisible();
  for (const sentence of droppedSentences) await expect(welcome).not.toContainText(sentence);
  await welcome.getByRole('button', { name: 'Skip for now' }).click();
  await expect(welcome.getByRole('heading', { name: /Step 3 of 3/ })).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Open my calendar' })).toBeVisible();
  for (const sentence of droppedSentences) await expect(welcome).not.toContainText(sentence);
});

test(
  'new owner saves, reloads, skips activity sources and opens the calendar in both themes',
  { tag: '@smoke' },
  async ({ page }) => {
    await sql`delete from athlete.records where kind='profile' and id='owner'`;
    await login(page);
    const welcome = dialog(page);
    await expect(welcome).toBeVisible();
    await expect(welcome.getByLabel('Timezone', { exact: true })).toHaveValue('Europe/Paris');
    await expect(welcome.getByLabel('Measurement units')).toHaveValue('metric');
    await expect(welcome.getByLabel('First day of the week')).toHaveValue('auto');
    await expect(welcome.getByRole('heading', { name: /Step 1 of 3/ })).toBeFocused();
    await welcome.getByLabel('Timezone', { exact: true }).selectOption('America/New_York');
    await welcome.getByLabel('Measurement units').selectOption('imperial');
    await welcome.getByLabel('First day of the week').selectOption('sunday');
    await expect(welcome).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Save and continue' }).click();
    await expect(welcome.getByRole('heading', { name: /Step 2 of 3/ })).toBeVisible();
    await page.reload();
    await expect(welcome.getByRole('heading', { name: /Step 2 of 3/ })).toBeVisible();
    await welcome.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(welcome.getByLabel('Timezone', { exact: true })).toHaveValue('America/New_York');
    await welcome.getByRole('button', { name: 'Save and continue' }).click();
    await expect(welcome.getByRole('button', { name: 'Set up Garmin', exact: true })).toBeVisible();
    await expect(
      welcome.getByRole('button', { name: 'Set up Apple Health', exact: true }),
    ).toBeVisible();
    await welcome.getByRole('button', { name: 'Skip for now' }).click();
    await expect(welcome.getByText('America/New_York', { exact: true })).toBeVisible();
    await welcome.getByRole('button', { name: 'Open my calendar' }).click();
    await expect(welcome).not.toBeVisible();
    await page.reload();
    await expect(welcome).not.toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    await expectSourceShortcuts(page, []);
    expect(await sql`select * from host.jobs where plugin_id='garmin'`).toHaveLength(0);
    expect(
      await sql`select * from apple_health.connection where token_hash is not null`,
    ).toHaveLength(0);
  },
);

test('close defers, Settings resumes, and stored key does not require waiting for a worker', async ({
  page,
}) => {
  await login(page);
  const welcome = dialog(page);
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  const firstForm = await startSetup(page, 'Garmin');
  await firstForm.getByLabel('Garmin Personal API key').fill('synthetic-discard-me');
  await page.keyboard.press('Escape');
  await expect(firstForm).not.toBeVisible();
  await expect(welcome).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(welcome).not.toBeVisible();
  await expect
    .poll(
      async () =>
        (await sql`select value from host.settings where key='onboarding'`)[0].value.status,
    )
    .toBe('deferred');
  await page.reload();
  await expect(welcome).not.toBeVisible();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Finish setup', exact: true }).click();
  const form = await startSetup(page, 'Garmin', true);
  await expect(form.getByLabel('Garmin Personal API key')).toHaveValue('');
  await form.getByLabel('Garmin Personal API key').fill('synthetic-onboarding-browser-key');
  const expiry = form.getByLabel('Key expiry date (optional)');
  await expect(expiry).toHaveValue('');
  await expiry.fill('2027-05-15');
  await form.getByRole('button', { name: 'Connect Garmin', exact: true }).click();
  await expect(form.getByLabel('Garmin Personal API key')).toHaveCount(0);
  await expect(form.getByText(/Your key is saved/)).toBeVisible();
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Done' }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: /Ready to start/ })).toBeVisible();
  await welcome.getByRole('button', { name: 'Open my calendar' }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expectSourceShortcuts(page, ['Garmin import']);
  expect(
    await sql`select * from host.jobs where plugin_id='garmin' and status='queued'`,
  ).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    ),
  ).not.toContain('synthetic-onboarding-browser-key');

  await page.goto('/garmin');
  await page.getByRole('button', { name: 'Edit key expiry date' }).click();
  await expect(page.getByRole('dialog').getByLabel('Key expiry date (optional)')).toHaveValue(
    '2027-05-15',
  );
});

async function openReadyStep(page: Page) {
  await login(page);
  const welcome = dialog(page);
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  await welcome.getByRole('button', { name: 'Skip for now' }).click();
  await expect(welcome.getByRole('heading', { name: /Ready to start/ })).toBeVisible();
  return welcome;
}
const onboardingStatus = async () =>
  (await sql`select value from host.settings where key='onboarding'`)[0].value.status;

for (const [link, path] of [
  ['Create a plan', '/plans'],
  ['Add a race', '/races'],
  ['Set heart-rate zones', '/settings?tab=profile'],
  ['Settings', '/settings'],
] as const) {
  test(`the ready step completes the setup and opens ${path} from ${link}`, async ({ page }) => {
    const welcome = await openReadyStep(page);
    await welcome.getByRole('button', { name: link, exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname + url.search === path);
    await expect(welcome).not.toBeVisible();
    await expect.poll(onboardingStatus).toBe('completed');
    await page.reload();
    await expect(welcome).not.toBeVisible();
    if (link === 'Set heart-rate zones')
      await expect(page.getByLabel('Cycling heart-rate zones')).toBeVisible();
  });
}

test('the ready step offers no link to a page whose plugin is disabled', async ({ page }) => {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const plugin of body.plugins ?? [])
      if (plugin.id === 'race-analysis') plugin.enabled = false;
    await route.fulfill({ response, json: body });
  });
  const welcome = await openReadyStep(page);
  await expect(welcome.getByRole('button', { name: 'Create a plan', exact: true })).toBeVisible();
  await expect(
    welcome.getByRole('button', { name: 'Set heart-rate zones', exact: true }),
  ).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Add a race', exact: true })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a failed save at the ready step keeps the summary and the page', async ({ page }) => {
  const welcome = await openReadyStep(page);
  await page.route(
    '**/api/plugins/athlete/onboarding',
    (route) =>
      route.fulfill({ status: 503, json: { error: { message: 'Synthetic save unavailable' } } }),
    { times: 1 },
  );
  await welcome.getByRole('button', { name: 'Add a race', exact: true }).click();
  await expect(welcome.getByRole('alert')).toContainText('Synthetic save unavailable');
  await expect(page).toHaveURL(/\/calendar$/);
  expect(await onboardingStatus()).not.toBe('completed');
  await welcome.getByRole('button', { name: 'Add a race', exact: true }).click();
  await expect(page).toHaveURL(/\/races$/);
  await expect.poll(onboardingStatus).toBe('completed');
});

for (const theme of ['light', 'dark']) {
  test(`Settings offers Start setup, then Finish setup until completion in ${theme}`, async ({
    page,
  }) => {
    await setSetup('existing-owner');
    await page.addInitScript((theme) => localStorage.setItem('athlete-panel-theme', theme), theme);
    await login(page);
    await page.goto('/settings');
    const directory = page.getByRole('navigation', { name: 'Settings sections' });
    const titles = directory.locator('strong');
    const permanent = ['Athlete profile', 'Coaching', 'App status', 'Activity sources', 'Plugins'];
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    const prompt = page.getByRole('region', { name: 'Welcome setup' });
    const start = prompt.getByRole('button', { name: 'Start setup', exact: true });
    const finish = prompt.getByRole('button', { name: 'Finish setup', exact: true });
    const welcome = dialog(page);
    await expect(titles).toHaveText(permanent);
    await expect(welcome).toBeHidden();
    await expect(start).toBeVisible();
    await expect(finish).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const buttonBounds = (await start.boundingBox())!;
    const listBounds = (await directory.boundingBox())!;
    expect(buttonBounds.y + buttonBounds.height).toBeLessThanOrEqual(listBounds.y);
    expect(buttonBounds.width).toBeLessThan(listBounds.width);
    await start.focus();
    await page.keyboard.press('Enter');
    await welcome.getByRole('button', { name: 'Save and continue' }).click();
    await welcome.getByRole('button', { name: 'Finish setup later' }).click();
    await expect(welcome).toBeHidden();
    await expect.poll(onboardingStatus).toBe('deferred');
    await page.reload();
    await expect(titles).toHaveText(permanent);
    await expect(start).toHaveCount(0);
    await expect(finish).toBeVisible();
    await finish.click();
    await expect(welcome.getByRole('heading', { name: /Step 2 of 3/ })).toBeVisible();
    await welcome.getByRole('button', { name: 'Skip for now' }).click();
    await welcome.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(welcome).toBeHidden();
    await expect(prompt).toHaveCount(0);
    await expect(titles).toHaveText(permanent);
    await page.reload();
    await expect(titles).toHaveText(permanent);
    await expect(prompt).toHaveCount(0);
  });
}

test('existing owners are not interrupted; failed saves retain drafts; 320px fits', async ({
  page,
}) => {
  await setSetup('existing-owner');
  await login(page);
  await expect(dialog(page)).not.toBeVisible();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Start setup', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 700 });
  const welcome = dialog(page);
  await welcome.getByLabel('Timezone', { exact: true }).selectOption('UTC');
  await page.route(
    '**/api/plugins/athlete/onboarding',
    (route) =>
      route.fulfill({ status: 503, json: { error: { message: 'Synthetic save unavailable' } } }),
    { times: 1 },
  );
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  await expect(welcome.getByRole('alert')).toContainText('Synthetic save unavailable');
  await expect(welcome.getByLabel('Timezone', { exact: true })).toHaveValue('UTC');
  await expect(welcome.getByRole('heading', { name: /Step 1 of 3/ })).toBeVisible();
  expect(await welcome.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  await expect(welcome.getByRole('heading', { name: /Step 2 of 3/ })).toBeVisible();
  await welcome.getByRole('button', { name: 'Finish setup later' }).click();
  await expect(welcome).not.toBeVisible();
  await page.getByRole('link', { name: /^Athlete profile/ }).click();
  await expect(page.getByRole('button', { name: 'Finish setup', exact: true })).toHaveCount(0);
  await expect(page.getByText('Your training context')).toHaveCount(0);
  await expect(page.getByLabel('Timezone', { exact: true })).toHaveValue('UTC');
});

test('status and mutations require an owner session and origin; agent pairing is not obscured', async ({
  page,
  request,
}) => {
  expect((await request.get('/api/onboarding')).status()).toBe(401);
  expect(
    (
      await request.post('/api/plugins/athlete/onboarding', {
        data: { action: 'complete', expectedRevision: 1, idempotencyKey: randomUUID() },
      })
    ).ok(),
  ).toBe(false);
  await login(page);
  await dialog(page).getByRole('button', { name: 'Finish setup later' }).click();
  const rejected = await page.request.post('/api/plugins/athlete/onboarding', {
    headers: { Origin: 'https://untrusted.example' },
    data: { action: 'resume', expectedRevision: 1, idempotencyKey: randomUUID() },
  });
  expect(rejected.status()).toBe(403);
  await setSetup();
  await page.goto(`/agent?connect=${randomUUID()}`);
  await expect(
    page.getByRole('heading', { name: 'Connect your training assistant', exact: true }),
  ).toBeVisible();
  await expect(dialog(page)).not.toBeVisible();
});

test('closing during an accepted save defers the saved step instead of losing it', async ({
  page,
}) => {
  await login(page);
  const welcome = dialog(page);
  await expect(welcome.getByRole('heading', { name: /Step 1 of 3/ })).toBeFocused();
  let release!: () => void;
  let saveStatus: number | undefined;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/plugins/athlete/onboarding',
    async (route) => {
      const response = await route.fetch();
      saveStatus = response.status();
      await hold;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  try {
    await welcome.getByRole('button', { name: 'Save and continue' }).click();
    // Closing must race a real, accepted save whose response the browser has not seen.
    await expect(welcome.getByRole('button', { name: 'Saving preferences' })).toBeDisabled();
    await expect.poll(() => saveStatus, { message: 'Preference save was accepted' }).toBe(200);
    await welcome.getByRole('button', { name: 'Finish setup later' }).click();
    await expect(welcome).not.toBeVisible();
  } finally {
    release();
  }
  await expect
    .poll(async () => (await sql`select value from host.settings where key='onboarding'`)[0].value)
    .toMatchObject({ status: 'deferred', step: 2 });
  await page.reload();
  await expect(welcome).not.toBeVisible();
});

test('disabled Garmin onboarding can be skipped without mounting provider controls', async ({
  page,
}) => {
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.plugins = body.plugins.map((plugin: { id: string; enabled: boolean }) =>
      plugin.id === 'garmin' ? { ...plugin, enabled: false } : plugin,
    );
    await route.fulfill({ response, json: body });
  });
  const providerRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/plugins/garmin/')) providerRequests.push(request.url());
  });
  await login(page);
  const welcome = dialog(page);
  await welcome.getByRole('button', { name: 'Save and continue', exact: true }).click();
  await expect(
    welcome.getByRole('button', { name: 'Set up Apple Health', exact: true }),
  ).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Set up Garmin', exact: true })).toHaveCount(0);
  await expect(welcome.getByLabel('Garmin Personal API key', { exact: true })).toHaveCount(0);
  await welcome.getByRole('button', { name: 'Skip for now', exact: true }).click();
  await expect(welcome.getByRole('heading', { name: /Ready to start/ })).toBeVisible();
  expect(providerRequests).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  const withGarmin = theme === 'dark';
  test(`sets up ${withGarmin ? 'both sources' : 'Apple Health only'} in ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await login(page);
    const welcome = dialog(page);
    await welcome.getByRole('button', { name: 'Save and continue' }).click();
    await expect(welcome.getByRole('heading', { name: /Activity sources/ })).toBeVisible();
    if (!withGarmin && info.project.name === 'mobile')
      await page.setViewportSize({ width: 320, height: 620 });

    const [garminAction, appleAction] = await welcome
      .getByRole('button', { name: /^(Set up Garmin|Set up Apple Health)$/ })
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const { x, width } = button.getBoundingClientRect();
          return { x, width };
        }),
      );
    expect(garminAction).toBeDefined();
    expect(appleAction).toEqual(garminAction);
    await expect(welcome.getByRole('button', { name: 'Skip for now' })).toBeInViewport({
      ratio: 1,
    });
    await expect(welcome).toBeVisible();
    if (withGarmin) {
      const garmin = await startSetup(page, 'Garmin');
      await garmin.getByLabel('Garmin Personal API key').fill('synthetic-both-sources-key');
      await garmin.getByRole('button', { name: 'Connect Garmin', exact: true }).click();
      await expect(garmin.getByText(/Your key is saved/)).toBeVisible();
      await garmin.getByRole('button', { name: 'Done' }).click();
    }
    const form = await startSetup(page, 'Apple Health');
    await expect(form.getByRole('group', { name: 'Apple Health setup' })).toBeFocused();
    await expect(form.getByRole('button', { name: 'Open Apple Health' })).toHaveCount(0);
    const done = form.getByRole('button', { name: 'Done', exact: true });
    await expect(done).toBeInViewport({ ratio: 1 });
    const appleSetup = form.getByRole('button', { name: 'Create upload token', exact: true });
    await appleSetup.click();
    const uploadToken = form.getByRole('textbox', { name: 'Upload token', exact: true });
    await expect(uploadToken).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
    await expect(form.getByRole('button', { name: 'Copy token', exact: true })).toBeFocused();
    const [tokenField, copyToken] = await form
      .locator('.apple-copy')
      .filter({ has: page.getByRole('textbox', { name: 'Upload token', exact: true }) })
      .locator('input, button')
      .evaluateAll((controls) =>
        controls.map((control) => {
          const { y, height } = control.getBoundingClientRect();
          return { y, height };
        }),
      );
    expect(tokenField).toBeDefined();
    expect(copyToken).toEqual(tokenField);
    await expect(done).toBeInViewport({ ratio: 1 });
    expect(
      (
        await page.request.post('/api/apple-health/workouts', {
          headers: { Authorization: `Bearer ${await uploadToken.inputValue()}` },
          data: appleConnectionTest,
        })
      ).status(),
    ).toBe(204);
    await expect(
      form.getByText('Connection tested. Waiting for workouts.', { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await done.click();
    const continueButton = welcome.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueButton).toBeInViewport({ ratio: 1 });
    await continueButton.click();
    await expect(welcome.getByRole('heading', { name: /Ready to start/ })).toBeVisible();
    await expect(
      welcome.getByText('Connection tested. Waiting for workouts.', { exact: true }),
    ).toBeVisible();
    await welcome.getByRole('button', { name: 'Open my calendar', exact: true }).click();
    await expect(welcome).not.toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
    await expectSourceShortcuts(
      page,
      withGarmin ? ['Garmin import', 'Apple Health'] : ['Apple Health'],
    );
  });
}

test('an existing Garmin owner adds Apple Health from Settings and keeps the import job', async ({
  page,
  baseURL,
}) => {
  await setSetup('existing-owner');
  await login(page);
  expect(
    (
      await page.request.post('/api/plugins/garmin/configure', {
        headers: { Origin: baseURL! },
        data: { key: 'synthetic-existing-garmin-key' },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
  await expect(dialog(page)).not.toBeVisible();
  await expectSourceShortcuts(page, ['Garmin import']);
  const jobs = await sql`select id,status,progress from host.jobs where plugin_id='garmin'`;
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Activity sources/ }).click();
  await expect(page.getByRole('button', { name: 'Manage Garmin', exact: true })).toBeVisible();
  const form = await startSetup(page, 'Apple Health');
  await expect(form.getByRole('button', { name: 'Open Apple Health' })).toHaveAttribute(
    'data-variant',
    'outline',
  );
  await form.getByRole('button', { name: 'Open Apple Health' }).click();
  await expect(page.getByRole('heading', { name: 'Apple Health', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Create upload token', exact: true }),
  ).toBeVisible();
  const back = page.getByRole('link', { name: 'Back to Activity sources' });
  await expect(back).toHaveAttribute('href', '/settings?tab=activity-sources');
  await back.press('Enter');
  await expect(page).toHaveURL(/\/settings\?tab=activity-sources$/);
  for (const [name, path] of [
    ['Garmin', '/garmin'],
    ['Apple Health', '/apple-health'],
  ]) {
    if (name === 'Garmin') {
      await page.getByRole('button', { name: 'Manage Garmin', exact: true }).click();
      const garmin = page.getByRole('dialog', { name: 'Garmin', exact: true });
      await expect(garmin).toHaveAccessibleDescription('Key saved');
      await expect(garmin).toContainText('No sync yet');
      await expect(garmin.getByRole('button', { name: 'Open Garmin' })).toHaveAttribute(
        'data-variant',
        'default',
      );
    } else await startSetup(page, name, true);
    await page.getByRole('button', { name: 'Open ' + name, exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await page.reload();
    await expect(page.locator('.workspace-pages')).toHaveCount(0);
    await back.click();
    if (await page.locator('.mobile-bar').isVisible())
      await expect(page.getByRole('heading', { name: 'Activity sources', level: 1 })).toBeVisible();
    else
      await expect(page.getByRole('tab', { name: 'Activity sources' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
  }
  await expect(page.getByRole('button', { name: 'Manage Garmin' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue Apple Health' })).toBeVisible();
  expect(await sql`select id,status,progress from host.jobs where plugin_id='garmin'`).toEqual(
    jobs,
  );
});

test('Manage opens Apple Health without changing the saved iPhone connection', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 560 });
  await setSetup('existing-owner');
  await login(page);
  await page.goto('/settings?tab=activity-sources');
  const form = await startSetup(page, 'Apple Health');
  await form.getByRole('button', { name: 'Create upload token' }).click();
  const token = await form.getByLabel('Upload token', { exact: true }).inputValue();
  await form.getByRole('button', { name: 'Done' }).click();
  const manage = page.getByRole('button', { name: 'Manage Apple Health' });
  await expect(manage).toBeFocused();
  await manage.press('Enter');
  const controls = page.getByRole('dialog', { name: 'Apple Health', exact: true });
  await expect(controls).toHaveAccessibleDescription('Waiting for iPhone test');
  await expect(controls.getByLabel('Import status')).toContainText('Waiting for workouts');
  const open = controls.getByRole('button', { name: 'Open Apple Health' });
  const done = controls.getByRole('button', { name: 'Done' });
  await expect(open).toHaveAttribute('data-variant', 'default');
  for (const button of [done, open]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await controls.getByRole('button', { name: /Disconnect iPhone/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await done.press('Tab');
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(page).toHaveURL(/\/apple-health$/);
  await expect(controls).toBeHidden();
  const testUpload = await page.request.post('/api/apple-health/workouts', {
    headers: { Authorization: `Bearer ${token}` },
    data: appleConnectionTest,
  });
  expect(testUpload.status()).toBe(204);
});

test('the same connection can be managed from onboarding and Settings without disabling the source', async ({
  page,
}) => {
  await login(page);
  const welcome = dialog(page);
  await welcome.getByRole('button', { name: 'Save and continue' }).click();
  const form = await startSetup(page, 'Garmin');
  await form.getByLabel('Garmin Personal API key').fill('synthetic-manage-browser-key');
  await form.getByRole('button', { name: 'Connect Garmin', exact: true }).click();
  await expect(form.getByText(/Your key is saved/)).toBeVisible();
  await form.getByRole('button', { name: 'Done' }).click();
  const manage = page.getByRole('button', { name: 'Manage Garmin', exact: true });
  await expect(manage).toBeFocused();
  await manage.press('Enter');
  const controls = page.getByRole('dialog', { name: 'Garmin', exact: true });
  await expect(controls.getByRole('button', { name: 'Open Garmin' })).toHaveCount(0);
  await controls.getByRole('button', { name: /Pause imports/ }).click();
  await expect(controls.getByText('Imports paused')).toBeVisible();
  await controls.getByRole('button', { name: 'Done' }).click();
  await welcome.getByRole('button', { name: 'Continue', exact: true }).click();
  await welcome.getByRole('button', { name: 'Open my calendar' }).click();
  await expect(welcome).toBeHidden();
  await page.goto('/settings?tab=activity-sources');
  await expect(page.locator('[data-source="garmin"]')).toContainText('Imports paused');
  await manage.click();
  await controls.getByRole('button', { name: /Resume imports/ }).click();
  await expect(controls.getByText('Key saved')).toBeVisible();
  const confirm = page.getByRole('alertdialog');
  await controls.getByRole('button', { name: 'Disable Garmin', exact: true }).click();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await controls.getByRole('button', { name: /Disconnect account/ }).click();
  await confirm.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(controls.getByText('Setup incomplete')).toBeVisible();
  await controls.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Continue Garmin', exact: true })).toBeFocused();
});
