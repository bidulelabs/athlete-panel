import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createRace, ownerCommand, signIn } from './race-helpers';

async function navigate(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name, exact: true })
    .click();
}

test('cancelling both directions preserves later history without the Navigation API', async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }));
  await signIn(page, 'dark');
  await navigate(page, 'Charts');
  await navigate(page, 'Calendar');
  await navigate(page, 'Training plans');
  await page.goBack();
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  const title = page.getByLabel('Workout title');
  await title.fill('Keep this workout');
  const length = await page.evaluate(() => history.length);
  for (const direction of ['back', 'forward']) {
    page.once('dialog', (dialog) => dialog.dismiss());
    if (direction === 'back') await page.goBack();
    else await page.goForward();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(title).toHaveValue('Keep this workout');
    expect(await page.evaluate(() => history.length)).toBe(length);
  }
  page.once('dialog', (dialog) => dialog.accept());
  await page.goForward();
  await expect(page).toHaveURL(/\/plans$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(title).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/charts$/);
});

test('Back to another document warns for an edited workout and stops after discard', async ({
  page,
}) => {
  await signIn(page, 'light');
  await page.goto('/charts');
  await page.goto('/calendar');
  await page.getByRole('button', { name: 'Add workout', exact: true }).click();
  const duration = page.getByLabel('Duration · minutes', { exact: true });
  await duration.fill('42');
  const warning = page.waitForEvent('dialog', { timeout: 5000 });
  await page.evaluate(() => history.back());
  const dialog = await warning;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(duration).toHaveValue('42');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(duration).toBeHidden();
  const dialogs: string[] = [];
  page.on('dialog', async (prompt) => {
    dialogs.push(prompt.type());
    await prompt.accept();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/charts$/);
  expect(dialogs).toEqual([]);
});

for (const kind of ['nutrition', 'preparation']) {
  test(
    kind + ' survives cancelled sidebar and Back, then discards on acceptance',
    async ({ page, baseURL }) => {
      await signIn(page, kind === 'nutrition' ? 'light' : 'dark');
      const raceId = kind === 'preparation' ? await createRace(page, baseURL!) : null;
      if (raceId) {
        await page.reload();
        await navigate(page, 'Races');
        await page.getByRole('combobox', { name: 'Race', exact: true }).selectOption(raceId);
        await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
      } else {
        await navigate(page, 'Settings');
        await page.getByRole('link', { name: /^Athlete profile/ }).click();
        await page.getByRole('tab', { name: 'Nutrition', exact: true }).click();
      }
      const input = page.getByLabel(raceId ? 'Target' : 'Diet and preferences', { exact: true });
      const address = page.url();
      const saved = await input.inputValue();
      await input.fill('My local draft');
      await navigate(page, 'Charts');
      const prompt = page.getByRole('alertdialog');
      await prompt.getByRole('button', { name: 'Cancel' }).click();
      await expect(input).toHaveValue('My local draft');
      await expect(page).toHaveURL(address);
      page.once('dialog', (dialog) => dialog.dismiss());
      await page.goBack();
      await expect(page).toHaveURL(address);
      await expect(input).toHaveValue('My local draft');
      page.once('dialog', (dialog) => dialog.accept());
      await page.goBack();
      await expect(page).toHaveURL(raceId ? /\/calendar$/ : /\/settings$/);
      await page.goForward();
      await expect(input).toHaveValue(saved);
      await input.fill('Second draft');
      await navigate(page, 'Charts');
      await prompt.getByRole('button', { name: 'Discard changes' }).click();
      await expect(page).toHaveURL(/\/charts$/);
      await page.goBack();
      await expect(input).toHaveValue(saved);
      if (raceId)
        await ownerCommand(page, baseURL!, {
          action: 'event.delete',
          id: raceId,
          expectedRevision: 1,
        });
    },
  );
}

test('creating an earlier race keeps the default preparation until switching is confirmed', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  await page.clock.setFixedTime(new Date('2042-06-10T12:00:00Z'));
  const id = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id, title: 'Original race', kind: 'race', date: '2042-06-25' },
  });
  await page.goto('/races');
  const race = page.getByRole('combobox', { name: 'Race', exact: true });
  await expect(race).toHaveValue(id);
  await page.getByRole('tab', { name: 'Preparation' }).click();
  const target = page.getByLabel('Target', { exact: true });
  await target.fill('Original target');
  await page.getByRole('button', { name: 'Add a race' }).click();
  const editor = page.getByRole('dialog', { name: 'Add event' });
  await editor.getByLabel('Title').fill('Earlier race');
  await editor.getByLabel('Date', { exact: true }).fill('2042-06-15');
  await editor.getByRole('button', { name: 'Add event' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(race).toHaveValue(id);
  await expect(target).toHaveValue('Original target');
  const created = await race
    .locator('option')
    .filter({ hasText: 'Earlier race' })
    .getAttribute('value');
  await race.selectOption(created!);
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(race).toHaveValue(created!);
  await page.getByRole('tab', { name: 'Preparation' }).click();
  await expect(target).toHaveValue('');
  for (const eventId of [created, id])
    await ownerCommand(page, baseURL!, {
      action: 'event.delete',
      id: eventId,
      expectedRevision: 1,
    });
});

test('a saving note blocks Back even when a dirty profile is behind it', async ({ page }) => {
  await signIn(page, 'light');
  await navigate(page, 'Settings');
  await page.getByRole('link', { name: /^Athlete profile/ }).click();
  await page.getByLabel('Training goals').fill('Still editing');
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  const address = page.url();
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add note' });
  await dialog.getByLabel('Title').fill('Saving');
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/plugins/training/mutate', async (route) => {
    await wait;
    await route.fulfill({ status: 409, json: { error: { message: 'Synthetic refusal' } } });
  });
  const prompts: string[] = [];
  page.on('dialog', async (prompt) => {
    prompts.push(prompt.type());
    await prompt.dismiss();
  });
  try {
    await dialog.getByRole('button', { name: 'Add note' }).click();
    await expect(dialog.getByRole('button', { name: 'Saving…' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(address);
    await expect(dialog.getByLabel('Title')).toHaveValue('Saving');
    expect(prompts).toEqual([]);
  } finally {
    release();
  }
  await expect(dialog.getByRole('alert')).toContainText('Synthetic refusal');
});
