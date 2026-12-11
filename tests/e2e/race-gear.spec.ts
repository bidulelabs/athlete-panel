import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { createRace, ownerCommand, signIn } from './race-helpers';

const openRaceDay = (page: Page) =>
  page.getByRole('tab', { name: 'Race day', exact: true }).click();
const openRaceCard = (page: Page) =>
  page.getByRole('tab', { name: 'Race card', exact: true }).click();
const gearItem = (name: string, values = {}) => ({
  id: randomUUID(),
  name,
  where: '',
  mandatory: false,
  packed: false,
  ...values,
});
const gearRowNamed = (page: Page, name: string) =>
  page.locator('.race-gear-list li').filter({ hasText: name });
const hostileName = '<img src=x onerror=alert(1)> poles';

async function fillGearRow(
  page: Page,
  position: number,
  item: { name: string; where?: string; mandatory?: boolean },
) {
  const row = page.getByRole('dialog').getByRole('group', { name: `Gear item ${position}` });
  await row.getByLabel('Item', { exact: true }).fill(item.name);
  if (item.where) await row.getByLabel('Where', { exact: true }).fill(item.where);
  if (item.mandatory) await row.getByLabel('Mandatory', { exact: true }).check();
}

async function seedRaceWithGear(page: Page, baseURL: string, gear: Record<string, unknown>[]) {
  const raceId = await createRace(page, baseURL);
  const racePlanId = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'racePlan.create',
    values: { id: racePlanId, eventId: raceId, target: 'Finish comfortably', gear },
  });
  await page.goto(`/races?race=${raceId}`);
  await openRaceDay(page);
  return { raceId, racePlanId };
}

