import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import { ownerCommand, setNutrition, signIn, uploadCourse } from './race-helpers';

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
const foodPlan = (breakfast: string, carbohydrateGramsPerHour: number) => ({
  targets: {
    carbohydrateGramsPerHour,
    fluidMillilitresPerHour: null,
    sodiumMilligramsPerHour: null,
  },
  schedule: [{ productId: gel.id, servings: 1, everyMinutes: 30 }],
  cues: [{ when: 'Long climbs', text: 'Eat on the gentler approach' }],
  daysBefore: '',
  breakfast,
  recovery: '',
});
const sourceBriefing = {
  briefing: 'Start easy, push after the pass.',
  assumptions: ['Dry trail'],
  openQuestions: ['Poles?'],
};

const createdRaceIds: string[] = [];
test.afterEach(async ({ page, baseURL }) => {
  for (const id of createdRaceIds.splice(0))
    await ownerCommand(page, baseURL!, { action: 'event.delete', id, expectedRevision: 1 });
});

async function createRaceWithPlan(
  page: Page,
  baseURL: string,
  title: string,
  date: string,
  plan: Record<string, unknown> | null,
) {
  const eventId = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id: eventId, title, date, kind: 'race', notes: '' },
  });
  createdRaceIds.push(eventId);
  if (plan)
    await ownerCommand(page, baseURL, {
      action: 'racePlan.create',
      values: { eventId, ...plan },
    });
  return eventId;
}
async function savedRacePlan(page: Page, eventId: string) {
  const response = await page.request.get('/api/workspace?from=2027-01-01&to=2027-01-07');
  const { racePlans } = (await response.json()).state;
  return racePlans.find((racePlan: { eventId: string }) => racePlan.eventId === eventId);
}
const openCopyDialog = async (page: Page, raceTitle: string) => {
  await page.getByRole('button', { name: 'Copy from another race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Copy into ${raceTitle}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
};
const copyButton = (page: Page) =>
  page.getByRole('button', { name: 'Copy to this race', exact: true });

for (const theme of ['light', 'dark']) {
  test(`copy a food plan into a race with no plan, then undo it (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    await setNutrition(page, baseURL!, { products: [gel] });
    const suffix = randomUUID().slice(0, 8);
    const nearTitle = `Lakeside 10K ${suffix}`;
    const farTitle = `Ridge Sky 25 ${suffix}`;
    const raceTitle = `Valley Trail 30 ${suffix}`;
    const nearId = await createRaceWithPlan(page, baseURL!, nearTitle, '2027-03-07', {
      target: 'Under an hour',
      ...sourceBriefing,
      nutrition: foodPlan('Oats and banana', 70),
    });
    const farId = await createRaceWithPlan(page, baseURL!, farTitle, '2028-09-10', {
      briefing: 'Far briefing.',
    });
    const raceId = await createRaceWithPlan(page, baseURL!, raceTitle, '2027-04-04', null);
    await page.goto(`/races?race=${raceId}&tab=preparation`);

    const dialog = await openCopyDialog(page, raceTitle);
    const sources = dialog.getByRole('combobox');
    const offered = await sources.locator('option').allTextContents();
    expect(offered.findIndex((text) => text.startsWith(nearTitle))).toBeGreaterThanOrEqual(0);
    expect(offered.findIndex((text) => text.startsWith(nearTitle))).toBeLessThan(
      offered.findIndex((text) => text.startsWith(farTitle)),
    );
    expect(offered.filter((text) => text.startsWith(raceTitle))).toHaveLength(0);

    await sources.selectOption(farId);
    const food = dialog.getByRole('checkbox', { name: /^Food plan/ });
    const briefing = dialog.getByRole('checkbox', { name: /^Briefing, assumptions/ });
    await expect(food).toBeDisabled();
    await expect(food).not.toBeChecked();
    await expect(dialog.getByText('This race has no food plan.', { exact: true })).toBeVisible();
    await expect(copyButton(page)).toBeDisabled();
    await briefing.click();
    await expect(copyButton(page)).toBeEnabled();

    await sources.selectOption(nearId);
    await expect(food).toBeEnabled();
    await expect(food).toBeChecked();
    await expect(briefing).not.toBeChecked();
    await expect(
      dialog.getByText('1 hourly target · 1 schedule row · 1 cue · notes for breakfast'),
    ).toBeVisible();
    await expect(
      dialog.getByText(`Nothing in ${raceTitle} is replaced. You can undo the copy right after.`),
    ).toBeVisible();
    await expect(dialog.getByText(/already has a/)).toHaveCount(0);

    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize(viewport);

    await copyButton(page).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByText(`Copied the food plan from ${nearTitle}.`, { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel('Target', { exact: true })).toHaveValue('');
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('');
    const copied = await savedRacePlan(page, raceId);
    expect(copied.nutrition).toEqual(foodPlan('Oats and banana', 70));
    expect(copied.target).toBe('');
    expect(copied.briefing).toBe('');

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    expect(await savedRacePlan(page, raceId)).toBeUndefined();
  });

  test(`copy the food plan and the briefing over a plan, then undo it (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    await setNutrition(page, baseURL!, { products: [gel] });
    const suffix = randomUUID().slice(0, 8);
    const sourceTitle = `Lakeside 10K ${suffix}`;
    const raceTitle = `Valley Trail 30 ${suffix}`;
    const sourceId = await createRaceWithPlan(page, baseURL!, sourceTitle, '2027-03-07', {
      target: 'Under an hour',
      ...sourceBriefing,
      nutrition: foodPlan('Oats and banana', 70),
    });
    const raceId = await createRaceWithPlan(page, baseURL!, raceTitle, '2027-04-04', {
      target: 'Finish comfortably',
      briefing: 'My briefing',
      nutrition: foodPlan('My oats', 50),
    });
    await page.goto(`/races?race=${raceId}&tab=preparation`);

    const dialog = await openCopyDialog(page, raceTitle);
    await dialog.getByRole('combobox').selectOption(sourceId);
    await expect(
      dialog.getByText(`${raceTitle} already has a food plan`, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText('Copying replaces what is written there. Undo brings it back.'),
    ).toBeVisible();
    await dialog.getByRole('checkbox', { name: /^Briefing, assumptions/ }).click();
    await expect(
      dialog.getByText(`${raceTitle} already has a food plan and a briefing`, { exact: true }),
    ).toBeVisible();
    await copyButton(page).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByText(`Copied the food plan and the briefing from ${sourceTitle}.`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Finish comfortably');
    await expect(page.getByLabel(/^Briefing/)).toHaveValue(sourceBriefing.briefing);
    const copied = await savedRacePlan(page, raceId);
    expect(copied.nutrition).toEqual(foodPlan('Oats and banana', 70));
    expect([copied.briefing, copied.assumptions, copied.openQuestions, copied.target]).toEqual([
      sourceBriefing.briefing,
      sourceBriefing.assumptions,
      sourceBriefing.openQuestions,
      'Finish comfortably',
    ]);

    const again = await openCopyDialog(page, raceTitle);
    await again.getByRole('combobox').selectOption(sourceId);
    await again.getByRole('checkbox', { name: /^Briefing, assumptions/ }).click();
    await expect(
      again.getByText(`${raceTitle} already has what you chose to copy.`, { exact: true }),
    ).toBeVisible();
    await expect(copyButton(page)).toBeDisabled();
    await again.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('My briefing');
    const restored = await savedRacePlan(page, raceId);
    expect(restored.nutrition).toEqual(foodPlan('My oats', 50));
    expect([restored.briefing, restored.assumptions, restored.target]).toEqual([
      'My briefing',
      [],
      'Finish comfortably',
    ]);
  });
}

test('copy waits for unsaved changes on Preparation', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRaceWithPlan(
    page,
    baseURL!,
    `Valley Trail 30 ${randomUUID().slice(0, 8)}`,
    '2027-04-04',
    null,
  );
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const copy = page.getByRole('button', { name: 'Copy from another race', exact: true });
  await expect(copy).toBeEnabled();
  await page.getByLabel('Target', { exact: true }).fill('Finish comfortably');
  await expect(copy).toBeDisabled();
  await page.getByRole('button', { name: 'Save preparation', exact: true }).click();
  await expect(page.getByText('Preparation saved.', { exact: true })).toBeVisible();
  await expect(copy).toBeEnabled();
});

test('says there is nothing to copy when no other race has a plan', async ({ page, baseURL }) => {
  await page.route('**/api/plugins/race-analysis/past-efforts-to-copy', (route) =>
    route.fulfill({ json: { revision: 0, pastEffortsInRace: 0, sources: [] } }),
  );
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const workspace = await response.json();
    await route.fulfill({
      response,
      json: { ...workspace, state: { ...workspace.state, racePlans: [] } },
    });
  });
  await signIn(page, 'light');
  const raceTitle = `Valley Trail 30 ${randomUUID().slice(0, 8)}`;
  const raceId = await createRaceWithPlan(page, baseURL!, raceTitle, '2027-04-04', null);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await expect(dialog.getByText('Nothing to copy yet', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await expect(copyButton(page)).toBeDisabled();
});

async function copyFoodPlanIntoRaceWithNoPlan(page: Page, baseURL: string) {
  await signIn(page, 'light');
  await setNutrition(page, baseURL, { products: [gel] });
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRaceWithPlan(page, baseURL, sourceTitle, '2027-03-07', {
    nutrition: foodPlan('Oats and banana', 70),
  });
  const raceId = await createRaceWithPlan(page, baseURL, raceTitle, '2027-04-04', null);
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await copyButton(page).click();
  const copiedNotice = page.getByText(`Copied the food plan from ${sourceTitle}.`, { exact: true });
  await expect(copiedNotice).toBeVisible();
  return { raceId, copiedNotice };
}

test('undo is refused after the plan was edited since the copy', async ({ page, baseURL }) => {
  const { raceId, copiedNotice } = await copyFoodPlanIntoRaceWithNoPlan(page, baseURL!);
  const copied = await savedRacePlan(page, raceId);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: copied.id,
    expectedRevision: copied.revision,
    values: { target: 'Changed elsewhere' },
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.error-message')).toContainText('No records were changed.');
  await expect(copiedNotice).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  const afterRefusedUndo = await savedRacePlan(page, raceId);
  expect(afterRefusedUndo.nutrition).toEqual(foodPlan('Oats and banana', 70));
  expect(afterRefusedUndo.target).toBe('Changed elsewhere');
});

test('undo waits for unsaved changes and saving removes the notice', async ({ page, baseURL }) => {
  const { copiedNotice } = await copyFoodPlanIntoRaceWithNoPlan(page, baseURL!);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  await page.getByLabel('Target', { exact: true }).fill('Finish comfortably');
  await expect(undo).toBeDisabled();
  await page.getByRole('button', { name: 'Save preparation', exact: true }).click();
  await expect(page.getByText('Preparation saved.', { exact: true })).toBeVisible();
  await expect(copiedNotice).toHaveCount(0);
  await expect(undo).toHaveCount(0);
});

test('a copy over a plan changed elsewhere keeps the window open', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  await setNutrition(page, baseURL!, { products: [gel] });
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRaceWithPlan(page, baseURL!, sourceTitle, '2027-03-07', {
    nutrition: foodPlan('Oats and banana', 70),
  });
  const raceId = await createRaceWithPlan(page, baseURL!, raceTitle, '2027-04-04', {
    nutrition: foodPlan('My oats', 50),
  });
  await page.goto(`/races?race=${raceId}&tab=preparation`);
  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  const loaded = await savedRacePlan(page, raceId);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: loaded.id,
    expectedRevision: loaded.revision,
    values: { target: 'Changed elsewhere' },
  });
  await copyButton(page).click();
  await expect(dialog.locator('.error-message')).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Reload saved data', exact: true }),
  ).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(page.getByText(/^Copied the food plan/)).toHaveCount(0);
  expect((await savedRacePlan(page, raceId)).nutrition).toEqual(foodPlan('My oats', 50));
});

