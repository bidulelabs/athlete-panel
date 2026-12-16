import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import type { Workout } from '@athlete-panel/contracts';
import { signIn, ownerCommand } from './race-helpers';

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

for (const theme of ['light', 'dark'])
  test('Equipment checks and actual weights in ' + theme, async ({ page, baseURL }) => {
    await signIn(page, theme);
    const date = '2022-04-13';
    const { state } = await (
      await page.request.get('/api/workspace?from=' + date + '&to=' + date)
    ).json();
    const location = randomUUID();
    const saved = await page.request.post('/api/plugins/training/mutate', {
      headers: { Origin: baseURL! },
      data: {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'equipmentPreferences.update',
            expectedRevision: state.profile.revision,
            values: {
              ...state.profile.equipmentPreferences,
              preferences: {},
              custom: [],
              defaultLocationId: location,
              locations: [
                ...(state.profile.equipmentPreferences?.locations ?? []),
                {
                  id: location,
                  name: 'Test loft',
                  mode: 'complete',
                  items: [
                    {
                      equipmentId: 'dumbbells',
                      type: 'fixed',
                      weights: [{ quantity: 2, weightKg: 12 }],
                    },
                    { equipmentId: 'bench', type: 'available' },
                  ],
                },
              ],
            },
          },
        ],
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
    const update = (await saved.json()).id;
    const title = 'Equipment press ' + randomUUID().slice(-6);
    const submit = async (name: string) => {
      const saving = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
      await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
      const response = await saving;
      expect(response.ok(), await response.text()).toBe(true);
    };
    try {
      await page.goto('/calendar?date=' + date);
      await page.getByRole('button', { name: 'Add workout', exact: true }).click();
      const form = page.getByRole('dialog');
      await form.getByLabel('Workout title').fill(title);
      await form
        .getByRole('combobox', { name: 'Sport group', exact: true })
        .selectOption('fitness_equipment');
      await form.getByLabel('Scheduled date').fill(date);
      const where = form.getByRole('combobox', { name: 'Training location', exact: true });
      await expect(where).toHaveValue(location);
      await form.getByRole('button', { name: 'Add exercise', exact: true }).click();
      await form.getByLabel('Exercise name').fill('Bench press');
      const item = form.getByRole('combobox', { name: 'Equipment', exact: true });
      await item.selectOption('bench');
      await item.selectOption('dumbbells');
      await form
        .getByRole('group', { name: 'Dumbbells', exact: true })
        .getByLabel('Quantity')
        .fill('2');
      await form.getByLabel('Weight per item').fill('13');
      await expect(form.getByText(/Unavailable/)).toBeVisible();
      await form.getByLabel('Weight per item').fill('12');
      await expect(form.getByText('24 kg', { exact: true })).toBeVisible();
      await expect(form.getByText('Equipment availability')).toHaveCount(0);
      await item.selectOption('plates');
      await expect(form.getByText(/Total external weight/)).toHaveCount(0);
      const manual = form.getByLabel('Weight · kg', { exact: true });
      await expect(manual).toHaveValue('');
      await manual.fill('30');
      await form.getByRole('button', { name: 'Remove Weight plates' }).click();
      await expect(manual).toHaveCount(0);
      await expect(form.getByText('24 kg', { exact: true })).toBeVisible();
      await where.selectOption('bodyweight');
      await expect(form.getByText('Equipment availability')).toBeVisible();
      await where.selectOption(location);
      await submit('Add workout');
      await expect(form).not.toBeVisible();
      await page.getByRole('button', { name: title }).click();
      const panel = page.getByRole('complementary', { name: 'Workout details' });
      await expect(panel.getByText('Training location · Test loft')).toBeVisible();
      await panel.getByRole('button', { name: 'Log workout', exact: true }).click();
      await expect(form.getByText(/2 × 12 kg/)).toBeVisible();
      await expect(form.getByLabel('Weight used · kg')).toHaveValue('');
      await form.getByLabel('Weight used · kg').fill('20');
      await form.getByLabel('Equipment used').fill('Two 10 kg dumbbells');
      await form.getByLabel('Reps per set').fill('8,8,7');
      await submit('Save completion');
      await expect(panel.getByText(/Two 10 kg dumbbells/).first()).toBeVisible();
      await expect(panel.getByText(/2 × 12 kg/).first()).toBeVisible();
    } finally {
      const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
      const workout = ((await response.json()).state.workouts as Workout[]).find(
        (w) => w.title === title,
      );
      if (workout) {
        const { id, revision } = workout;
        if (workout.completion)
          await ownerCommand(page, baseURL!, {
            action: 'workout.clearCompletion',
            id,
            expectedRevision: revision,
          });
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id,
          expectedRevision: revision + Number(Boolean(workout.completion)),
        });
      }
      await undo(page, baseURL!, update);
    }
  });
