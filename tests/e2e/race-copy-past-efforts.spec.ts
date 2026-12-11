import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { courseReferences, syntheticGpx } from '../fixtures/race-analysis';
import { addReference, addReferences, ownerCommand, setNutrition, signIn } from './race-helpers';

const gel = {
  id: randomUUID(),
  name: 'Citrus gel',
  kind: 'gel',
  carbohydrateGrams: 25,
  fluidMillilitres: null,
  sodiumMilligrams: 50,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'comfortable',
};
const foodPlan = {
  targets: {
    carbohydrateGramsPerHour: 70,
    fluidMillilitresPerHour: null,
    sodiumMilligramsPerHour: null,
  },
  schedule: [{ productId: gel.id, servings: 1, everyMinutes: 30 }],
  cues: [],
  daysBefore: '',
  breakfast: 'Oats and banana',
  recovery: '',
};

const createdRaceIds: string[] = [];
test.afterEach(async ({ page, baseURL }) => {
  for (const id of createdRaceIds.splice(0))
    await ownerCommand(page, baseURL!, { action: 'event.delete', id, expectedRevision: 1 });
});

async function createRace(
  page: Page,
  baseURL: string,
  title: string,
  date: string,
  plan: Record<string, unknown> | null = null,
) {
  const eventId = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id: eventId, title, date, kind: 'race', notes: '' },
  });
  createdRaceIds.push(eventId);
  if (plan)
    await ownerCommand(page, baseURL, { action: 'racePlan.create', values: { eventId, ...plan } });
  return eventId;
}
const effortFile = (index: number) => syntheticGpx({ count: 60, salt: `effort-${index}` });
const analysisOf = async (page: Page, baseURL: string, raceId: string) => {
  const response = await page.request.post('/api/plugins/race-analysis/analysis', {
    headers: { Origin: baseURL },
    data: { raceId },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as {
    revision: number;
    references: { id: string; title: string }[];
  };
};
const openCopyDialog = async (page: Page, raceTitle: string) => {
  await page.getByRole('button', { name: 'Copy from another race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Copy into ${raceTitle}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
};
const copyButton = (page: Page) =>
  page.getByRole('button', { name: 'Copy to this race', exact: true });
const referenceTitles = async (page: Page, raceId: string) => {
  await page.goto(`/races?race=${raceId}&tab=course`);
  await expect(page.getByRole('heading', { name: 'Reference efforts', exact: true })).toBeVisible();
  return page.locator('.race-reference-list .race-reference-title strong').allTextContents();
};

for (const theme of ['light', 'dark']) {
  test(`copy past efforts into a race with no course, then undo it (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const suffix = randomUUID().slice(0, 8);
    const sourceTitle = `Lakeside 10K ${suffix}`;
    const raceTitle = `Valley Trail 30 ${suffix}`;
    const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
    const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
    await addReferences(page, baseURL!, sourceId);
    await page.goto(`/races?race=${raceId}&tab=preparation`);

    const dialog = await openCopyDialog(page, raceTitle);
    await dialog.getByRole('combobox').selectOption(sourceId);
    const food = dialog.getByRole('checkbox', { name: /^Food plan/ });
    const efforts = dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ });
    await expect(food).toBeDisabled();
    await expect(efforts).toBeEnabled();
    await expect(efforts).not.toBeChecked();
    await expect(
      dialog.getByText(
        `3 past efforts. They use the same stored files and count in the estimate of ${raceTitle}.`,
      ),
    ).toBeVisible();
    await expect(copyButton(page)).toBeDisabled();
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);
    await efforts.click();
    await expect(
      dialog.getByText(`Nothing in ${raceTitle} is replaced. You can undo the copy right after.`),
    ).toBeVisible();
    await copyButton(page).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByText(`Copied 3 past efforts from ${sourceTitle}.`, { exact: true }),
    ).toBeVisible();
    expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(3);

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(0);
    expect((await analysisOf(page, baseURL!, sourceId)).references).toHaveLength(3);

    const again = await openCopyDialog(page, raceTitle);
    await again.getByRole('combobox').selectOption(sourceId);
    await again.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
    await copyButton(page).click();
    await expect(
      page.getByText(`Copied 3 past efforts from ${sourceTitle}.`, { exact: true }),
    ).toBeVisible();
    expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(3);
  });
}

test('copy the food plan and the past efforts together, skip a file already there, then undo both', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { products: [gel] });
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07', {
    nutrition: foodPlan,
  });
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  const [alreadyThere] = courseReferences;
  await addReference(page, baseURL!, raceId, 'My name for it', syntheticGpx(alreadyThere!));
  await page.goto(`/races?race=${raceId}&tab=preparation`);

  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await expect(
    dialog.getByText(
      `2 past efforts · 1 already in ${raceTitle}, skipped. They use the same stored files and count in the estimate of ${raceTitle}.`,
    ),
  ).toBeVisible();
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await copyButton(page).click();
  await expect(
    page.getByText(
      `Copied the food plan and 2 past efforts from ${sourceTitle}. 1 already in this race was skipped.`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue('');
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(3);
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await expect(page.locator('.race-reference-list .race-reference-title strong')).toHaveText([
    'Boucle des Sapins',
    'My name for it',
    'Trail des Roches',
  ]);
  await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
  await expect(page.getByText(/^Copied the food plan and 2 past efforts/)).toHaveCount(0);

  const afterReload = await analysisOf(page, baseURL!, raceId);
  const again = await openCopyDialog(page, raceTitle);
  await again.getByRole('combobox').selectOption(sourceId);
  const efforts = again.getByRole('checkbox', { name: /^Past efforts used for the estimate/ });
  await expect(efforts).toBeDisabled();
  await expect(again.getByText(`${raceTitle} already has the same files.`)).toBeVisible();
  await again.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await analysisOf(page, baseURL!, raceId)).revision).toBe(afterReload.revision);
});

test('undo takes the food plan and the past efforts back together', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { products: [gel] });
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07', {
    nutrition: foodPlan,
  });
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await copyButton(page).click();
  await expect(
    page.getByText(`Copied the food plan and 3 past efforts from ${sourceTitle}.`, { exact: true }),
  ).toBeVisible();
  const readPlans = async () =>
    (await (await page.request.get('/api/workspace?from=2027-01-01&to=2027-01-07')).json()).state
      .racePlans as { eventId: string; nutrition: unknown }[];
  expect((await readPlans()).find((plan) => plan.eventId === raceId)?.nutrition).toEqual(foodPlan);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
  expect((await readPlans()).find((plan) => plan.eventId === raceId)).toBeUndefined();
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(0);
  expect(await referenceTitles(page, raceId)).toEqual([]);
});

test('Recent changes offers no Undo for the race plan of a combined copy', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { products: [gel] });
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07', {
    nutrition: foodPlan,
  });
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await copyButton(page).click();
  await expect(
    page.getByText(`Copied the food plan and 3 past efforts from ${sourceTitle}.`, { exact: true }),
  ).toBeVisible();

  await page.goto('/plans');
  await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
  const newestEntry = page
    .getByRole('dialog', { name: 'Recent changes', exact: true })
    .locator('.training-history-entry')
    .first();
  await expect(newestEntry).toContainText('Undo unavailable');
  await expect(newestEntry.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('undo is refused after a copied effort was edited, and nothing is undone', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await copyButton(page).click();
  const notice = page.getByText(`Copied 3 past efforts from ${sourceTitle}.`, { exact: true });
  await expect(notice).toBeVisible();

  const copied = await analysisOf(page, baseURL!, raceId);
  const response = await page.request.post('/api/plugins/race-analysis/reference-remove', {
    headers: { Origin: baseURL! },
    data: {
      raceId,
      expectedRevision: copied.revision,
      idempotencyKey: randomUUID(),
      id: copied.references[0]!.id,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.error-message')).toContainText('No records were changed.');
  await expect(notice).toBeVisible();
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(2);
});

test('keeps the copied efforts when the source race is deleted afterwards', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await copyButton(page).click();
  await expect(
    page.getByText(`Copied 3 past efforts from ${sourceTitle}.`, { exact: true }),
  ).toBeVisible();

  await ownerCommand(page, baseURL!, { action: 'event.delete', id: sourceId, expectedRevision: 1 });
  createdRaceIds.splice(createdRaceIds.indexOf(sourceId), 1);
  expect(await referenceTitles(page, raceId)).toHaveLength(3);
  await expect(page.getByText('Actual moving').first()).toBeVisible();
});

test('refuses a copy past 20 efforts before it starts, and offers a race with efforts and no plan', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  for (let index = 0; index < 3; index++)
    await addReference(page, baseURL!, sourceId, `Source effort ${index}`, effortFile(index));
  for (let index = 10; index < 28; index++)
    await addReference(page, baseURL!, raceId, `Own effort ${index}`, effortFile(index));
  await page.goto(`/races?race=${raceId}&tab=preparation`);

  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await expect(
    dialog.getByText(
      `${raceTitle} has 18 of 20 past efforts. Copying 3 more would pass the limit: remove some first.`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }),
  ).toBeDisabled();
  await expect(copyButton(page)).toBeDisabled();
});

test('a copy built before the efforts of the race changed elsewhere keeps the dialog open, then shows the new counts after reloading', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await expect(dialog.getByText(/^3 past efforts\./)).toBeVisible();
  await addReference(
    page,
    baseURL!,
    raceId,
    'Same file as one of the source',
    syntheticGpx(courseReferences[0]!),
  );

  await copyButton(page).click();
  await expect(dialog.locator('.error-message')).toBeVisible();
  await expect(page.getByText(/^Copied 3 past efforts/)).toHaveCount(0);
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(1);

  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(
    dialog.getByText('Saved data reloaded. Review it before saving again.'),
  ).toBeVisible();
  await expect(dialog.getByText(/^2 past efforts · 1 already in .*, skipped\./)).toBeVisible();
  await copyButton(page).click();
  await expect(
    page.getByText(
      `Copied 2 past efforts from ${sourceTitle}. 1 already in this race was skipped.`,
      { exact: true },
    ),
  ).toBeVisible();
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(3);
});

test('a copy built before the efforts of the source race changed keeps the dialog open, then copies the new set after reloading', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRace(page, baseURL!, sourceTitle, '2027-03-07');
  const raceId = await createRace(page, baseURL!, raceTitle, '2027-04-04');
  await addReferences(page, baseURL!, sourceId);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Past efforts used for the estimate/ }).click();
  await expect(dialog.getByText(/^3 past efforts\./)).toBeVisible();
  await addReference(page, baseURL!, sourceId, 'Added to the source', effortFile(1));

  await copyButton(page).click();
  await expect(dialog.locator('.error-message')).toBeVisible();
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(0);

  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(dialog.getByText(/^4 past efforts\./)).toBeVisible();
  await copyButton(page).click();
  await expect(
    page.getByText(`Copied 4 past efforts from ${sourceTitle}.`, { exact: true }),
  ).toBeVisible();
  expect((await analysisOf(page, baseURL!, raceId)).references).toHaveLength(4);
});
