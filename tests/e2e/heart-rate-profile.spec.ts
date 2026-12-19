import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function savedProfile(page: Page) {
  const response = await page.request.get('/api/workspace?from=2030-01-01&to=2030-01-07');
  expect(response.ok()).toBe(true);
  return (await response.json()).state.profile;
}

test('Settings saves resting and maximum heart rate and refuses a resting rate at the maximum', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const original = await savedProfile(page);
  try {
    await page.goto('/settings?tab=profile');
    const resting = page.getByRole('spinbutton', { name: /Resting heart rate/ });
    const maximum = page.getByRole('spinbutton', { name: /Maximum heart rate/ });
    const save = page.getByRole('button', { name: 'Save profile', exact: true });
    await resting.fill('47');
    await maximum.fill('196');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect(await savedProfile(page)).toMatchObject({
      restingHeartRateBpm: 47,
      maxHeartRateBpm: 196,
      displayName: original.displayName,
      heartRateZones: original.heartRateZones,
      weeklyAvailability: original.weeklyAvailability,
    });
    await resting.fill('110');
    await maximum.fill('110');
    await save.click();
    await expect(
      page.getByText('Resting heart rate must be lower than maximum heart rate.'),
    ).toBeVisible();
    await resting.fill('');
    await maximum.fill('');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect(await savedProfile(page)).toMatchObject({
      restingHeartRateBpm: null,
      maxHeartRateBpm: null,
    });
  } finally {
    const current = await savedProfile(page);
    const values = {
      restingHeartRateBpm: original.restingHeartRateBpm ?? null,
      maxHeartRateBpm: original.maxHeartRateBpm ?? null,
    };
    const response = await page.request.post('/api/plugins/training/mutate', {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        idempotencyKey: randomUUID(),
        commands: [{ action: 'profile.set', expectedRevision: current.revision, values }],
      },
    });
    expect(response.ok()).toBe(true);
  }
});

test('Settings records where a threshold comes from and shows it with the value', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const original = await savedProfile(page);
  try {
    await page.goto('/settings?tab=profile');
    const save = page.getByRole('button', { name: 'Save profile', exact: true });
    await page.getByRole('spinbutton', { name: /Maximum heart rate/ }).fill('178');
    await page.getByLabel('Source of maximum heart rate').selectOption('tested');
    await page.getByLabel('Date of maximum heart rate').fill('2026-03-12');
    await page.getByLabel('Source of heart-rate zones').selectOption('device_estimate');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect(await savedProfile(page)).toMatchObject({
      maxHeartRateBpm: 178,
      thresholdSources: {
        maxHeartRate: { source: 'tested', date: '2026-03-12' },
        heartRateZones: { source: 'device_estimate', date: null },
      },
    });
    await expect(page.getByText(/^178 bpm · Tested on 12 Mar/)).toBeVisible();
    await expect(page.locator('p', { hasText: /^Device estimate$/ })).toBeVisible();

    await page.getByRole('spinbutton', { name: /Maximum heart rate/ }).fill('');
    await page.getByLabel('Source of maximum heart rate').selectOption('entered');
    await save.click();
    await expect(page.getByText('Record a source only for a value that is set.')).toBeVisible();
    await page.getByLabel('Source of maximum heart rate').selectOption('');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect((await savedProfile(page)).thresholdSources).toEqual({
      heartRateZones: { source: 'device_estimate', date: null },
    });
  } finally {
    const current = await savedProfile(page);
    const response = await page.request.post('/api/plugins/training/mutate', {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'profile.set',
            expectedRevision: current.revision,
            values: {
              maxHeartRateBpm: original.maxHeartRateBpm ?? null,
              thresholdSources: original.thresholdSources ?? {},
            },
          },
        ],
      },
    });
    expect(response.ok()).toBe(true);
  }
});

test('Settings forgets the source of a threshold edited without its source and keeps the others', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const original = await savedProfile(page);
  try {
    await page.goto('/settings?tab=profile');
    const save = page.getByRole('button', { name: 'Save profile', exact: true });
    const maximum = page.getByRole('spinbutton', { name: /Maximum heart rate/ });
    const maximumSource = page.getByLabel('Source of maximum heart rate');
    const maximumDate = page.getByLabel('Date of maximum heart rate');
    await expect(maximumDate).toBeDisabled();
    await maximum.fill('178');
    await maximumSource.selectOption('tested');
    await expect(maximumDate).toBeEnabled();
    await maximumDate.fill('2026-03-12');
    await page.getByRole('spinbutton', { name: /Resting heart rate/ }).fill('48');
    await page.getByLabel('Source of resting heart rate').selectOption('entered');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect((await savedProfile(page)).thresholdSources).toEqual({
      maxHeartRate: { source: 'tested', date: '2026-03-12' },
      restingHeartRate: { source: 'entered', date: null },
    });

    await maximum.fill('181');
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Profile saved.');
    expect(await savedProfile(page)).toMatchObject({
      maxHeartRateBpm: 181,
      thresholdSources: { restingHeartRate: { source: 'entered', date: null } },
    });
    expect((await savedProfile(page)).thresholdSources).not.toHaveProperty('maxHeartRate');
    await expect(maximumSource).toHaveValue('');
    await expect(maximumDate).toBeDisabled();
  } finally {
    const current = await savedProfile(page);
    const response = await page.request.post('/api/plugins/training/mutate', {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'profile.set',
            expectedRevision: current.revision,
            values: {
              restingHeartRateBpm: original.restingHeartRateBpm ?? null,
              maxHeartRateBpm: original.maxHeartRateBpm ?? null,
              thresholdSources: original.thresholdSources ?? {},
            },
          },
        ],
      },
    });
    expect(response.ok()).toBe(true);
  }
});
