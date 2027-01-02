import { expect, type Locator, type Page } from '@playwright/test';

export async function openRecordActions(page: Page) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  const actions = page.getByRole('dialog', { name: 'More actions', exact: true });
  await expect(actions).toBeVisible();
  return actions;
}

// Hold the write so a fast local response cannot hide a dismissal or selection race.
export async function saveLink(page: Page, dialog: Locator, label: string) {
  const path = '**/api/plugins/training/mutate';
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    path,
    async (route) => {
      await held;
      await route.fallback();
    },
    { times: 1 },
  );
  try {
    const sent = page.waitForRequest(path);
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await sent;
    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    if (label !== 'Create & link') await expect(dialog.getByRole('combobox')).toBeDisabled();
  } finally {
    release();
  }
  await expect(dialog).toBeHidden();
}

export async function editWorkout(page: Page) {
  const actions = await openRecordActions(page);
  await actions.getByRole('button', { name: 'Edit workout', exact: true }).click();
  return actions;
}

export async function expandExercise(panel: Locator, name: RegExp) {
  const exercise = panel.locator('.movement-button').filter({ hasText: name });
  await expect(exercise).toBeVisible();
  if ((await exercise.getAttribute('aria-expanded')) === 'false') await exercise.click();
  await expect(exercise).toHaveAttribute('aria-expanded', 'true');
}

export async function openMeasurements(page: Page) {
  const name = /^(Power & measurements|Heart rate & elevation|Measurements)/;
  await page.getByRole('button', { name }).press('Enter');
  const metrics = page.getByRole('dialog', { name });
  await expect(metrics).toBeVisible();
  return metrics;
}

export async function done(panel: Locator) {
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toBeHidden();
}
