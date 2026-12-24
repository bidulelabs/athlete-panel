import { test, expect } from '@playwright/test';
import { createRace, signIn } from './race-helpers';

test('Races keeps the chosen tab in the address, through a reload', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });

  await page.goto(`/races?race=${raceId}&tab=nutrition`);
  await expect(tab('Preparation')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('details.race-fold[open] .race-nutrition')).toBeVisible();
  await page.goto(`/races?race=${raceId}&tab=scenarios`);
  await expect(tab('Preparation')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('details.race-fold[open] .race-scenarios')).toBeVisible();
  await page.goto(`/races?race=${raceId}&tab=race-card`);
  await expect(tab('Race day')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'No race card yet' })).toBeVisible();
  await page.goto(`/races?race=${raceId}&tab=review`);
  await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Review')).toHaveCount(0);

  await tab('Preparation').click();
  await expect(page).toHaveURL(new RegExp(`race=${raceId}&tab=preparation$`));
  await page.reload();
  await expect(tab('Preparation')).toHaveAttribute('aria-selected', 'true');

  await tab('Course').click();
  await expect(page).toHaveURL(new RegExp(`/races\\?race=${raceId}$`));
  await page.reload();
  await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');

  await page.goto(`/races?race=${raceId}&tab=unknown`);
  await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');
});

test('Races follows an older address of a Preparation fold or the race card through browser history', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const addressOf = (search: string) => `/races?race=${raceId}${search}`;

  await page.goto(addressOf('&tab=nutrition'));
  await expect(page.locator('details.race-fold[open] .race-nutrition')).toBeVisible();
  await tab('Course').click();
  await expect(page).toHaveURL(new RegExp(`/races\\?race=${raceId}$`));
  await page.evaluate(
    (address) => history.pushState(history.state, '', address),
    addressOf('&tab=scenarios'),
  );
  await page.goBack();
  await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');
  await page.goForward();
  await expect(tab('Preparation')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('details.race-fold[open] .race-scenarios')).toBeVisible();
  await expect(page.locator('details.race-fold[open] .race-nutrition')).toHaveCount(0);

  await page.evaluate(
    (address) => history.pushState(history.state, '', address),
    addressOf('&tab=race-card'),
  );
  await page.goBack();
  await expect(tab('Preparation')).toHaveAttribute('aria-selected', 'true');
  await page.goForward();
  await expect(tab('Race day')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'No race card yet' })).toBeVisible();
});

test('Races opens Overview for the selected race and keeps it on reload', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const firstRaceId = await createRace(page, baseURL!);
  const secondRaceId = await createRace(page, baseURL!);

  await page.goto(`/races?race=${firstRaceId}&tab=race-day`);
  await expect(page.getByRole('tab', { name: 'Race day', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const selector = page.getByRole('combobox', { name: 'Race', exact: true });
  const overview = page.getByRole('tab', { name: 'Overview', exact: true });
  await selector.selectOption(secondRaceId);
  await expect(page).toHaveURL(`/races?race=${secondRaceId}&tab=overview`);
  await expect(overview).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(selector).toHaveValue(secondRaceId);
  await expect(overview).toHaveAttribute('aria-selected', 'true');
});

test('Settings keeps the chosen tab in the address, through a reload', async ({ page }) => {
  await signIn(page, 'light');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });

  await page.goto('/settings?tab=events');
  await expect(tab('Events')).toHaveAttribute('aria-selected', 'true');

  await tab('Notes').click();
  await expect(page).toHaveURL(/\/settings\?tab=notes$/);
  await page.reload();
  await expect(tab('Notes')).toHaveAttribute('aria-selected', 'true');

  await tab('Profile & zones').click();
  await expect(page).toHaveURL(/\/settings\?tab=profile$/);
});

test('App status supports browser history and returning to the Settings list', async ({ page }) => {
  await signIn(page, 'dark');
  await page.goto('/settings');
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  const status = sections.getByRole('link', { name: /^App status/ });
  await status.click();
  const heading = page.getByRole('heading', { name: 'App status', exact: true });
  await expect(heading).toBeFocused();
  await page.goBack();
  await expect(status).toBeFocused();
  await page.goForward();
  await expect(heading).toBeFocused();
  const sidebarSettings = page
    .locator('.sidebar')
    .getByRole('link', { name: 'Settings', exact: true });
  if (await sidebarSettings.isVisible()) await sidebarSettings.click();
  else await page.getByRole('link', { name: 'Back to Settings' }).click();
  await expect(sections).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
});

test('Settings restores the original row after changing a profile tab', async ({ page }) => {
  await signIn(page, 'light');
  await page.goto('/settings');
  const sources = page.getByRole('link', { name: /^Activity sources/ });
  await sources.press('Enter');
  const mobile = await page.locator('.mobile-bar').isVisible();
  await expect(
    page.getByRole('heading', { name: mobile ? 'Activity sources' : 'Settings', level: 1 }),
  ).toBeFocused();
  if (!mobile) await page.getByRole('tab', { name: 'Profile & zones' }).click();
  await page.getByRole('link', { name: 'Back to Settings' }).press('Enter');
  await expect(sources).toBeFocused();
});

test('Settings closes the note editor when browser Back leaves the profile', async ({ page }) => {
  await signIn(page, 'light');
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Athlete profile/ }).click();
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Add note' });
  await editor.getByLabel('Title', { exact: true }).fill('Unsaved note');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(/tab=notes/);
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Unsaved note');
  page.once('dialog', (dialog) => dialog.accept());
  await page.goBack();
  await page.getByRole('link', { name: /^Activity sources/ }).click();
  await expect(page).toHaveURL(/\/settings\?tab=activity-sources$/);
  await expect(editor).toHaveCount(0);
  if (await page.locator('.mobile-bar').isVisible())
    await expect(page.getByRole('heading', { name: 'Activity sources', level: 1 })).toBeVisible();
  else
    await expect(page.getByRole('tab', { name: 'Activity sources' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
});
