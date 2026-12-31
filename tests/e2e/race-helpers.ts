import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { courseRace, courseReferences, syntheticGpx } from '../fixtures/race-analysis';

export { signIn } from '../support/browser-login';
export async function showOnlyEvents(page: Page, ids: string[]) {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.events = body.state.events.filter((event: { id: string }) => ids.includes(event.id));
    await route.fulfill({ response, json: body });
  });
}

export const raceToPrepareBox = (page: Page, raceTitle: string) =>
  page.getByRole('group', { name: 'Races to prepare' }).getByRole('checkbox', { name: raceTitle });
export async function ownerCommand(page: Page, baseURL: string, command: Record<string, unknown>) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: baseURL },
    data: { idempotencyKey: randomUUID(), commands: [command] },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
export async function createRace(page: Page, baseURL: string) {
  const { title, date, kind, notes } = courseRace();
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id, title, date, kind, notes },
  });
  return id;
}
export async function seedCourse(page: Page, baseURL: string, raceId: string) {
  const uploaded = await page.request.post('/api/plugins/race-analysis/uploads/track', {
    headers: { Origin: baseURL },
    multipart: {
      file: {
        name: 'alpine-trail-42.gpx',
        mimeType: 'application/gpx+xml',
        buffer: Buffer.from(syntheticGpx()),
      },
      metadata: JSON.stringify({
        raceId,
        purpose: 'course',
        expectedRevision: 0,
        idempotencyKey: randomUUID(),
      }),
    },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
}
export async function uploadCourse(page: Page, xml: string, replacing = false) {
  await page.getByRole('tab', { name: 'Course', exact: true }).click();
  await page
    .getByRole('button', { name: replacing ? 'Replace GPX' : 'Upload GPX', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX course file', { exact: true }).setInputFiles({
    name: 'alpine-trail-42.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(xml),
  });
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
export async function addReference(
  page: Page,
  baseURL: string,
  raceId: string,
  title: string,
  gpx: string,
) {
  const revisionResponse = await page.request.post('/api/plugins/race-analysis/analysis', {
    headers: { Origin: baseURL },
    data: { raceId },
  });
  expect(revisionResponse.ok(), await revisionResponse.text()).toBe(true);
  const response = await page.request.post('/api/plugins/race-analysis/uploads/track', {
    headers: { Origin: baseURL },
    multipart: {
      file: { name: title + '.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) },
      metadata: JSON.stringify({
        raceId,
        purpose: 'reference',
        title,
        terrain: 3,
        durationSeconds: null,
        expectedRevision: ((await revisionResponse.json()) as { revision: number }).revision,
        idempotencyKey: randomUUID(),
      }),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
export async function addReferences(page: Page, baseURL: string, raceId: string) {
  for (const reference of courseReferences.slice(0, 3))
    await addReference(page, baseURL, raceId, reference.title, syntheticGpx(reference));
}
export async function setNutrition(
  page: Page,
  baseURL: string,
  {
    products = [],
    preferences = '',
    carryCapacityMillilitres = null,
    usualPerHour,
    goalPerHour,
  }: {
    products?: Record<string, unknown>[];
    preferences?: string;
    carryCapacityMillilitres?: number | null;
    usualPerHour?: Record<string, number | null>;
    goalPerHour?: Record<string, number | null>;
  },
) {
  const workspace = await page.request.get('/api/workspace?from=2030-01-01&to=2030-01-07');
  const profile = (await workspace.json()).state.profile;
  await ownerCommand(page, baseURL, {
    action: 'profile.set',
    expectedRevision: profile?.revision ?? null,
    values: {
      nutrition: { products, carryCapacityMillilitres, preferences, usualPerHour, goalPerHour },
    },
  });
}

export async function openPreparationSection(page: Page, name: 'Scenarios' | 'Nutrition') {
  await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
  const fold = page
    .locator('details.race-fold')
    .filter({ has: page.locator('.race-fold-title', { hasText: new RegExp(`^${name}$`) }) });
  if (!(await fold.evaluate((details: HTMLDetailsElement) => details.open)))
    await fold.locator('summary').click();
  await expect(fold).toHaveJSProperty('open', true);
}
export async function openRaceCard(page: Page) {
  await page.getByRole('tab', { name: 'Race day', exact: true }).click();
  await page.getByRole('button', { name: 'Print race card', exact: true }).click();
}
