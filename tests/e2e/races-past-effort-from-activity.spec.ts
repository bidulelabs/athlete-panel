import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import { createRace, signIn, uploadCourse } from './race-helpers';

const activityDate = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);

async function withImportedRun(page: Page, routeAvailable: boolean) {
  const activityId = randomUUID();
  const downloads: unknown[] = [];
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.activities.push({
      revision: 1,
      provider: 'garmin',
      externalId: `synthetic:${activityId}`,
      dateSource: 'provider',
      elevationMeters: 300,
      averageHeartRateBpm: 140,
      id: activityId,
      title: 'Synthetic ridge run',
      sport: 'running',
      appleHealth: {
        recordingSource: 'Synthetic Watch',
        workoutType: 'running',
        routeAvailable,
        estimatedElevationMeters: 300,
      },
      startedAt: `${activityDate}T08:00:00Z`,
      localDate: activityDate,
      durationSeconds: 5400,
      distanceMeters: 12000,
    });
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/plugins/activity-records/download-gpx', async (route) => {
    downloads.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        filename: `apple_health-${activityDate}.gpx`,
        gpx: syntheticGpx({ km: 12, ascent: 300, seconds: 5400 }),
      },
    });
  });
  return { activityId, downloads };
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const imported of [true, false]) {
  test(`past effort from an imported activity ${imported ? 'with' : 'without'} a route`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, 'light');
    const raceId = await createRace(page, baseURL!);
    const { activityId, downloads } = await withImportedRun(page, imported);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await page.getByRole('button', { name: 'Add a past effort', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add a past effort' });
    const source = dialog.getByLabel('Effort source');
    if (!imported) {
      await expect(dialog.getByLabel('GPX or FIT effort file')).toBeVisible();
      await expect(source).toHaveCount(0);
      return;
    }
    await expect(source).toBeVisible();
    await source.selectOption(activityId);
    await expect(dialog.getByLabel('GPX or FIT effort file')).toHaveCount(0);
    await expect(dialog.getByLabel('Effort name')).toHaveValue('Synthetic ridge run');
    await expect(dialog.getByLabel('Moving time (minutes)')).toHaveValue('90');
    await dialog.getByRole('button', { name: 'Add effort', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(downloads).toEqual([{ id: activityId }]);
    await expect(page.getByText('Synthetic ridge run', { exact: true }).first()).toBeAttached();
  });
}

test('switching Effort source from an imported activity to a file clears the activity name and moving time', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  const { activityId, downloads } = await withImportedRun(page, true);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await page.getByRole('button', { name: 'Add a past effort', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a past effort' });
  await dialog.getByLabel('Effort source').selectOption(activityId);
  await expect(dialog.getByLabel('Effort name')).toHaveValue('Synthetic ridge run');
  await expect(dialog.getByLabel('Moving time (minutes)')).toHaveValue('90');

  await dialog.getByLabel('Effort source').selectOption('');
  await expect(dialog.getByLabel('Effort name')).toHaveValue('');
  await expect(dialog.getByLabel('Moving time (minutes)')).toHaveValue('');
  await dialog.getByLabel('GPX or FIT effort file').setInputFiles({
    name: 'file-effort.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx({ km: 10, ascent: 200, seconds: 4000 })),
  });
  await expect(dialog.getByLabel('Effort name')).toHaveValue('file effort');
  await expect(dialog.getByLabel('Moving time (minutes)')).toHaveValue('');
  const upload = page.waitForRequest('**/api/plugins/race-analysis/uploads/track');
  await dialog.getByRole('button', { name: 'Add effort', exact: true }).click();
  expect((await upload).postData()).toContain('"durationSeconds":null');
  await expect(dialog).toHaveCount(0);
  expect(downloads).toEqual([]);
});
