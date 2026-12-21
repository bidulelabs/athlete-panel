import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { raceToPrepareBox, setNutrition, signIn } from './race-helpers';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Synthetic E2E_PASSWORD required.');

const daysFromToday = (days: number) =>
  new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const nutritionBox = (page: Page) =>
  page.getByRole('checkbox', { name: /Allow proposals to add or change nutrition settings/ });
const product = (name: string, values: object = {}) => ({
  id: randomUUID(),
  name,
  kind: 'gel',
  carbohydrateGrams: 30,
  fluidMillilitres: null,
  sodiumMilligrams: 50,
  caffeineMilligrams: 0,
  source: 'label',
  tolerance: 'comfortable',
  ...values,
});
const racePlanNaming = (raceId: string, productId: string) => ({
  action: 'racePlan.create',
  values: {
    eventId: raceId,
    briefing: 'Eat early.',
    pacing: [],
    courseId: null,
    nutrition: {
      targets: {
        carbohydrateGramsPerHour: 60,
        fluidMillilitresPerHour: null,
        sodiumMilligramsPerHour: null,
      },
      schedule: [{ productId, servings: 1, everyMinutes: 30 }],
      cues: [],
      daysBefore: '',
      breakfast: '',
      recovery: '',
    },
  },
});

async function approveRaceConnection(
  page: Page,
  pending: { id: string; code: string },
  baseURL: string,
  race: { id: string; title: string },
  allowNutrition: boolean,
) {
  await signIn(page, 'light');
  const created = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: baseURL },
    data: {
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'event.create',
          values: { id: race.id, title: race.title, kind: 'race', date: daysFromToday(90) },
        },
      ],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto(`/agent?connect=${pending.id}`);
  await expect(page.getByLabel('Approval code', { exact: true })).toBeVisible();
  const summary = page.getByRole('region', { name: 'Access summary' });
  await page.getByRole('radio', { name: /^Plan/ }).check();
  await expect(nutritionBox(page)).toHaveCount(0);
  await expect(summary).toContainText('Change nutrition settings: not permitted');
  await page.getByText('Prepare a race', { exact: true }).click();
  await raceToPrepareBox(page, race.title).check();
  await page.getByText('Advanced race options', { exact: true }).click();
  await expect(nutritionBox(page)).not.toBeChecked();
  await expect(summary).toContainText('Change nutrition settings: not permitted');
  if (allowNutrition) {
    await nutritionBox(page).check();
    await expect(summary).toContainText(
      'Change nutrition settings: permitted, to add or change products, carry capacity, preferences and the hourly amounts you take and aim for (never to remove a product)',
    );
  }
  await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
  const approval = page.waitForResponse((r) =>
    r.url().endsWith('/agent-bridge/approve-connection'),
  );
  await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
  return (await (await approval).json()).grant;
}

test('a race connection approved without the nutrition box cannot change nutrition', async ({
  page,
  request,
  baseURL,
}, info) => {
  const race = {
    id: randomUUID(),
    title: `Synthetic nutrition race ${info.project.name} ${randomUUID().slice(0, 8)}`,
  };
  const pending = await (
    await request.post('/api/agent/connect', { data: { label: 'Synthetic nutrition' } })
  ).json();
  const headers = { Authorization: `Bearer ${pending.token}` };
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  let grantId: string | undefined;
  try {
    const grant = await approveRaceConnection(page, pending, baseURL!, race, false);
    grantId = grant.id;
    expect(grant.planning).toMatchObject({ raceIds: [race.id] });
    expect(grant.planning).not.toHaveProperty('allowNutritionChanges');
    await expect(page.getByRole('heading', { name: /^Access approved for/ })).toBeVisible();
    await page.getByText('Shared data details').click();
    await expect(page.getByText('Change nutrition settings: not permitted.')).toBeVisible();

    await setNutrition(page, baseURL!, { products: [product('Synthetic gel')] });
    const { context, contextDigest } = await (
      await request.get('/api/agent/context', { headers })
    ).json();
    const refused = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary: 'Change the carry capacity',
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'nutrition.update',
            expectedRevision: context.profile.revision,
            values: { carryCapacityMillilitres: 1500 },
          },
        ],
      },
    });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error.message).toContain(
      'This grant does not allow nutrition changes',
    );
  } finally {
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else
      await request.post('/api/agent/connect-cancel', {
        headers,
        data: {},
      });
  }
});

