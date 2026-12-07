import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import { createRace, signIn, uploadCourse } from './race-helpers';

const storageKey = 'athlete-panel-race-base-map';
const tilePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const checkboxName = 'Show the Plan IGN v2 base map';

type TileRequest = { url: URL; referer: string | undefined };
async function stubTileHost(page: Page, statusOf: (tile: URL) => number = () => 200) {
  const requests: TileRequest[] = [];
  await page.route('https://data.geopf.fr/**', (route) => {
    const url = new URL(route.request().url());
    requests.push({ url, referer: route.request().headers()['referer'] });
    const status = statusOf(url);
    return status === 200
      ? route.fulfill({ status, contentType: 'image/png', body: tilePng })
      : route.fulfill({ status });
  });
  return requests;
}
async function openCourse(
  page: Page,
  baseURL: string,
  theme: string,
  gpx: string = syntheticGpx(),
) {
  await signIn(page, theme);
  const raceId = await createRace(page, baseURL);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, gpx);
  await expect(page.getByTestId('route-selection')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: checkboxName })).toBeVisible();
}
async function moveAlongRoute(page: Page) {
  const marker = page.getByTestId('route-selection');
  const before = await marker.getAttribute('cx');
  const slider = page.getByRole('slider', { name: 'Course position' });
  await slider.focus();
  await slider.press('ArrowRight');
  expect(await marker.getAttribute('cx')).not.toBe(before);
}
const statusLine = (page: Page) => page.locator('.race-base-map').getByRole('status');
const columnOf = (tile: URL) => Number(tile.searchParams.get('TILECOL'));

