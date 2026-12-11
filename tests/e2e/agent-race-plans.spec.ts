import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { courseReferences, syntheticGpx } from '../fixtures/race-analysis';
import { isolatedDatabaseUrl } from '../support/test-database';
import { raceToPrepareBox, signIn } from './race-helpers';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Synthetic E2E_PASSWORD required.');
const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.beforeEach(async () => {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
});
test.afterAll(() => sql.end());

const daysFromToday = (days: number) =>
  new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test('connect an agent to one race, then review, apply and undo its race plan', async ({
  page,
  request,
  baseURL,
}, info) => {
  const raceId = randomUUID();
  const raceTitle = `Synthetic race ${info.project.name} ${raceId.slice(0, 8)}`;
  const raceBeyondAYearTitle = `Far race ${raceId.slice(0, 8)}`;
  const raceBeyondAYearId = randomUUID();
  const raceDate = daysFromToday(120);
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic race preparation' },
  });
  expect(started.ok()).toBe(true);
  const pending = await started.json();
  await page.goto(`/agent?connect=${pending.id}`);
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  const ownerCommands = async (commands: unknown[]) => {
    const response = await owner('training/mutate', { idempotencyKey: randomUUID(), commands });
    expect(response.ok(), await response.text()).toBe(true);
  };
  let grantId: string | undefined;
  let auditId: string | undefined;
  try {
    await ownerCommands([
      {
        action: 'event.create',
        values: { id: raceId, title: raceTitle, kind: 'race', date: raceDate },
      },
      {
        action: 'event.create',
        values: {
          id: raceBeyondAYearId,
          title: raceBeyondAYearTitle,
          kind: 'race',
          date: daysFromToday(400),
        },
      },
    ]);
    const uploaded = await page.request.post('/api/plugins/race-analysis/uploads/track', {
      headers: { Origin: baseURL! },
      multipart: {
        file: {
          name: 'synthetic-course.gpx',
          mimeType: 'application/gpx+xml',
          buffer: Buffer.from(syntheticGpx()),
        },
        metadata: JSON.stringify({
          raceId,
          purpose: 'course',
          expectedRevision: 0,
          idempotencyKey: randomUUID(),
        }),
      },
    });
    expect(uploaded.ok(), await uploaded.text()).toBe(true);
    await page.reload();

    await expect(raceToPrepareBox(page, raceBeyondAYearTitle)).toHaveCount(0);
    await raceToPrepareBox(page, raceTitle).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(raceDate);
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      `Race preparation: ${raceTitle}, with fueling rehearsals and your nutrition profile (products, carry capacity, preferences, hourly amounts you take and aim for)`,
    );
    const lessonsBox = page.getByRole('checkbox', { name: 'Lessons from past race reviews' });
    await expect(lessonsBox).not.toBeChecked();
    await lessonsBox.check();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      'your lessons from past race reviews (with the titles and dates of your other races)',
    );
    const scenariosBox = page.getByRole('checkbox', { name: /^Share race scenarios/ });
    await expect(scenariosBox).not.toBeChecked();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      'Race scenarios: not shared',
    );
    await scenariosBox.check();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      'Race scenarios: shared, with the effort, weather and weather note of the race plan, and the assistant can propose new ones',
    );
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
    const approved = await (await approval).json();
    grantId = approved.grant.id;
    expect(approved.grant.planning).toMatchObject({
      raceIds: [raceId],
      includeRehearsals: true,
      includeRaceLessons: true,
      allowRaceScenarios: true,
      to: raceDate,
    });

    const headers = { Authorization: `Bearer ${pending.token}` };
    const read = await request.get('/api/agent/context', { headers });
    const { context, contextDigest } = await read.json();
    expect(context.raceCourses).toHaveLength(1);
    expect(context.raceCourses[0].eventId).toBe(raceId);
    expect(context.raceCourses[0].sections.length).toBeGreaterThan(1);
    expect(context.racePlans).toEqual([]);
    expect(context.raceScenarios).toEqual([]);
    expect(Array.isArray(context.raceLessons)).toBe(true);
    expect(JSON.stringify(context.raceCourses)).not.toMatch(/latitude|longitude|synthetic-course/);
    const summary = `Prepare ${raceTitle}`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'racePlan.create',
            values: {
              eventId: raceId,
              briefing: 'Start easy, keep the long climb steady.',
              pacing: context.raceCourses[0].sections
                .slice(0, 2)
                .map((section: { fromMeters: number; toMeters: number }, index: number) => ({
                  fromMeters: section.fromMeters,
                  toMeters: section.toMeters,
                  effort: 'Easy, walk the steep ramps',
                  ...(index === 0 && { name: 'Opening stretch' }),
                })),
              assumptions: ['Dry trail'],
              openQuestions: ['Poles allowed?'],
              courseId: context.raceCourses[0].courseId,
              startTime: '07:00',
              stations: [
                {
                  name: 'Synthetic hut',
                  distanceMeters: 4000,
                  cutoff: null,
                  stopSeconds: 300,
                  water: true,
                  food: '',
                  dropBag: [],
                  action: 'Refill both bottles',
                },
              ],
              nutrition: {
                targets: {
                  carbohydrateGramsPerHour: 60,
                  fluidMillilitresPerHour: null,
                  sodiumMilligramsPerHour: null,
                },
                schedule: [],
                cues: [],
                daysBefore: '',
                breakfast: '',
                recovery: '',
              },
            },
          },
          {
            action: 'period.create',
            values: {
              name: `Build ${raceId.slice(0, 8)}`,
              role: 'build',
              startDate: daysFromToday(7),
              endDate: daysFromToday(60),
            },
          },
          {
            action: 'workout.create',
            values: {
              title: `Long climb ${raceId.slice(0, 8)}`,
              sport: 'running',
              schedule: { kind: 'independent', date: daysFromToday(10) },
            },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);

    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: 'Review', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
    const racePlanRow = dialog.locator('.proposal-diff[data-type="racePlan"]');
    await expect(racePlanRow.locator('summary')).toContainText('Race plan');
    await expect(racePlanRow.locator('summary')).toContainText(raceTitle);
    await expect(racePlanRow.locator('summary')).toContainText('2 sections');
    await expect(racePlanRow.locator('summary')).toContainText('1 open question');
    await expect(racePlanRow.locator('summary')).toContainText('1 aid station');
    await racePlanRow.locator('summary').first().click();
    await expect(racePlanRow).toContainText('Pacing · Section 1 · Effort');
    await expect(racePlanRow).toContainText('Pacing · Section 1 · Name');
    await expect(racePlanRow).toContainText('Opening stretch');
    await expect(racePlanRow).not.toContainText('Pacing · Section 2 · Name');
    await expect(racePlanRow).toContainText('Open questions · Open question 1');
    await expect(racePlanRow).toContainText('Aid stations · Aid station 1 · Name');
    await expect(racePlanRow).toContainText('60 g per hour');
    await expect(racePlanRow).not.toContainText('Finish cutoff');
    await expect(racePlanRow).not.toContainText('Not set');
    await dialog.getByRole('checkbox').check();
    const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: /^Apply all \d+ changes$/ }).click();
    const applied = await application;
    expect(applied.ok(), await applied.text()).toBe(true);
    auditId = (await applied.json()).id;

    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await expect(page.getByLabel(/^Briefing/)).toHaveValue(
      'Start easy, keep the long climb steady.',
    );
    await expect(page.locator('.race-pacing input').first()).toHaveValue(
      'Easy, walk the steep ramps',
    );
    await page.locator('summary', { hasText: 'Pacing by section' }).click();
    await expect(
      page.locator('.race-pacing').getByText(/^Opening stretch · 0\.0 km–/),
    ).toBeVisible();
    await expect(page.getByText(/changed after this strategy was written/)).toHaveCount(0);
    await page.getByRole('tab', { name: 'Race day', exact: true }).click();
    await expect(page.getByText('Synthetic hut').first()).toBeVisible();
    await expect(page.getByText('Not confirmed').first()).toBeVisible();
    await page.goto('/calendar');
    await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    auditId = undefined;
    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('');
  } finally {
    if (auditId) await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

test('review a drafted race scenario next to the plan, apply it and undo it', async ({
  page,
  request,
  baseURL,
}, info) => {
  const raceId = randomUUID();
  const raceTitle = `Synthetic scenario race ${info.project.name} ${raceId.slice(0, 8)}`;
  const raceDate = daysFromToday(120);
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic race preparation' },
  });
  const pending = await started.json();
  await page.goto(`/agent?connect=${pending.id}`);
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  const ownerCommands = async (commands: unknown[]) => {
    const response = await owner('training/mutate', { idempotencyKey: randomUUID(), commands });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const analysis = async () =>
    (await (await owner('race-analysis/analysis', { raceId })).json()) as {
      revision: number;
      course: { id: string };
    };
  const upload = async (purpose: string, gpx: string, extra: Record<string, unknown>) => {
    const response = await page.request.post('/api/plugins/race-analysis/uploads/track', {
      headers: { Origin: baseURL! },
      multipart: {
        file: { name: 'synthetic.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) },
        metadata: JSON.stringify({
          raceId,
          purpose,
          expectedRevision: (await analysis()).revision,
          idempotencyKey: randomUUID(),
          ...extra,
        }),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  let grantId: string | undefined;
  let auditId: string | undefined;
  try {
    await ownerCommands([
      {
        action: 'event.create',
        values: { id: raceId, title: raceTitle, kind: 'race', date: raceDate },
      },
    ]);
    await upload('course', syntheticGpx(), {});
    for (const reference of courseReferences.slice(0, 3))
      await upload('reference', syntheticGpx(reference), {
        title: reference.title,
        terrain: 3,
        durationSeconds: null,
      });
    const hut = {
      id: randomUUID(),
      name: 'Synthetic hut',
      distanceMeters: 4000,
      cutoff: null,
      stopSeconds: 300,
      water: true,
      food: '',
      dropBag: [],
      action: '',
      source: '',
      verified: true,
    };
    await ownerCommands([
      {
        action: 'racePlan.create',
        values: {
          eventId: raceId,
          courseId: (await analysis()).course.id,
          startTime: '07:00',
          stations: [hut],
        },
      },
    ]);
    await page.reload();
    await raceToPrepareBox(page, raceTitle).check();
    await page.getByRole('checkbox', { name: /^Share race scenarios/ }).check();
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
    grantId = (await (await approval).json()).grant.id;

    const headers = { Authorization: `Bearer ${pending.token}` };
    const { context, contextDigest } = await (
      await request.get('/api/agent/context', { headers })
    ).json();
    const summary = `Compare a hot afternoon on ${raceTitle}`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'raceScenario.create',
            values: {
              eventId: raceId,
              courseId: context.raceCourses[0].courseId,
              name: 'Hot afternoon, longer stops',
              effortPercent: 4,
              weatherPercent: 8,
              weatherNote: 'Heat from noon',
              weatherSource: {
                name: 'Synthetic forecast',
                readAt: new Date(Date.now() - 3600000).toISOString(),
              },
              stops: [{ stationId: hut.id, stopSeconds: 600 }],
            },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);

    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: 'Review', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
    const scenarios = dialog.getByRole('region', { name: 'Race scenarios compared with the plan' });
    const card = scenarios.getByRole('article', { name: 'Hot afternoon, longer stops' });
    await expect(card).toContainText(raceTitle);
    await expect(card).toContainText('Weather from Synthetic forecast, read');
    await expect(card.getByRole('columnheader', { name: /Plan today/ })).toBeVisible();
    await expect(card.getByRole('columnheader', { name: /This draft/ })).toBeVisible();
    await expect(card.getByRole('row', { name: /Expected finish/ })).toContainText('later');
    await expect(card.getByRole('heading', { name: 'Why it changes' })).toBeVisible();
    await expect(card).toContainText('Synthetic hut 10 min');
    await expect(card.getByText('Outdated')).toHaveCount(0);
    await dialog.getByRole('checkbox').check();
    const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: /^Apply all \d+ change/ }).click();
    const applied = await application;
    expect(applied.ok(), await applied.text()).toBe(true);
    auditId = (await applied.json()).id;

    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    await expect(page.getByText('Hot afternoon, longer stops')).not.toHaveCount(0);
    await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    auditId = undefined;
  } finally {
    if (auditId) await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

test('a race connection approved without the lessons box shares no lessons', async ({
  page,
  request,
  baseURL,
}, info) => {
  const raceId = randomUUID();
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic race preparation' },
  });
  const pending = await started.json();
  await signIn(page, 'light');
  await page.goto(`/agent?connect=${pending.id}`);
  await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  let grantId: string | undefined;
  try {
    const created = await owner('training/mutate', {
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'event.create',
          values: {
            id: raceId,
            title: `Synthetic lessons race ${info.project.name} ${raceId.slice(0, 8)}`,
            kind: 'race',
            date: daysFromToday(90),
          },
        },
      ],
    });
    expect(created.ok(), await created.text()).toBe(true);
    await page.reload();
    await expect(
      page.getByRole('checkbox', { name: 'Lessons from past race reviews' }),
    ).toHaveCount(0);
    await raceToPrepareBox(
      page,
      `Synthetic lessons race ${info.project.name} ${raceId.slice(0, 8)}`,
    ).check();
    await expect(
      page.getByRole('checkbox', { name: 'Lessons from past race reviews' }),
    ).not.toBeChecked();
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
    const approved = await (await approval).json();
    grantId = approved.grant.id;
    expect(approved.grant.planning).toMatchObject({ raceIds: [raceId], includeRehearsals: true });
    expect(approved.grant.planning).not.toHaveProperty('includeRaceLessons');
    expect(approved.grant.planning).not.toHaveProperty('allowRaceScenarios');
    const read = await request.get('/api/agent/context', {
      headers: { Authorization: `Bearer ${pending.token}` },
    });
    const { context } = await read.json();
    expect(context).not.toHaveProperty('raceLessons');
    expect(context).not.toHaveProperty('raceScenarios');
  } finally {
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

test('connect an agent to several races, at most five, with the dates running to the last one', async ({
  page,
  request,
  baseURL,
}, info) => {
  const suffix = `${info.project.name} ${randomUUID().slice(0, 8)}`;
  const races = [20, 50, 80, 110, 140, 170].map((days, index) => ({
    id: randomUUID(),
    title: `Synthetic season race ${index + 1} ${suffix}`,
    date: daysFromToday(days),
    priority: (['A', 'B', 'C'] as const)[index % 3],
  }));
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic season preparation' },
  });
  const pending = await started.json();
  await signIn(page, 'light');
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  let grantId: string | undefined;
  try {
    const created = await owner('training/mutate', {
      idempotencyKey: randomUUID(),
      commands: races.map(({ id, title, date, priority }) => ({
        action: 'event.create',
        values: { id, title, kind: 'race', date, priority },
      })),
    });
    expect(created.ok(), await created.text()).toBe(true);
    await page.goto(`/agent?connect=${pending.id}`);
    await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
    const box = (index: number) => raceToPrepareBox(page, races[index]!.title);
    await expect(box(1)).toHaveAccessibleName(/B · Important race/);
    await box(2).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[2]!.date);
    await box(1).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[2]!.date);
    await box(2).uncheck();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[1]!.date);
    await box(2).check();
    for (const index of [0, 3, 4]) await box(index).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[4]!.date);
    await expect(box(5)).toBeDisabled();
    await box(0).uncheck();
    await expect(box(5)).toBeEnabled();
    await box(0).check();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      `Race preparation: ${races
        .slice(0, 5)
        .map((race) => race.title)
        .join(', ')
        .replace(/, ([^,]*)$/, ', and $1')}, with fueling rehearsals`,
    );
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
    const approved = await (await approval).json();
    grantId = approved.grant.id;
    expect(approved.grant.planning.raceIds).toEqual(races.slice(0, 5).map((race) => race.id));
    await expect(page.getByRole('heading', { name: /^Access approved for/ })).toBeVisible();
    await page.getByText('Shared data details').click();
    await expect(
      page.getByText(new RegExp(`^Race preparation for .*${races[4]!.title}`)),
    ).toBeVisible();
    const read = await request.get('/api/agent/context', {
      headers: { Authorization: `Bearer ${pending.token}` },
    });
    const { context } = await read.json();
    expect(context.raceCourses).toEqual(
      races.slice(0, 5).map((race) => ({ eventId: race.id, course: null })),
    );
  } finally {
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

test('connect an agent to several races, at most five, with the dates running to the last one', async ({
  page,
  request,
  baseURL,
}, info) => {
  const suffix = `${info.project.name} ${randomUUID().slice(0, 8)}`;
  const races = [20, 50, 80, 110, 140, 170].map((days, index) => ({
    id: randomUUID(),
    title: `Synthetic season race ${index + 1} ${suffix}`,
    date: daysFromToday(days),
    priority: (['A', 'B', 'C'] as const)[index % 3],
  }));
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic season preparation' },
  });
  const pending = await started.json();
  await signIn(page, 'light');
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  let grantId: string | undefined;
  try {
    const created = await owner('training/mutate', {
      idempotencyKey: randomUUID(),
      commands: races.map(({ id, title, date, priority }) => ({
        action: 'event.create',
        values: { id, title, kind: 'race', date, priority },
      })),
    });
    expect(created.ok(), await created.text()).toBe(true);
    await page.goto(`/agent?connect=${pending.id}`);
    await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
    const box = (index: number) => raceToPrepareBox(page, races[index]!.title);
    await expect(box(1)).toHaveAccessibleName(/B · Important race/);
    await box(2).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[2]!.date);
    await box(1).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[2]!.date);
    await box(2).uncheck();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[1]!.date);
    await box(2).check();
    for (const index of [0, 3, 4]) await box(index).check();
    await expect(page.locator('input[name="to"]')).toHaveValue(races[4]!.date);
    await expect(box(5)).toBeDisabled();
    await box(0).uncheck();
    await expect(box(5)).toBeEnabled();
    await box(0).check();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      `Race preparation: ${races
        .slice(0, 5)
        .map((race) => race.title)
        .join(', ')
        .replace(/, ([^,]*)$/, ', and $1')}, with fueling rehearsals`,
    );
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
    const approved = await (await approval).json();
    grantId = approved.grant.id;
    expect(approved.grant.planning.raceIds).toEqual(races.slice(0, 5).map((race) => race.id));
    await expect(page.getByRole('heading', { name: /^Access approved for/ })).toBeVisible();
    await page.getByText('Shared data details').click();
    await expect(
      page.getByText(new RegExp(`^Race preparation for .*${races[4]!.title}`)),
    ).toBeVisible();
    const read = await request.get('/api/agent/context', {
      headers: { Authorization: `Bearer ${pending.token}` },
    });
    const { context } = await read.json();
    expect(context.raceCourses).toEqual(
      races.slice(0, 5).map((race) => ({ eventId: race.id, course: null })),
    );
  } finally {
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});
