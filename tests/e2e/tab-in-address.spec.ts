import { test, expect } from '@playwright/test';
import { createRace, signIn } from './race-helpers';

test('Races keeps the chosen tab in the address, through a reload', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });

  await page.goto(`/races?race=${raceId}&tab=nutrition`);
  await expect(tab('Nutrition')).toHaveAttribute('aria-selected', 'true');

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

test('Races opens the Course tab of the race picked in the selector', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const firstRaceId = await createRace(page, baseURL!);
  const secondRaceId = await createRace(page, baseURL!);

  await page.goto(`/races?race=${firstRaceId}&tab=review`);
  await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('combobox', { name: 'Race', exact: true }).selectOption(secondRaceId);
  await expect(page).toHaveURL(new RegExp(`/races\\?race=${secondRaceId}$`));
  await expect(page.getByRole('tab', { name: 'Course', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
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
  await expect(page).toHaveURL(/\/settings$/);
});
