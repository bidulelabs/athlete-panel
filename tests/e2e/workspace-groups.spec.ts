import { emptyWorkspace, importProviderSchema, type PluginInfo } from '@athlete-panel/contracts';
import { expect, test, type Page } from '@playwright/test';
import { isPluginWrite } from '../support/plugin-write';
import { navigate, primaryNavigation } from './navigation';
import { signIn } from './race-helpers';

const selected = (page: Page) => primaryNavigation(page).locator('a[aria-current="page"]');
const subpage = (page: Page) => page.locator('.workspace-pages [aria-current="page"]');

test('group and page selection follow deep links, reload and history without writes', async ({
  page,
}) => {
  await signIn(page, 'light');
  const writes: string[] = [];
  page.on('request', (request) => {
    if (isPluginWrite(request)) writes.push(request.url());
  });
  await page.goto('/charts?period=4#estimated-training-load');
  await expect(selected(page)).toHaveAccessibleName('Progress');
  await expect(subpage(page)).toHaveText('Training');
  await expect(page.getByRole('combobox', { name: 'Period' })).toHaveValue('4');
  await page
    .getByRole('navigation', { name: 'Progress pages' })
    .getByRole('link', { name: 'Health & Recovery' })
    .press('Enter');
  await expect(subpage(page)).toHaveText('Health & Recovery');
  await page.getByRole('radio', { name: '90 days', exact: true }).click();
  await page.goBack();
  await expect(page).toHaveURL(/\/charts\?period=4#estimated-training-load$/);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Period' })).toHaveValue('4');
  await page.goForward();
  await expect(subpage(page)).toHaveText('Health & Recovery');
  await navigate(page, 'Races', true);
  await expect(selected(page)).toHaveAccessibleName('Season');
  await expect(subpage(page)).toHaveText('Races');
  await navigate(page, 'Activities', true);
  await expect(selected(page)).toHaveAccessibleName('Calendar');
  await expect(subpage(page)).toHaveText('Activities');
  await navigate(page, 'Plugins', true);
  await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  if (await page.locator('.phone-navigation').isVisible())
    await expect(selected(page)).toHaveCount(0);
  else await expect(selected(page)).toHaveAccessibleName('Settings');
  await navigate(page, 'Assistant', true);
  await expect(selected(page)).toHaveAccessibleName('Assistant');
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('Plugins follows Activity sources and restores keyboard focus through history', async ({
  page,
}) => {
  let pending = true;
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    envelope.plugins[0].pending = pending;
    await route.fulfill({ response, json: envelope });
  });
  await signIn(page, 'dark');
  await navigate(page, 'Settings', true);
  const directory = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  await expect(directory.locator('strong')).toHaveText([
    'Athlete profile',
    'Coaching',
    'App status',
    'Activity sources',
    'Plugins',
  ]);
  const plugins = directory.getByRole('link', { name: /^Plugins/ });
  await expect(plugins).toHaveAttribute('href', '/plugins');
  await expect(plugins).toHaveAccessibleDescription('A plugin change is waiting');
  await expect(plugins.locator('.nav-dot')).toBeVisible();
  await directory.getByRole('link', { name: /^Activity sources/ }).focus();
  await page.keyboard.press('Tab');
  await expect(plugins).toBeFocused();
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { level: 1, name: 'Plugins' });
  const back = page.getByRole('link', { name: 'Back to Settings' });
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/\/plugins$/);
  await expect(back).toHaveAttribute('href', '/settings');
  await page.goBack();
  await expect(plugins).toBeFocused();
  await page.goForward();
  await expect(heading).toBeFocused();
  pending = false;
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Find a plugin' })).toBeVisible();
  await back.press('Enter');
  await expect(plugins).toBeFocused();
  await expect(plugins.locator('.nav-dot')).toHaveCount(0);
  await expect(plugins).not.toHaveAttribute('aria-describedby');
  await page.unrouteAll({ behavior: 'wait' });
});

