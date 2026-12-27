import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import review from '../../docs/images/garmin-workout-matches/ui-review.json' with { type: 'json' };
import {
  captureRoot,
  screenshot,
  viewports,
  themes,
  type Device,
} from '../../scripts/lib/ui-review';

// Like the inspector callback test, mount a real component on a Playwright-only
// path. Use the isolated build's global CSS and the component's own bundled CSS.
async function install(page: Page, theme: string) {
  const bundle = await build({
    entryPoints: ['tests/fixtures/garmin-match-review.tsx'],
    bundle: true,
    write: false,
    outdir: 'out',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.goto('/login');
  const styles = await page
    .locator('link[rel="stylesheet"]')
    .evaluateAll((links) => links.map((l) => l.outerHTML).join(''));
  expect(styles).toContain('stylesheet');
  const css = bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text;
  const js = bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text;
  await page.route('/__fixtures/garmin-matches*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en" data-theme="${theme}"><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles}<style>${css}</style></head><body><div id="root"></div><script src="/__fixtures/match.js"></script></body></html>`,
    }),
  );
  await page.route('/__fixtures/match.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: js }),
  );
}

for (const theme of themes) {
  test(`compare, choose and skip Garmin activities locally in ${theme}`, async ({ page }, info) => {
    const device = info.project.name as Device;
    await page.setViewportSize(viewports[device]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await install(page, theme);
    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' || new URL(req.url()).pathname.startsWith('/api/'))
        writes.push(req.url());
    });
    await page.goto(review.after.path);
    const correct = page.getByRole('checkbox', { name: 'Change workout sport to Running' });
    const river = page.getByRole('radio', { name: /River path/ });
    const town = page.getByRole('radio', { name: /Town loop/ });
    await expect(river).toBeDisabled();
    await expect(page.getByText('Shortened for a meeting', { exact: false })).toBeVisible();
    const compare = page.getByRole('button', { name: 'Compare', exact: true });
    await compare.click();
    await expect(page.getByRole('table')).toContainText('Does not match the workout sport');
    await expect(page.getByRole('button', { name: /Choose/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to review' }).click();
    await correct.check();
    await expect(river).toBeEnabled();
    await expect(river).not.toBeChecked();
    await expect(town).not.toBeChecked();
    await compare.focus();
    await page.keyboard.press('Enter');
    const table = page.getByRole('table');
    await expect(table).toContainText('07:12');
    await expect(table).toContainText('18:06');
    await expect(table).toContainText('0 m');
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    await compare.click();
    await page.getByRole('button', { name: /Choose River path/ }).click();
    await expect(river).toBeChecked();
    await expect(page.locator('.garmin-replacement')).toContainText('40m → 42m');
    await expect(page.locator('output')).toContainText('Planned 2h 45m');
    await expect(page.locator('output')).toContainText('Actual 4h 4m → 3h 24m');
    await town.check();
    await expect(page.locator('.garmin-replacement')).toContainText('25 m ascent → 0 m ascent');
    await correct.uncheck();
    await expect(town).toBeDisabled();
    await expect(town).not.toBeChecked();
    await correct.check();
    await town.check();
    await page.getByRole('button', { name: 'Skip match' }).click();
    await expect(page.locator('output')).toContainText('4h 4m → 4h 4m');
    await page.getByRole('button', { name: 'Revisit' }).click();
    await expect(correct).not.toBeChecked();
    await page.goto(review.after.path + '?case=conflict');
    await expect(page.getByRole('radio', { name: /Park loop/ })).toBeDisabled();
    await expect(page.getByText('Already linked to another workout')).toBeVisible();
    await expect(page.getByText('Ascent unknown')).toBeVisible();
    await page.goto(review.after.path + '?case=single');
    await expect(page.getByRole('radio')).toHaveCount(1);
    await page.getByRole('radio').check();
    await expect(page.locator('.garmin-replacement')).toContainText('45m → 46m');
    expect(writes).toEqual([]);

    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    for (const state of ['after', 'interaction', 'empty'] as const) {
      const scene = review[state];
      await page.goto(scene.path);
      if ('click' in scene)
        for (const selector of scene.click) await page.locator(selector).click();
      const ready = page.locator(scene.ready);
      await expect(ready).toBeVisible();
      await ready.scrollIntoViewIfNeeded();
      expect(
        await page
          .locator('[role="dialog"]:visible')
          .evaluateAll((nodes) =>
            nodes.every(
              (node) =>
                node.scrollWidth <= node.clientWidth &&
                node.getBoundingClientRect().bottom <= innerHeight + 1,
            ),
          ),
      ).toBe(true);
      await page.screenshot({
        path: `${captureRoot(head)}/docs/images/garmin-workout-matches/${screenshot(state, device, theme)}`,
        animations: 'disabled',
        scale: 'css',
        caret: 'hide',
      });
    }
  });
}
