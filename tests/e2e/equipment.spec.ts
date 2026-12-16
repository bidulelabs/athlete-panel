import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { signIn } from './race-helpers';

async function undo(page: Page, baseURL: string, id: string) {
  const response = await page.request.post('/api/plugins/training/undo', {
    headers: { Origin: baseURL },
    data: { id, idempotencyKey: randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test('Equipment settings keep the saved revision after trimming a location name', async ({
  page,
}, info) => {
  await signIn(page, 'light');
  await page.goto('/settings?tab=coaching');
  const title = 'Studio ' + info.project.name;
  const name = page.getByLabel('Location name');
  const save = page.getByRole('button', { name: 'Save preferences' });
  const submit = async () => {
    const saving = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
    await save.click();
    const response = await saving;
    expect(response.ok(), await response.text()).toBe(true);
    await expect(page.getByText('Preferences saved.')).toBeVisible();
    return response.json();
  };
  await page.getByRole('button', { name: 'Add training location' }).click();
  await name.fill(title);
  const created = await submit();
  const stored = created.changes[0].after;
  await page.getByRole('button', { name: 'Edit ' + title }).click();
  await name.fill(title + ' ');
  expect(await submit()).toMatchObject({ id: null, changes: [] });
  await expect(name).toHaveValue(title);
  await expect(save).toBeDisabled();
  await name.clear();
  await page.getByRole('button', { name: 'Archive location' }).click();
  const archived = await submit();
  expect(archived.changes[0].before.revision).toBe(stored.revision);
  expect(archived.changes[0].after.equipmentPreferences.locations).toContainEqual(
    expect.objectContaining({
      id: stored.equipmentPreferences.defaultLocationId,
      name: title,
      archived: true,
    }),
  );
});

for (const theme of ['light', 'dark'])
  test(
    'Equipment settings save a location and preserve the draft in ' + theme,
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      await page.goto('/settings?tab=coaching');
      await page.getByRole('button', { name: 'Add training location' }).click();
      await page.getByLabel('Location name').fill('Home');
      await page.getByLabel('Search equipment').fill('dumb');
      await page
        .getByRole('combobox', { name: 'Add equipment', exact: true })
        .selectOption('dumbbells');
      await page.getByRole('combobox', { name: 'Weight type' }).selectOption('adjustable');
      await page.getByLabel('Quantity').fill('2');
      await page.getByLabel('Minimum per item').fill('2');
      await page.getByLabel('Maximum per item').fill('24');
      const increment = page.getByLabel('Weight increment');
      await increment.pressSequentially('0');
      await expect(increment).toHaveValue('0');
      await increment.pressSequentially('.5');
      await expect(increment).toHaveValue('0.5');
      await page
        .getByRole('combobox', { name: 'Preference at this location' })
        .selectOption('preferred');
      await page.screenshot({
        path: '.runtime/gear-settings-' + test.info().project.name + '-' + theme + '.png',
        fullPage: true,
      });
      await page.getByRole('tab', { name: 'Profile & zones' }).click();
      await page.getByRole('tab', { name: 'Coaching', exact: true }).click();
      await expect(page.getByLabel('Maximum per item')).toHaveValue('24');
      const saving = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
      await page.getByRole('button', { name: 'Save preferences' }).click();
      const saved = await (await saving).json();
      try {
        await expect(page.getByText('Preferences saved.')).toBeVisible();
        await page.reload();
        await expect(page.getByRole('button', { name: 'Edit Home' })).toBeVisible();
        await expect(page.getByText(/2 × 2 (kg|lb)/)).toBeVisible();
        await page.getByRole('button', { name: 'Edit Home' }).click();
        await expect(increment).toHaveValue('0.5');
        const name = page.getByLabel('Location name');
        await name.clear();
        await expect(page.getByRole('button', { name: 'Archive location' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Discard location' })).toHaveCount(0);
        await name.fill('Home');
        await page.getByRole('button', { name: 'Duplicate location' }).click();
        await expect(page.getByRole('button', { name: 'Discard location' })).toBeEnabled();
        await expect(page.getByLabel('Location name')).toHaveValue('Home copy');
        await page.getByRole('combobox', { name: 'Equipment list' }).selectOption('bodyweight');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      } finally {
        await undo(page, baseURL!, saved.id);
      }
    },
  );