for (const theme of ['light', 'dark']) {
  test(`the base map stays off until the owner turns it on, then sits under the route (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    const requests = await stubTileHost(page);
    await openCourse(page, baseURL!, theme);
    const checkbox = page.getByRole('checkbox', { name: checkboxName });
    const tiles = page.locator('.race-route image');
    await expect(checkbox).not.toBeChecked();
    await expect(tiles).toHaveCount(0);
    await expect(page.locator('.race-route svg .race-attribution')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([]);

    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    const tileCount = await tiles.count();
    expect(tileCount).toBeLessThanOrEqual(16);
    await expect.poll(() => requests.length).toBe(tileCount);
    for (const { url } of requests) {
      expect(url.origin).toBe('https://data.geopf.fr');
      expect(url.searchParams.get('LAYER')).toBe('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2');
      expect(url.searchParams.get('TILEMATRIXSET')).toBe('PM');
    }
    await expect(page.locator('.race-route svg .race-attribution')).toHaveText('© IGN');
    await expect(page.getByRole('link', { name: 'Licence Ouverte' })).toBeVisible();
    await expect(statusLine(page)).toHaveCount(0);
    await expect(page.getByTestId('route-selection')).toBeVisible();
    await moveAlongRoute(page);
    await page.mouse.move(-1, -1);
    await page.locator('.race-route').scrollIntoViewIfNeeded();
    await page.locator('.race-route').screenshot({
      path: `.runtime/race-analysis/base-map-${info.project.name}-${theme}.png`,
    });
  });
}

test('the checkbox is described by the sentence that says what leaves the browser', async ({
  page,
  baseURL,
}) => {
  await stubTileHost(page);
  await openCourse(page, baseURL!, 'light');
  const checkbox = page.getByRole('checkbox', { name: checkboxName });
  const sentence = page.locator('.race-base-map .race-hint').first();
  for (const part of ['data.geopf.fr', 'IP address', 'user agent', 'coordinates of each tile']) {
    await expect(sentence).toContainText(part);
    await expect(checkbox).toHaveAccessibleDescription(new RegExp(part));
  }
});

test('the choice to show the base map survives a reload', async ({ page, baseURL }) => {
  const requests = await stubTileHost(page);
  await openCourse(page, baseURL!, 'light');
  const checkbox = page.getByRole('checkbox', { name: checkboxName });
  await checkbox.click();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  const requestsBeforeReload = requests.length;
  await page.reload();
  await expect(checkbox).toBeChecked();
  await expect.poll(() => requests.length).toBeGreaterThan(requestsBeforeReload);
  await expect(page.locator('.race-route svg .race-attribution')).toHaveText('© IGN');
});

test('turning the base map off forgets the choice and stops the requests', async ({
  page,
  baseURL,
}) => {
  const requests = await stubTileHost(page);
  await openCourse(page, baseURL!, 'light');
  const checkbox = page.getByRole('checkbox', { name: checkboxName });
  await checkbox.click();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  await expect(page.locator('.race-route image')).toHaveCount(0);
  await expect(page.locator('.race-route svg .race-attribution')).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBeNull();
  const requestsBeforeReload = requests.length;
  await page.reload();
  await expect(checkbox).not.toBeChecked();
  await page.waitForLoadState('networkidle');
  expect(requests.length).toBe(requestsBeforeReload);
});

test('a map host that has no tile for the course leaves the route as it was', async ({
  page,
  baseURL,
}) => {
  const requests = await stubTileHost(page, () => 404);
  await openCourse(page, baseURL!, 'light');
  await page.getByRole('checkbox', { name: checkboxName }).click();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await expect(statusLine(page)).toContainText(
    'No map could be loaded from data.geopf.fr for this area, so only the route is shown.',
  );
  await expect(page.locator('.race-route svg .race-attribution')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Licence Ouverte' })).toHaveCount(0);
  await expect(page.locator('.race-route .race-route-casing')).toHaveCount(0);
  await expect(page.getByTestId('route-selection')).toBeVisible();
  await moveAlongRoute(page);
});

test('a course outside the tile grid requests nothing and says no map could be loaded', async ({
  page,
  baseURL,
}) => {
  const requests = await stubTileHost(page);
  await openCourse(page, baseURL!, 'light', syntheticGpx({ km: 5, latitude: 86 }));
  await page.getByRole('checkbox', { name: checkboxName }).click();
  await expect(page.getByRole('checkbox', { name: checkboxName })).toBeChecked();
  await expect(statusLine(page)).toHaveText(
    'No map could be loaded from data.geopf.fr for this area, so only the route is shown.',
  );
  await page.waitForLoadState('networkidle');
  expect(requests).toHaveLength(0);
  await expect(page.locator('.race-route image')).toHaveCount(0);
  await expect(page.getByTestId('route-selection')).toBeVisible();
  await moveAlongRoute(page);
});

test('a map that covers only part of the course still shows what it has', async ({
  page,
  baseURL,
}) => {
  const requests = await stubTileHost(page, (tile) => (columnOf(tile) % 2 ? 200 : 404));
  await openCourse(page, baseURL!, 'light');
  await page.getByRole('checkbox', { name: checkboxName }).click();
  await expect(page.locator('.race-route image').first()).toBeAttached();
  await expect.poll(() => requests.length).toBe(await page.locator('.race-route image').count());
  expect(requests.length).toBeGreaterThan(1);
  expect(new Set(requests.map(({ url }) => columnOf(url) % 2)).size).toBe(2);
  await expect(page.locator('.race-route svg .race-attribution')).toHaveText('© IGN');
  await expect(page.locator('.race-route .race-route-casing')).toHaveCount(1);
  await expect(statusLine(page)).toHaveCount(0);
});

test('tiles load under the shipped content security policy and send no Referer', async ({
  page,
  baseURL,
}) => {
  const caddyfile = readFileSync('Caddyfile', 'utf8');
  const shippedHeaders = {
    'referrer-policy': caddyfile.match(/Referrer-Policy (\S+)/)![1]!,
    'content-security-policy': caddyfile.match(/Content-Security-Policy "([^"]+)"/)![1]!,
  };
  const requests = await stubTileHost(page);
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text());
  });
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.route('**/races*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, headers: { ...response.headers(), ...shippedHeaders } });
  });
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await page.getByRole('checkbox', { name: checkboxName }).click();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await expect(page.locator('.race-route svg .race-attribution')).toHaveText('© IGN');
  expect(violations).toEqual([]);
  expect(requests.map(({ referer }) => referer)).toEqual(requests.map(() => undefined));
});