for (const theme of ['light', 'dark']) {
  test(`lists the gear of a race, ticks it and reads it on the race card and in the offline copy (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await openRaceDay(page);
    await expect(page.getByRole('heading', { name: 'No gear yet' })).toBeVisible();
    await page.getByRole('button', { name: 'Add the first item', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit gear' });
    await dialog.getByRole('button', { name: 'Add gear item', exact: true }).click();
    await fillGearRow(page, 1, { name: 'Waterproof jacket', where: 'On me', mandatory: true });
    await dialog.getByRole('button', { name: 'Add gear item', exact: true }).click();
    await fillGearRow(page, 2, { name: 'Spare headlamp', where: 'Drop bag' });
    await dialog.getByRole('button', { name: 'Add gear item', exact: true }).click();
    await fillGearRow(page, 3, { name: hostileName });
    await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByText('0 of 3 packed · 1 mandatory not packed')).toBeVisible();
    await expect(gearRowNamed(page, 'Waterproof jacket')).toContainText('Mandatory');
    await expect(gearRowNamed(page, 'Waterproof jacket')).toContainText('On me');
    await expect(gearRowNamed(page, 'Spare headlamp')).toContainText('Drop bag');
    await expect(gearRowNamed(page, 'Spare headlamp')).not.toContainText('Mandatory');

    const jacketBox = page.getByRole('checkbox', { name: 'Waterproof jacket' });
    await jacketBox.click();
    await expect(jacketBox).toBeChecked();
    await expect(page.getByText('1 of 3 packed', { exact: true })).toBeVisible();
    await page.reload();
    await openRaceDay(page);
    await expect(page.getByRole('checkbox', { name: 'Waterproof jacket' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Spare headlamp' })).not.toBeChecked();
    await expect(page.getByText('1 of 3 packed', { exact: true })).toBeVisible();

    await openRaceCard(page);
    await expect(page.getByRole('heading', { name: 'Gear', exact: true })).toBeVisible();
    const cardJacket = page.locator('.race-card-gear li').filter({ hasText: 'Waterproof jacket' });
    await expect(cardJacket).toContainText('✓');
    await expect(cardJacket).toContainText('Mandatory');
    await expect(cardJacket).toContainText('On me');
    const cardHeadlamp = page.locator('.race-card-gear li').filter({ hasText: 'Spare headlamp' });
    await expect(cardHeadlamp).not.toContainText('✓');
    await expect(cardHeadlamp).toContainText('Drop bag');
    await expect(page.locator('.race-card-gear li').filter({ hasText: hostileName })).toHaveCount(
      1,
    );

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download offline copy', exact: true }).click(),
    ]);
    const html = await readFile((await download.path())!, 'utf8');
    expect(html).toContain('Waterproof jacket');
    expect(html).toContain('Drop bag');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; poles');
    expect(html).not.toContain(hostileName);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<[^>]*\b(?:src|href)\s*=/i);
    const offline = await page.context().newPage();
    await offline.setViewportSize({ width: 320, height: 900 });
    await offline.setContent(html);
    await expect(offline.locator('.gear li')).toHaveCount(3);
    expect(await offline.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await offline.close();
  });
}

test('keeps the ticks when the gear is edited and sends nothing when nothing changed', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const jacket = gearItem('Waterproof jacket', { where: 'On me', mandatory: true, packed: true });
  const headlamp = gearItem('Spare headlamp', { where: 'Drop bag' });
  const poles = gearItem('Poles', { where: 'Bag' });
  await seedRaceWithGear(page, baseURL!, [jacket, headlamp, poles]);
  const mutationUrls: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/plugins/training/mutate'))
      mutationUrls.push(request.url());
  });
  await page.getByRole('button', { name: 'Edit gear', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit gear' });
  await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(mutationUrls).toEqual([]);

  await page.getByRole('button', { name: 'Edit gear', exact: true }).click();
  await fillGearRow(page, 2, { name: 'Headlamp and batteries', where: 'Drop bag' });
  await dialog.getByRole('button', { name: 'Remove gear item 3', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.race-gear-list li')).toHaveCount(2);
  await expect(gearRowNamed(page, 'Poles')).toHaveCount(0);
  await expect(gearRowNamed(page, 'Headlamp and batteries')).toContainText('Drop bag');
  await expect(page.getByRole('checkbox', { name: 'Waterproof jacket' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Headlamp and batteries' })).not.toBeChecked();
  await expect(page.getByText('1 of 2 packed', { exact: true })).toBeVisible();
  expect(mutationUrls).toHaveLength(1);
});

test('refuses a gear item without a name', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  await seedRaceWithGear(page, baseURL!, [gearItem('Poles')]);
  await page.getByRole('button', { name: 'Edit gear', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit gear' });
  await dialog.getByRole('button', { name: 'Add gear item', exact: true }).click();
  await fillGearRow(page, 2, { name: '   ' });
  await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('group', { name: 'Gear item 2' }).getByLabel('Item', { exact: true }),
  ).toBeFocused();
  await expect(page.locator('.race-gear-list li')).toHaveCount(1);
});

test('does not save a tick when the plan changed elsewhere, then saves it after a reload', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const { racePlanId } = await seedRaceWithGear(page, baseURL!, [
    gearItem('Waterproof jacket', { mandatory: true }),
  ]);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision: 1,
    values: { startTime: '06:30' },
  });
  const jacketBox = page.getByRole('checkbox', { name: 'Waterproof jacket' });
  await jacketBox.click();
  const alert = page.locator('.error-message');
  await expect(alert).toBeVisible();
  await expect(jacketBox).not.toBeChecked();
  await alert.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(page.getByText('Saved data reloaded. Review it before saving again.')).toBeVisible();
  await expect(page.locator('.race-day-start')).toContainText('Start 06:30');
  await jacketBox.click();
  await expect(jacketBox).toBeChecked();
  await expect(page.getByText('1 of 1 packed', { exact: true })).toBeVisible();
});

test('shows the gear saved elsewhere after a stale save, so saving again keeps it', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const jacket = gearItem('Waterproof jacket');
  const headlamp = gearItem('Spare headlamp', { where: 'Drop bag' });
  const { racePlanId } = await seedRaceWithGear(page, baseURL!, [jacket]);
  await page.getByRole('button', { name: 'Edit gear', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit gear' });
  await fillGearRow(page, 1, { name: 'Rain jacket' });
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision: 1,
    values: { gear: [jacket, headlamp] },
  });
  await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Save gear', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Load the saved list', exact: true }).click();
  const secondItemName = dialog
    .getByRole('group', { name: 'Gear item 2' })
    .getByLabel('Item', { exact: true });
  await expect(secondItemName).toHaveValue('Spare headlamp');
  await fillGearRow(page, 1, { name: 'Rain jacket' });
  await dialog.getByRole('button', { name: 'Save gear', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.race-gear-list li')).toHaveCount(2);
  await expect(gearRowNamed(page, 'Rain jacket')).toHaveCount(1);
  await expect(gearRowNamed(page, 'Spare headlamp')).toContainText('Drop bag');
});

test('keeps an unsaved gear draft when the saved list changes in the background, and blocks saving over it', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const jacket = gearItem('Waterproof jacket');
  const { racePlanId } = await seedRaceWithGear(page, baseURL!, [jacket]);
  await page.getByRole('button', { name: 'Edit gear', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit gear' });
  const firstItemName = dialog
    .getByRole('group', { name: 'Gear item 1' })
    .getByLabel('Item', { exact: true });
  await fillGearRow(page, 1, { name: 'Rain jacket' });
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.update',
    id: racePlanId,
    expectedRevision: 1,
    values: { gear: [{ ...jacket, packed: true }] },
  });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(dialog.getByText('The saved gear changed while you were editing.')).toBeVisible();
  await expect(firstItemName).toHaveValue('Rain jacket');
  await expect(dialog.getByRole('button', { name: 'Save gear', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Load the saved list', exact: true }).click();
  await expect(firstItemName).toHaveValue('Waterproof jacket');
  await expect(dialog.getByRole('button', { name: 'Save gear', exact: true })).toBeEnabled();
});