test('single children work on an empty account and disabled routes recover through Plugins', async ({
  page,
}) => {
  const disabled = new Set(['charts', 'race-analysis', 'activity-records']);
  const omitted = new Set<string>();
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const envelope = await response.json();
    await route.fulfill({
      response,
      json: {
        ...envelope,
        state: emptyWorkspace(),
        plugins: envelope.plugins
          .filter((plugin: PluginInfo) => !omitted.has(plugin.id))
          .map((plugin: PluginInfo) =>
            disabled.has(plugin.id) ? { ...plugin, enabled: false, desiredEnabled: false } : plugin,
          ),
      },
    });
  });
  await signIn(page, 'dark');
  await expect(page.locator('.calendar-day')).toHaveCount(21);
  const main = primaryNavigation(page);
  const progress = main.getByRole('link', { name: 'Progress', exact: true });
  await expect(progress).toHaveAttribute('href', '/health');
  await expect(main.getByRole('link', { name: 'Season', exact: true })).toHaveAttribute(
    'href',
    '/plans',
  );
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  await progress.click();
  await expect(page).toHaveURL(/\/health$/);
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  disabled.add('health');
  await page.reload();
  await expect(page.getByText('This workspace is not available')).toBeVisible();
  await expect(progress).toHaveCount(0);
  await page
    .locator('main')
    .getByRole('button', { name: /Plugins/i })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
  await expect(page.locator('.workspace-pages')).toHaveCount(0);
  for (const id of importProviderSchema.options) disabled.add(id);
  await page.getByRole('link', { name: 'Back to Settings' }).click();
  await page.reload();
  await page.getByRole('link', { name: /^Activity sources/ }).click();
  // Bundled providers stay visible, but Activity history is a required dependency.
  await expect(page.getByRole('button', { name: /^(Re-enable|Set up) Garmin$/ })).toBeDisabled();
  await expect(page.getByText('Enable Activity history first.').first()).toBeVisible();
  // The empty state belongs to a build that omits all import providers.
  for (const id of importProviderSchema.options) omitted.add(id);
  await page.reload();
  await expect(
    page.getByText('Enable an activity import plugin in Plugins to add a source.'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Back to Settings' }).click();
  await page.getByRole('link', { name: /^Plugins/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
  disabled.clear();
  omitted.clear();
  await page.reload();
  await expect(progress).toHaveAttribute('href', '/charts');
  await progress.click();
  await expect(subpage(page)).toHaveText('Training');
  await expect(page.getByRole('link', { name: 'Health & Recovery', exact: true })).toBeVisible();
  await page.unrouteAll({ behavior: 'wait' });
});

test('the phone bar grows with text and leaves the last day and keyboard focus reachable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signIn(page, 'light');
  const bar = primaryNavigation(page);
  const links = bar.getByRole('link');
  await expect(links).toHaveText(['Calendar', 'Season', 'Progress', 'Assistant']);
  await expect(page.locator('a a')).toHaveCount(0);
  await expect(bar).toHaveCSS('height', '56px');
  const account = page.getByRole('button', { name: /^Account menu/ });
  await account.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Account menu' });
  await expect(menu).toBeVisible();
  await page.locator('.mobile-bar .brand').click();
  await expect(menu).toBeHidden();
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeGreaterThan(56);
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
    expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const label = link.locator('span').first();
    expect(
      await label.evaluate(
        (el) =>
          el.getBoundingClientRect().height <=
          Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
      ),
    ).toBe(true);
  }
  await expect(page.locator('.calendar-day')).toHaveCount(21);
  const last = page.locator('.calendar-day').last();
  await last.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await expect
    .poll(async () => {
      const box = (await last.boundingBox())!;
      return box.y + box.height - (await bar.boundingBox())!.y;
    })
    .toBeLessThanOrEqual(1);
  await navigate(page, 'Activities');
  const search = page.getByRole('textbox', { name: 'Search activities' });
  await search.focus();
  await page.setViewportSize({ width: 320, height: 440 });
  await search.scrollIntoViewIfNeeded();
  await expect(search).toBeFocused();
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect(links).toHaveText(['Calendar', 'Season', 'Progress', 'Assistant']);
    await navigate(page, 'Calendar');
    await expect(page.locator('.calendar-day')).toHaveCount(21);
    for (const control of await page.locator('.mobile-bar button, .calendar-sticky button').all()) {
      const bounds = (await control.boundingBox())!;
      expect(Math.min(bounds.height, bounds.width)).toBeGreaterThanOrEqual(44);
    }
  }
});

test('the visual keyboard leaves Activities search visible before the first keystroke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'light');
  await navigate(page, 'Activities');
  const search = page.getByRole('textbox', { name: 'Search activities' });
  await search.focus();
  // iOS can shrink only the visual viewport while the layout viewport stays tall.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, 'height', { value: 420, configurable: true });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  const bar = primaryNavigation(page);
  const bounds = (await bar.boundingBox())!;
  expect(bounds.y + bounds.height).toBeCloseTo(420, 0);
  const input = (await search.boundingBox())!;
  expect(input.y).toBeGreaterThanOrEqual(56);
  expect(input.y + input.height).toBeLessThanOrEqual(bounds.y);
  await expect(search).toBeFocused();
  await page.evaluate(() => {
    Reflect.deleteProperty(visualViewport!, 'height');
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(bar).toBeInViewport({ ratio: 1 });
  await navigate(page, 'Races');
  const races = page
    .getByRole('navigation', { name: 'Season pages' })
    .getByRole('link', { name: 'Races' });
  expect((await races.boundingBox())!.width).toBeGreaterThanOrEqual(44);
});