const briefingBeforeTheCourse = 'Written before the course existed';

async function copyBriefingIntoPlanWrittenForAnotherCourse(page: Page, baseURL: string) {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const sourceTitle = `Lakeside 10K ${suffix}`;
  const raceTitle = `Valley Trail 30 ${suffix}`;
  const sourceId = await createRaceWithPlan(page, baseURL, sourceTitle, '2027-03-07', {
    ...sourceBriefing,
  });
  const raceId = await createRaceWithPlan(page, baseURL, raceTitle, '2027-04-04', {
    briefing: briefingBeforeTheCourse,
  });
  await page.goto(`/races?race=${raceId}&tab=course`);
  await uploadCourse(page, syntheticGpx({ km: 30, salt: suffix }));
  await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
  const review = page.getByText(/changed after this strategy was written/);
  await expect(review).toBeVisible();

  const dialog = await openCopyDialog(page, raceTitle);
  await dialog.getByRole('combobox').selectOption(sourceId);
  await dialog.getByRole('checkbox', { name: /^Briefing, assumptions/ }).click();
  await copyButton(page).click();
  await expect(
    page.getByText(`Copied the briefing from ${sourceTitle}.`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue(sourceBriefing.briefing);
  await expect(review).toBeVisible();
  return { raceId, review };
}

test('a copied briefing keeps the review warning of a plan written for another course', async ({
  page,
  baseURL,
}) => {
  const { raceId } = await copyBriefingIntoPlanWrittenForAnotherCourse(page, baseURL!);
  const copied = await savedRacePlan(page, raceId);
  expect(copied.briefing).toBe(sourceBriefing.briefing);
  expect(copied.writtenFor.courseId).toBeNull();
});

test('Mark as reviewed, the other tabs and the race selector wait while Undo runs, then Undo restores the plan and its warning', async ({
  page,
  baseURL,
}) => {
  const { raceId, review } = await copyBriefingIntoPlanWrittenForAnotherCourse(page, baseURL!);
  let finishUndo!: () => void;
  const undoMayFinish = new Promise<void>((resolve) => {
    finishUndo = resolve;
  });
  await page.route('**/api/plugins/training/undo', async (route) => {
    await undoMayFinish;
    await route.continue();
  });
  const markAsReviewed = page.getByRole('button', { name: 'Mark as reviewed', exact: true });
  await expect(markAsReviewed).toBeEnabled();
  const otherTabs = ['Nutrition', 'Race day', 'Race card'].map((name) =>
    page.getByRole('tab', { name, exact: true }),
  );
  const raceSelector = page.getByRole('combobox', { name: 'Race', exact: true });
  const addRace = page.getByRole('button', { name: 'Add a race', exact: true });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(markAsReviewed).toBeDisabled();
  for (const tab of otherTabs) await expect(tab).toBeDisabled();
  await expect(raceSelector).toBeDisabled();
  await expect(addRace).toBeDisabled();
  await expect(
    page.getByRole('list', { name: 'Races of the season' }).getByRole('button').first(),
  ).toBeDisabled();

  finishUndo();
  await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
  await expect(page.getByLabel(/^Briefing/)).toHaveValue(briefingBeforeTheCourse);
  await expect(review).toBeVisible();
  await expect(markAsReviewed).toBeEnabled();
  for (const tab of otherTabs) await expect(tab).toBeEnabled();
  await expect(raceSelector).toBeEnabled();
  await expect(addRace).toBeEnabled();
  await otherTabs[0]!.click();
  await expect(
    page.getByRole('status').getByText('This plan needs review', { exact: true }),
  ).toBeVisible();
  await expect(markAsReviewed).toBeEnabled();
  const restored = await savedRacePlan(page, raceId);
  expect(restored.briefing).toBe(briefingBeforeTheCourse);
  expect(restored.writtenFor.courseId).toBeNull();
});

test('the form and the buttons wait while Undo runs', async ({ page, baseURL }) => {
  const { raceId } = await copyFoodPlanIntoRaceWithNoPlan(page, baseURL!);
  let finishUndo!: () => void;
  const undoMayFinish = new Promise<void>((resolve) => {
    finishUndo = resolve;
  });
  await page.route('**/api/plugins/training/undo', async (route) => {
    await undoMayFinish;
    await route.continue();
  });
  const target = page.getByLabel('Target', { exact: true });
  const save = page.getByRole('button', { name: 'Save preparation', exact: true });
  const copy = page.getByRole('button', { name: 'Copy from another race', exact: true });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(target).toHaveAttribute('readonly', '');
  await expect(save).toBeDisabled();
  await expect(copy).toBeDisabled();

  finishUndo();
  await expect(page.getByText('Copy undone.', { exact: true })).toBeVisible();
  await expect(target).not.toHaveAttribute('readonly');
  await expect(save).toBeEnabled();
  await expect(copy).toBeEnabled();
  expect(await savedRacePlan(page, raceId)).toBeUndefined();
});
