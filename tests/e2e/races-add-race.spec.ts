import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { courseRace } from '../fixtures/race-analysis';
import { createRace, ownerCommand, signIn } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test(`Add a race from Races opens the event window on Race and selects the new race (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const existingId = await createRace(page, baseURL!);
    const title = `Added from Races ${randomUUID().slice(0, 8)}`;
    const date = `2031-0${1 + Math.floor(Math.random() * 9)}-1${Math.floor(Math.random() * 9)}`;
    try {
      await page.goto(`/races?race=${existingId}`);
      await page.getByRole('button', { name: 'Add a race', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
      await expect(dialog.getByLabel('Event type')).toHaveValue('race');
      await dialog.screenshot({ path: `.runtime/browser/add-a-race-${theme}.png` });
      await dialog.getByLabel('Title').fill(title);
      await dialog.getByLabel('Date').fill(date);
      await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      const selector = page.getByRole('combobox', { name: 'Race', exact: true });
      await expect(selector.locator('option:checked')).toContainText(title);
      await expect(page).toHaveURL(/\/races\?race=/);
      await page.getByRole('tab', { name: 'Race card', exact: true }).click();
      await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
    } finally {
      for (const day of [date, courseRace().date]) {
        const response = await page.request.get(`/api/workspace?from=${day}&to=${day}`);
        const { events } = (await response.json()).state;
        for (const event of events.filter(
          (candidate: { id: string; title: string }) =>
            candidate.title === title || candidate.id === existingId,
        ))
          await ownerCommand(page, baseURL!, {
            action: 'event.delete',
            id: event.id,
            expectedRevision: event.revision,
          });
      }
    }
  });
}

test('Add a race selects the race it just saved, not one added at the same time elsewhere', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const existingId = await createRace(page, baseURL!);
  const suffix = randomUUID().slice(0, 8);
  const savedTitle = `Saved from the dialog ${suffix}`;
  const elsewhereTitle = `Created elsewhere ${suffix}`;
  try {
    await page.goto(`/races?race=${existingId}`);
    await page.getByRole('button', { name: 'Add a race', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
    await dialog.getByLabel('Title').fill(savedTitle);
    await dialog.getByLabel('Date').fill('2032-06-02');
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id: randomUUID(), title: elsewhereTitle, date: '2032-06-01', kind: 'race' },
    });
    await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const selector = page.getByRole('combobox', { name: 'Race', exact: true });
    await expect(selector).toContainText(elsewhereTitle);
    await expect(selector.locator('option:checked')).toContainText(savedTitle);
    await page.getByRole('tab', { name: 'Race card', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: savedTitle, exact: true }).first(),
    ).toBeVisible();
  } finally {
    for (const day of ['2032-06-01', '2032-06-02', courseRace().date]) {
      const response = await page.request.get(`/api/workspace?from=${day}&to=${day}`);
      const { events } = (await response.json()).state;
      for (const event of events.filter(
        (candidate: { id: string; title: string }) =>
          candidate.title.endsWith(suffix) || candidate.id === existingId,
      ))
        await ownerCommand(page, baseURL!, {
          action: 'event.delete',
          id: event.id,
          expectedRevision: event.revision,
        });
    }
  }
});

test('without a race, Races offers Add a race and cancelling adds nothing', async ({ page }) => {
  await signIn(page, 'light');
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.events = body.state.events.filter(
      (event: { kind: string }) => event.kind !== 'race',
    );
    await route.fulfill({ response, json: body });
  });
  await page.goto('/races');
  await expect(page.getByRole('heading', { name: 'Add a race to your calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
  await expect(dialog.getByLabel('Event type')).toHaveValue('race');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Add a race to your calendar' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
