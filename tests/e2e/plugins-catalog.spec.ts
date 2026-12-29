import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/browser-login';

async function checkLayout(page: Page, mobile: boolean) {
  const size = page.viewportSize()!;
  for (const width of mobile ? [320, 360, 390, size.width] : [size.width]) {
    await page.setViewportSize({ ...size, width });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (!mobile) continue;
    // The switch's extended hit area is checked separately in phone-tap-targets.
    const short = await page
      .locator('.plugins-page :is(a,button:not([role=switch]),input,summary):visible')
      .evaluateAll((controls) =>
        controls
          .filter((e) => {
            const { width, height } = e.getBoundingClientRect();
            return Math.min(width, height) < 44;
          })
          .map((e) => e.getAttribute('aria-label') ?? e.textContent),
      );
    expect(short, `Small targets at ${width}px`).toEqual([]);
  }
}

for (const theme of ['light', 'dark']) {
  test(`finds cycling tools and inspects required plugins in ${theme}`, async ({ page }, info) => {
    const mobile = info.project.name === 'mobile';
    await signIn(page, theme);
    await page.goto('/plugins');
    const catalog = page.locator('.plugins-page');
    const search = catalog.getByRole('searchbox', { name: 'Find a plugin' });
    const core = catalog.getByRole('button', { name: /^Core workspace/ });
    const rows = catalog.locator('.plugin-row');
    const names = catalog.locator('.plugin-identity strong');
    const agent = rows.filter({ has: page.getByText('Agent workspace', { exact: true }) });
    const status = catalog.getByRole('group', { name: 'Status' });
    await expect(catalog.locator('.plugin-group h2, .plugin-core h2')).toHaveText([
      'Data integrations',
      'Cycling',
      'Insights & tools',
      /Core workspace.*5 required plugins always on/,
    ]);
    await expect(core).toHaveAttribute('aria-expanded', 'false');
    await expect(agent).toHaveCount(0);
    await expect(rows).toHaveCount(10);
    await expect(status.getByRole('button', { name: /^All 15/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await checkLayout(page, mobile);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: `.runtime/plugins-review/catalog-${info.project.name}-${theme}.png`,
      scale: 'css',
    });

    await catalog.getByRole('button', { name: 'Create with agent' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create a plugin' });
    await expect(dialog.getByRole('button', { name: 'Copy agent request' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('/');
    await expect(search).toBeFocused();
    await search.fill('cycling');
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await page.keyboard.press('Tab');
    const all = status.getByRole('button', { name: /^All/ });
    await expect(all).toBeFocused();
    await expect(all).toHaveCSS('outline-style', 'solid');
    await core.press('Enter');
    await expect(core).toHaveAttribute('aria-expanded', 'true');
    await expect(agent.getByText('Required', { exact: true })).toBeVisible();
    await expect(agent.getByRole('switch')).toHaveCount(0);
    await expect(agent.getByRole('button')).toHaveCount(1);
    const details = agent.getByRole('button', { name: 'Details for Agent workspace' });
    await details.press('Space');
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(agent.getByText(/^v\d+\.\d+\.\d+$/)).toBeVisible();
    await expect(agent.getByText('Required foundation')).toBeVisible();
    await expect(agent.locator('dl')).toContainText('Requires');
    await expect(agent.locator('dl')).toContainText('Athlete');
    await checkLayout(page, mobile);
    await core.press('Enter');
    await search.fill('agent-bridge');
    await expect(core).toHaveAttribute('aria-expanded', 'true');
    await expect(names).toHaveText(['Agent workspace']);
    await catalog.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toBeFocused();
    await expect(core).toHaveAttribute('aria-expanded', 'false');

    const cycling = catalog.getByRole('button', { name: 'Cycling', exact: true });
    await core.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await cycling.click();
    await expect(cycling).toHaveAttribute('aria-pressed', 'true');
    await expect(names).toHaveText([
      'iGPSPORT import',
      'Cycling ZWO export',
      'Smart trainer control',
    ]);
    await expect(rows.first()).toBeInViewport();
    const toolbar = await catalog.getByRole('search').boundingBox();
    expect((await rows.first().boundingBox())!.y).toBeGreaterThanOrEqual(
      toolbar!.y + toolbar!.height,
    );
    await expect(rows.locator('.plugin-sport')).toHaveText(['Cycling', 'Cycling', 'Cycling']);
    await status.getByRole('button', { name: /^Available/ }).click();
    await expect(rows.locator('.plugin-status:not([data-tone="muted"])')).toHaveCount(0);
    await search.fill('no matching tool');
    await expect(rows).toHaveCount(0);
    await catalog.getByRole('button', { name: 'Reset filters' }).click();
    await expect(search).toHaveValue('');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(cycling).toHaveAttribute('aria-pressed', 'false');
    await status.getByRole('button', { name: /^Enabled/ }).click();
    await expect(rows.locator('.plugin-status[data-tone="muted"]')).toHaveCount(0);
    const garmin = rows.filter({ hasText: 'Garmin import' });
    await garmin.getByRole('link', { name: 'Open Activity sources' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=activity-sources$/);
    await expect(
      page.getByRole(mobile ? 'heading' : 'tabpanel', { name: 'Activity sources', exact: true }),
    ).toBeVisible();
  });
}
