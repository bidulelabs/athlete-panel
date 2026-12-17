import { test, expect, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import {
  addReferences,
  createRace,
  openPreparationSection,
  signIn,
  uploadCourse,
} from './race-helpers';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('empty states on Races open the place that fills them', async ({ page, baseURL }) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);

  await openPreparationSection(page, 'Scenarios');
  await button(page, 'Open Race day').click();
  await expect(tab(page, 'Race day')).toHaveAttribute('aria-selected', 'true');

  await button(page, 'Print race card').click();
  await expect(page.getByRole('heading', { name: 'No race card yet' })).toBeVisible();
  await button(page, 'Open Race day').click();
  await expect(tab(page, 'Race day')).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Print race card')).toBeVisible();
  await button(page, 'Print race card').click();
  await button(page, 'Open Nutrition').click();
  await expect(tab(page, 'Preparation')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('details.race-fold[open] .race-nutrition')).toBeVisible();

  await expect(tab(page, 'Review')).toHaveCount(0);
});

test('Nutrition without products links to the Nutrition tab of Settings', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.state.profile?.nutrition) body.state.profile.nutrition.products = [];
    await route.fulfill({ response, json: body });
  });
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openPreparationSection(page, 'Nutrition');
  await expect(
    page
      .getByRole('region', { name: 'During the race', exact: true })
      .getByRole('link', { name: 'Open Nutrition settings', exact: true }),
  ).toHaveAttribute('href', '/settings?tab=nutrition');
  await page.getByText('Your preferences', { exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'open Nutrition settings', exact: true }),
  ).toHaveAttribute('href', '/settings?tab=nutrition');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('What to carry without a food plan links to the Nutrition section', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await addReferences(page, baseURL!, raceId);
  await page.reload();
  await tab(page, 'Race day').click();
  const carry = page.getByRole('region', { name: 'What to carry' });
  await expect(carry.getByText('Add a food plan on', { exact: false })).toBeVisible();
  await carry.getByRole('button', { name: 'Nutrition', exact: true }).click();
  await expect(tab(page, 'Preparation')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('details.race-fold[open] .race-nutrition')).toBeVisible();
});
