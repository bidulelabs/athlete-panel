import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { courseRace, syntheticGpx } from '../fixtures/race-analysis';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Synthetic E2E_PASSWORD required.');

async function signIn(page: Page, theme: string) {
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
async function ownerCommand(page: Page, baseURL: string, command: Record<string, unknown>) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: baseURL },
    data: { idempotencyKey: randomUUID(), commands: [command] },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function createRace(page: Page, baseURL: string, date = courseRace().date) {
  const { title, kind, notes } = courseRace();
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id, title, date, kind, notes },
  });
  return id;
}
async function uploadCourse(page: Page, xml: string, replacing = false) {
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await page
    .getByRole('button', { name: replacing ? 'Replace GPX' : 'Upload GPX', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX course file', { exact: true }).setInputFiles({
    name: 'alpine-trail-42.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(xml),
  });
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
const openPreparation = (page: Page) =>
  page.getByRole('tab', { name: 'Preparation', exact: true }).click();
const save = (page: Page) =>
  page.getByRole('button', { name: 'Save preparation', exact: true }).click();
const needsReview = (page: Page) => page.getByText(/changed after this strategy was written/);
async function openFold(page: Page, title: string) {
  const fold = page.locator('details.race-fold', { has: page.getByText(title, { exact: true }) });
  if (!(await fold.evaluate((details: HTMLDetailsElement) => details.open)))
    await fold.locator('summary').click();
}

for (const theme of ['light', 'dark']) {
  test(`write a race plan by hand and review it after a new course (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('tab', { name: 'Course', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Preparation', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page.getByText('No pacing sections yet. Your agent writes them from the course.'),
    ).toBeVisible();
    await expect(page.getByText(/assumption|open question/i)).toHaveCount(0);
    await expect(page.locator('.race-countdown-amount')).toHaveText(/^\d+ (weeks|days) to go$/);
    await expect(page.getByText('No training phase covers these weeks yet.')).toBeVisible();
    await expect(page.getByRole('img', { name: /weeks up to race week/ })).toHaveCount(0);
    const weeks = page.getByRole('table').filter({ hasText: 'Week of' });
    await expect(weeks).toBeHidden();
    await page.getByText('Week by week', { exact: true }).click();
    await expect(page.getByRole('region', { name: 'Weeks until race day' })).toBeVisible();
    await expect(weeks.getByRole('columnheader')).toHaveText([
      'Week of',
      'Phase',
      'Target',
      'Planned',
      'Races',
    ]);
    await expect(weeks).toContainText('Autumn 10 km');
    expect(await weeks.locator('tbody tr').count()).toBeGreaterThan(1);
    await expect(
      page.getByRole('link', { name: 'Open Agent workspace', exact: true }),
    ).toHaveAttribute('href', `/agent?race=${raceId}`);
    await page.getByLabel('Target', { exact: true }).fill('Finish comfortably');
    await save(page);
    await expect(page.getByText('Preparation saved.')).toBeVisible();

    await uploadCourse(page, syntheticGpx());
    await openPreparation(page);
    await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Finish comfortably');
    await expect(needsReview(page)).toHaveCount(0);
    await expect(page.locator('.race-pacing input')).toHaveCount(0);
    await expect(page.getByText('Pacing by section', { exact: true })).toHaveCount(0);
    await page.getByLabel(/^Briefing/).fill('Start easy, keep the climb steady.');
    await save(page);
    await expect(page.getByText('Preparation saved.')).toBeVisible();
    await expect(needsReview(page)).toHaveCount(0);
    await expect(
      page.getByText('No pacing sections yet. Your agent writes them from the course.'),
    ).toBeVisible();

    await page.reload();
    await openPreparation(page);
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('Start easy, keep the climb steady.');
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    await uploadCourse(page, syntheticGpx({ km: 30, salt: 'replacement' }), true);
    await openPreparation(page);
    await expect(needsReview(page)).toBeVisible();
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('Start easy, keep the climb steady.');
    await page.getByLabel(/^Briefing/).fill('Start easy, push on the last climb.');
    await expect(page.getByRole('button', { name: 'Mark as reviewed', exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByText('Save your changes before marking the plan as reviewed.'),
    ).toBeVisible();
    await save(page);
    await expect(needsReview(page)).toHaveCount(0);
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('Start easy, push on the last climb.');

    await page.getByLabel('Target', { exact: true }).fill('Under 8 hours');
    await save(page);
    await expect(needsReview(page)).toBeVisible();
    await page.getByRole('button', { name: 'Mark as reviewed', exact: true }).click();
    await expect(needsReview(page)).toHaveCount(0);
    await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Under 8 hours');

    await page.goto('/plans');
    await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Recent changes' })
        .getByText('Updated race plan: Alpine Trail 42', { exact: true })
        .first(),
    ).toBeVisible();
  });
}

test('shows the weeks to go and the phase of each week', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  const twoWeeksBeforeRace = new Date(Date.parse(courseRace().date) - 14 * 86400000)
    .toISOString()
    .slice(0, 10);
  const phaseId = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'period.create',
    values: {
      id: phaseId,
      name: 'Build',
      role: 'build',
      startDate: twoWeeksBeforeRace,
      endDate: courseRace().date,
    },
  });
  try {
    await page.goto(`/races?race=${raceId}`);
    await openPreparation(page);
    await expect(
      page.getByRole('img', { name: /weeks up to race week: .*Build \d+$/ }),
    ).toBeVisible();
    await expect(page.getByText('No training phase covers these weeks yet.')).toHaveCount(0);
  } finally {
    await ownerCommand(page, baseURL!, {
      action: 'period.delete',
      id: phaseId,
      expectedRevision: 1,
    });
  }
});

test('offers a plan for the race while nothing is planned and links each week to the calendar', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  const plannedDate = new Date(Date.parse(courseRace().date) - 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  let plannedWorkouts: unknown[] = [];
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.workouts = plannedWorkouts;
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  const createPlan = page.getByRole('link', { name: 'Create a plan for this race', exact: true });
  await expect(createPlan).toHaveAttribute(
    'href',
    /^\/plans\?create=1&startDate=\d{4}-\d{2}-\d{2}&title=Road\+to\+/,
  );
  await page.getByText('Week by week', { exact: true }).click();
  const weekLinks = page.getByRole('table').filter({ hasText: 'Week of' }).locator('tbody th a');
  await expect(weekLinks.first()).toHaveAttribute('href', /^\/calendar\?date=\d{4}-\d{2}-\d{2}$/);
  expect(await weekLinks.count()).toBeGreaterThan(1);

  plannedWorkouts = [
    {
      id: randomUUID(),
      revision: 1,
      title: 'Long run for the plan check',
      sport: 'running',
      kind: 'workout',
      schedule: { kind: 'independent', date: plannedDate },
    },
  ];
  await page.reload();
  await openPreparation(page);
  await expect(page.getByText('Week by week', { exact: true })).toBeVisible();
  await expect(createPlan).toHaveCount(0);

  plannedWorkouts = [];
  await page.reload();
  await openPreparation(page);
  await createPlan.click();
  const dialog = page.getByRole('dialog', { name: 'Create a training plan' });
  await expect(dialog.getByLabel('Plan title')).toHaveValue(`Road to ${courseRace().title}`);
  await expect(dialog.getByLabel('Start date')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the agent link opens the connect window and names the race to choose', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await page.getByRole('link', { name: 'Open Agent workspace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect your agent' });
  await expect(dialog).toContainText(
    `To prepare ${courseRace().title}, choose it under Races to prepare.`,
  );
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.goto('/agent');
  await expect(page.getByRole('heading', { name: 'Agent workspace', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(`/agent?race=${randomUUID()}`);
  await expect(page.getByRole('dialog', { name: 'Connect your agent' })).not.toContainText(
    'Races to prepare',
  );
});

test('Race day starts with the target written on Preparation', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('tab', { name: 'Race day', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Race day timing' })).toBeVisible();
  await expect(page.locator('.race-day-target')).toHaveCount(0);
  await openPreparation(page);
  await page.getByLabel('Target', { exact: true }).fill('Finish in under 8 hours');
  await save(page);
  await expect(page.getByText('Preparation saved.')).toBeVisible();
  await page.getByRole('tab', { name: 'Race day', exact: true }).click();
  await expect(page.locator('.race-day-target')).toHaveText('Target Finish in under 8 hours');
});

test('the countdown shows the saved goal and nothing without one', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await expect(page.locator('.race-countdown-goal')).toHaveCount(0);
  await page.getByLabel('Target', { exact: true }).fill('Under 2h45');
  await expect(page.locator('.race-countdown-goal')).toHaveCount(0);
  await save(page);
  await expect(page.getByText('Preparation saved.')).toBeVisible();
  await expect(page.locator('.race-countdown-goal')).toHaveText('Goal: Under 2h45');
  await page.getByLabel('Target', { exact: true }).fill('');
  await save(page);
  await expect(page.getByText('Preparation saved.')).toBeVisible();
  await expect(page.locator('.race-countdown-goal')).toHaveCount(0);
});

test('says race day and draws no strip when the race is today', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const raceId = await createRace(page, baseURL!, today);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await expect(page.locator('.race-countdown-amount')).toHaveText('Race day');
  await expect(page.locator('.race-countdown-line')).toHaveText(/^Race week: /);
  await expect(page.getByRole('img', { name: /weeks up to race week/ })).toHaveCount(0);
  await expect(page.getByText('Week by week', { exact: true })).toHaveCount(0);
});

test('refuses a save over a plan changed elsewhere, then reloads it', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  const racePlanId = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: { id: racePlanId, eventId: raceId, target: 'Finish comfortably' },
  });
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Finish comfortably');
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision: 1,
    values: { target: 'Under 8 hours' },
  });
  await page.getByLabel(/^Briefing/).fill('My draft');
  await save(page);
  await expect(page.getByText('Preparation saved.')).toHaveCount(0);
  const reload = page.getByRole('button', { name: 'Reload saved data', exact: true });
  await reload.click();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('My draft');
  await save(page);
  await expect(reload).toBeVisible();
  await expect(page.getByText('Preparation saved.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Use saved plan', exact: true }).click();
  await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Under 8 hours');
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('');
});

test('keeps the draft when another tab created the plan first', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: { id: randomUUID(), eventId: raceId, target: 'Under 8 hours' },
  });
  await page.getByLabel(/^Briefing/).fill('My draft');
  await save(page);
  await expect(page.getByText(/This race already has a plan/)).toBeVisible();
  await page.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('My draft');
  await page.getByLabel('Target', { exact: true }).press('Enter');
  await expect(page.getByText(/This race already has a plan/)).toBeVisible();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('My draft');
  await expect(page.getByLabel('Target', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Use saved plan', exact: true }).click();
  await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Under 8 hours');
});

test('keeps what is typed on Preparation while another tab is open, until it is saved', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  const copyFromAnotherRace = page.getByRole('button', {
    name: 'Copy from another race',
    exact: true,
  });
  await expect(copyFromAnotherRace).toBeEnabled();
  await page.getByLabel(/^Briefing/).fill('My draft');
  await expect(copyFromAnotherRace).toBeDisabled();

  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await openPreparation(page);
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('My draft');
  await expect(copyFromAnotherRace).toBeDisabled();

  await save(page);
  await expect(page.getByText('Preparation saved.', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await openPreparation(page);
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('My draft');
  await expect(copyFromAnotherRace).toBeEnabled();
});

test('does not open the copy window over another tab when its answer comes late', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  let answerNow!: () => void;
  const mayAnswer = new Promise<void>((resolve) => {
    answerNow = resolve;
  });
  await page.route('**/api/plugins/race-analysis/past-efforts-to-copy', async (route) => {
    await mayAnswer;
    await route.continue();
  });
  const answered = page.waitForResponse('**/api/plugins/race-analysis/past-efforts-to-copy');
  await page.getByRole('button', { name: 'Copy from another race', exact: true }).click();
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  answerNow();
  await answered;
  await openPreparation(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy from another race', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('shows only the pacing sections the plan holds, whatever the course sections do', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      pacing: [{ fromMeters: 0, toMeters: 4000, effort: 'Easy', name: 'Opening climb' }],
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await openPreparation(page);
  await expect(page.getByText('1 section', { exact: true })).toBeVisible();
  await openFold(page, 'Pacing by section');
  const efforts = page.locator('.race-pacing input');
  await expect(efforts).toHaveCount(1);
  await expect(efforts).toHaveValue('Easy');
  await expect(page.locator('.race-pacing label')).toContainText('Opening climb');

  await efforts.fill('Easy, walk the steep ramps');
  const saveButton = page.getByRole('button', { name: 'Save preparation', exact: true });
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await page.getByText('Section by section', { exact: true }).click();
  await page.getByRole('button', { name: 'Merge section 1 with the next', exact: true }).click();
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
  await openPreparation(page);
  await expect(efforts).toHaveCount(1);
  await expect(efforts).toHaveValue('Easy, walk the steep ramps');
  await expect(saveButton).toBeEnabled();
  await save(page);
  await expect(page.getByText('Preparation saved.', { exact: true })).toBeVisible();
  await page.reload();
  await openPreparation(page);
  await openFold(page, 'Pacing by section');
  await expect(efforts).toHaveValue('Easy, walk the steep ramps');
});

test('names the agent in the empty pacing text only while Agent Bridge is enabled', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await expect(
    page.getByText('No pacing sections yet. Your agent writes them from the course.'),
  ).toBeVisible();

  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        plugins: body.plugins.map((plugin: { id: string }) =>
          plugin.id === 'agent-bridge' ? { ...plugin, enabled: false } : plugin,
        ),
      },
    });
  });
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  await expect(page.getByText('No pacing sections yet.', { exact: true })).toBeVisible();
  await expect(page.getByText(/Your agent writes them/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open Agent workspace', exact: true })).toHaveCount(
    0,
  );
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('holds a draft back when the course is replaced on Course, until it is reset', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await openPreparation(page);
  const briefing = page.getByLabel(/^Briefing/);
  await briefing.fill('My draft');
  const saveButton = page.getByRole('button', { name: 'Save preparation', exact: true });
  const courseChanged = page.getByText(/The course changed/);

  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await openPreparation(page);
  await expect(courseChanged).toHaveCount(0);
  await expect(saveButton).toBeEnabled();

  await uploadCourse(page, syntheticGpx({ km: 30, salt: 'replacement' }), true);
  await openPreparation(page);
  await expect(courseChanged).toBeVisible();
  await expect(saveButton).toBeDisabled();
  await expect(briefing).toHaveValue('My draft');

  await page.getByRole('button', { name: 'Use saved plan', exact: true }).click();
  await expect(courseChanged).toHaveCount(0);
  await expect(briefing).toHaveValue('');
  await expect(saveButton).toBeEnabled();
  await briefing.fill('Written for the new course');
  await save(page);
  await expect(page.getByText('Preparation saved.', { exact: true })).toBeVisible();
  await expect(needsReview(page)).toHaveCount(0);
});

test('keeps the fields read-only until a slow save has finished', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparation(page);
  let releaseSave!: () => void;
  const saveHeld = new Promise<void>((resolve) => (releaseSave = resolve));
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await saveHeld;
    await route.continue();
  });
  const briefing = page.getByLabel(/^Briefing/);
  await briefing.fill('Submitted text');
  await save(page);
  await expect(briefing).toHaveAttribute('readonly', '');
  await briefing.focus();
  await page.keyboard.type(' typed while saving');
  releaseSave();
  await expect(page.getByText('Preparation saved.')).toBeVisible();
  await expect(briefing).toHaveValue('Submitted text');
  await expect(briefing).not.toHaveAttribute('readonly');
});
