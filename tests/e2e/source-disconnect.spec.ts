import { expect, test, type Page } from '@playwright/test';
import type { CorosStatus, IgpsportStatus, WorkspaceEnvelope } from '@athlete-panel/contracts';
import { signIn } from './race-helpers';

// A confirmed change can also start a background refresh of the offline calendar.
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

// Keep the real workspace, contribution slots and forms. Model the saved connections
// without enabling a plugin in the shared fixture or contacting a provider.
async function connectedSource(page: Page, id: 'coros' | 'igpsport', connected: () => boolean) {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope: WorkspaceEnvelope = await response.json();
    const plugin = envelope.plugins.find((item) => item.id === id)!;
    plugin.enabled = true;
    plugin.desiredEnabled = true;
    plugin.managed!.activated = true;
    envelope.activitySources = {
      selected: [id],
      connected: connected() ? [id] : [],
      appleHealth: null,
    };
    await route.fulfill({ response, json: envelope });
  });
  await page.route('**/api/plugins/athlete/choose-activity-source', (route) =>
    route.fulfill({ json: { source: id } }),
  );
}

async function corosFixture(page: Page) {
  const status: CorosStatus = {
    connected: true,
    email: 'athlete@example.com',
    region: 'eu',
    paused: false,
    earliestDate: null,
    lastSync: null,
    lastError: null,
    historyDone: false,
    activities: 0,
    healthDays: 0,
    job: null,
    sleep: { connected: true, lastSync: null, lastError: null },
  };
  await connectedSource(page, 'coros', () => status.connected || status.sleep.connected);
  const changes: string[] = [];
  await page.route('**/api/plugins/coros/*', async (route) => {
    const operation = route.request().url().split('/').pop()!;
    if (operation === 'workout-sync')
      return route.fulfill({
        json: {
          connected: true,
          enabled: false,
          workouts: {},
          orphans: status.sleep.connected ? [] : [{ date: '2026-12-27', title: 'Synthetic ride' }],
        },
      });
    if (operation === 'profile-suggestion') {
      const heartRate = { restingHeartRateBpm: null, runningZones: [] };
      return route.fulfill({
        json: { thresholdHeartRateBpm: null, profile: heartRate, coros: heartRate },
      });
    }
    if (operation !== 'status') {
      changes.push(operation);
      if (operation === 'disconnect') status.connected = false;
      if (operation === 'disconnect' || operation === 'sleep-disconnect')
        status.sleep.connected = false;
    }
    await route.fulfill({ json: status });
  });
  return changes;
}

test('guided COROS sleep disconnection requires confirmation and leaves Training Hub connected', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, 'dark');
  const changes = await corosFixture(page);
  await page.goto('/settings?tab=activity-sources');
  await page.getByRole('button', { name: 'Manage COROS', exact: true }).click();
  await page.getByRole('button', { name: 'Choose import method' }).click();
  await page.getByRole('radio', { name: /Sync sleep and daily health/ }).check();
  await page
    .getByRole('dialog', { name: 'Set up COROS' })
    .getByRole('button', { name: 'Continue' })
    .click();
  const setup = page.getByRole('dialog', { name: 'COROS setup' });
  const disconnect = setup.getByRole('button', { name: 'Disconnect sleep data' });
  await disconnect.click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toContainText(/authorization/);
  await expect(prompt).toContainText('stop tracking workouts');
  if (info.project.name === 'mobile') {
    const buttons = prompt.getByRole('button');
    for (const button of await buttons.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(disconnect).toBeFocused();
  expect(changes).toEqual([]);
  await disconnect.click();
  await prompt.getByRole('button', { name: 'Disconnect sleep data' }).click();
  await expect(
    setup.getByRole('button', { name: 'Connect sleep data', exact: true }),
  ).toBeVisible();
  await setup.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Manage COROS', exact: true })).toBeVisible();
  expect(changes).toEqual(['sleep-disconnect']);
});

test('disconnecting sleep on the COROS page refreshes workouts that need manual removal', async ({
  page,
}) => {
  await signIn(page, 'light');
  const changes = await corosFixture(page);
  await page.goto('/coros');
  const disconnect = page.getByRole('button', { name: 'Disconnect sleep data' });
  const prompt = page.getByRole('alertdialog');
  await disconnect.click();
  await expect(prompt).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(disconnect).toBeFocused();
  expect(changes).toEqual([]);
  await disconnect.click();
  await prompt.getByRole('button', { name: 'Disconnect sleep data' }).click();
  await expect(page.getByText(/Synthetic ride/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
  expect(changes).toEqual(['sleep-disconnect']);
});

async function igpsportFixture(page: Page) {
  const changes: string[] = [];
  const status: IgpsportStatus = {
    connected: true,
    accountLabel: 'Synthetic',
    paused: false,
    lastSyncAt: null,
    importedFrom: null,
    importedTo: null,
    knownRides: 0,
    unimportedRides: 0,
    syncing: false,
    lastRun: null,
    error: null,
  };
  await connectedSource(page, 'igpsport', () => status.connected);
  await page.route('**/api/plugins/igpsport/status', (route) => route.fulfill({ json: status }));
  await page.route('**/api/plugins/igpsport/disconnect', (route) => {
    changes.push('disconnect');
    status.connected = false;
    return route.fulfill({ json: status });
  });
  return changes;
}

for (const id of ['coros', 'igpsport'] as const) {
  test(`the ${id} page asks before removing the saved account`, async ({ page }) => {
    await signIn(page, 'light');
    const changes = await (id === 'coros' ? corosFixture(page) : igpsportFixture(page));
    await page.goto('/' + id);
    const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
    await disconnect.click();
    const prompt = page.getByRole('alertdialog');
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(disconnect).toBeFocused();
    expect(changes).toEqual([]);
    await disconnect.click();
    await prompt.getByRole('button', { name: 'Disconnect', exact: true }).click();
    // The confirmation can temporarily hide the original button from the accessibility tree.
    // Wait for the provider's new form, which only mounts after the workspace refresh.
    const name = id === 'coros' ? 'Connect COROS' : 'Connect iGPSPORT';
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    expect(changes).toEqual(['disconnect']);
  });
}