test('approve nutrition changes, review the rows beside the race plan, apply and undo', async ({
  page,
  request,
  baseURL,
}, info) => {
  const race = { id: randomUUID(), title: '' };
  const suffix = `${info.project.name} ${race.id.slice(0, 8)}`;
  race.title = `Synthetic nutrition race ${suffix}`;
  const gel = product(`Synthetic citrus gel ${suffix}`);
  const bar = product(`Synthetic rice bar ${suffix}`, {
    kind: 'food',
    carbohydrateGrams: 25,
    sodiumMilligrams: null,
    caffeineMilligrams: null,
    source: 'estimate',
    tolerance: 'untested',
  });
  const pending = await (
    await request.post('/api/agent/connect', { data: { label: 'Synthetic nutrition' } })
  ).json();
  const headers = { Authorization: `Bearer ${pending.token}` };
  const owner = (path: string, data: unknown) =>
    page.request.post(`/api/plugins/${path}`, { headers: { Origin: baseURL! }, data });
  let grantId: string | undefined;
  let auditId: string | undefined;
  try {
    const grant = await approveRaceConnection(page, pending, baseURL!, race, true);
    grantId = grant.id;
    expect(grant.planning).toMatchObject({ raceIds: [race.id], allowNutritionChanges: true });
    await page.getByText('Shared data details').click();
    await expect(
      page.getByText(/^Change nutrition settings: permitted, to add or change products/),
    ).toBeVisible();

    await setNutrition(page, baseURL!, {
      products: [gel],
      carryCapacityMillilitres: 1000,
      preferences: 'Vegan.',
    });
    const { context, contextDigest } = await (
      await request.get('/api/agent/context', { headers })
    ).json();
    expect(context.profile.nutrition.products.map((saved: { id: string }) => saved.id)).toEqual([
      gel.id,
    ]);
    const summary = `Nutrition for ${race.title}`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'nutrition.update',
            expectedRevision: context.profile.revision,
            values: {
              products: [{ ...gel, carbohydrateGrams: 35 }, bar],
              carryCapacityMillilitres: 1500,
              goalPerHour: { carbohydrateGrams: 70, fluidMillilitres: 600, sodiumMilligrams: null },
            },
          },
          racePlanNaming(race.id, bar.id),
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    const unchanged = await (
      await page.request.get('/api/workspace?from=2030-01-01&to=2030-01-07')
    ).json();
    expect(unchanged.state.profile.nutrition.products).toHaveLength(1);

    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
    await expect(
      dialog.getByRole('region', { name: 'Race plan · Nutrition settings' }),
    ).toBeVisible();
    const nutritionRow = dialog.locator('.proposal-diff[data-type="profile"]');
    await expect(nutritionRow.locator('summary')).toContainText('Nutrition settings');
    await expect(nutritionRow.locator('.proposal-action')).toHaveText('Update');
    await nutritionRow.locator('summary').first().click();
    const fields = nutritionRow.locator('.review-fields');
    const cellsOf = (field: string) =>
      fields.getByRole('row').filter({ hasText: field }).getByRole('cell');
    const endingWith = (text: string) =>
      new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    await expect(cellsOf(`Product 1 (${gel.name}) · Carbohydrate`)).toHaveText([
      endingWith('30 g'),
      endingWith('35 g'),
    ]);
    const newProduct = cellsOf(`Product 2 (${bar.name})`);
    await expect(newProduct).toHaveCount(2);
    await expect(newProduct.first()).toHaveText(endingWith('Not present'));
    await expect(newProduct.last()).toContainText('Food');
    await expect(
      fields.getByRole('row').filter({ hasText: `Product 2 (${bar.name}) · ` }),
    ).toHaveCount(0);
    const newProductFields = newProduct.last().locator('.review-item-fields');
    await expect(newProductFields.getByText('Tolerance')).toBeHidden();
    await newProductFields.getByText('Show fields').click();
    await expect(newProductFields.getByText('Tolerance')).toBeVisible();
    await expect(cellsOf('Carry capacity')).toHaveText([
      endingWith('1000 ml'),
      endingWith('1500 ml'),
    ]);
    await expect(cellsOf('Goal per hour · Carbohydrate')).toHaveText([
      endingWith('Not present'),
      endingWith('70 g per hour'),
    ]);
    await expect(fields).not.toContainText('Preferences');
    await expect(fields).not.toContainText(bar.id);

    const racePlanRow = dialog.locator('.proposal-diff[data-type="racePlan"]');
    await racePlanRow.locator('summary').first().click();
    await expect(racePlanRow).toContainText(bar.name);
    await expect(racePlanRow).not.toContainText('Product no longer in your profile');

    await dialog.getByRole('checkbox').check();
    const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: /^Apply all \d+ changes$/ }).click();
    const applied = await application;
    expect(applied.ok(), await applied.text()).toBe(true);
    auditId = (await applied.json()).id;

    await page.goto('/settings?tab=profile');
    await page.getByRole('tab', { name: 'Nutrition', exact: true }).click();
    await expect(page.getByRole('row', { name: new RegExp(bar.name) })).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(gel.name) })).toContainText('35 g');
    await expect(page.getByLabel('Carry capacity · ml')).toHaveValue('1500');
    await expect(page.getByLabel('Carbohydrate · g per hour').nth(1)).toHaveValue('70');

    await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    auditId = undefined;
    await page.reload();
    await page.getByRole('tab', { name: 'Nutrition', exact: true }).click();
    await expect(page.getByRole('row', { name: new RegExp(bar.name) })).toHaveCount(0);
    await expect(page.getByLabel('Carry capacity · ml')).toHaveValue('1000');
  } finally {
    if (auditId) await owner('agent-bridge/undo', { id: auditId, idempotencyKey: randomUUID() });
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    else await request.post('/api/agent/connect-cancel', { headers, data: {} });
  }
});
