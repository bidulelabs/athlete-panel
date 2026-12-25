/** Capture one side of a PR on the explicitly selected, isolated build. No upload or commit. */
import { execFileSync } from 'node:child_process';
import { chromium, expect, type Browser } from '@playwright/test';
import { mkdir, mkdtemp, readFile, realpath, rename, writeFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { requireSyntheticServer } from '../tests/e2e/setup';
import { signIn } from '../tests/support/browser-login';
import {
  devices,
  captureRoot,
  reviewPath,
  reviewSchema,
  screenshot,
  pairs,
  comparisonsFile,
  reviewPlan,
  themes,
  viewports,
  type Device,
  type Review,
} from './lib/ui-review';

async function capture(
  browser: Browser,
  origin: string,
  scene: Review['after'],
  device: Device,
  theme: (typeof themes)[number],
) {
  const page = await browser.newPage({
    baseURL: origin,
    viewport: viewports[device],
    isMobile: device === 'mobile',
    hasTouch: device === 'mobile',
    deviceScaleFactor: 1,
    colorScheme: theme,
    timezoneId: 'Europe/Paris',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  try {
    page.setDefaultTimeout(10000);
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const target = new URL(scene.path, origin);
    if (target.origin !== origin)
      throw new Error('Review scenes must stay on the synthetic server.');
    if (target.pathname === '/login') {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
    } else {
      await signIn(page, theme);
    }
    const response = await page.goto(target.href);
    if (!response?.ok() || new URL(page.url()).pathname !== target.pathname)
      throw new Error(`Could not open ${scene.path} on the selected build.`);
    for (const selector of scene.click ?? []) await page.locator(selector).click();
    const ready = page.locator(scene.ready);
    await expect(ready).toBeVisible();
    await ready.scrollIntoViewIfNeeded();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ animations: 'disabled', scale: 'css', caret: 'hide' });
  } finally {
    await page.close();
  }
}

const [path, side, ...extra] = process.argv.slice(2);
const url = process.env.PLAYWRIGHT_BASE_URL;
if (!url || !reviewPath.test(path) || !['before', 'after'].includes(side) || extra.length)
  throw new Error(
    'Set PLAYWRIGHT_BASE_URL and run pnpm ui:capture docs/images/<slug>/ui-review.json before|after',
  );
await requireSyntheticServer(url);
const origin = new URL(url).origin;
const directory = dirname(path);
const head = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' }).trim();
const output = captureRoot(head) + '/' + directory;
async function readConfig(file: string) {
  if ((await realpath(file)) !== resolve(await realpath('.'), file))
    throw new Error('Use a regular review file inside docs/images.');
  const text = await readFile(file, 'utf8');
  if (text !== execFileSync('git', ['show', head + ':' + file], { encoding: 'utf8' }))
    throw new Error('Commit the capture recipe before capturing ' + file);
  return JSON.parse(text);
}
const scenes = reviewSchema.parse(await readConfig(path));
const review = reviewPlan(
  scenes,
  scenes.interaction || scenes.empty
    ? await readConfig(directory + '/' + comparisonsFile)
    : undefined,
);
const states = pairs.map(([before, after]) => (side === 'before' ? before : after));
if (!states.some((state) => review[state]))
  throw new Error('Define a before scene to capture the base build.');
const staged: string[] = [];
await mkdir(output, { recursive: true });
if ((await realpath(output)) !== resolve(await realpath('.'), output))
  throw new Error('Use a regular capture directory.');
const temp = await mkdtemp('.runtime/ui-review-');
let browser: Browser | undefined;
try {
  browser = await chromium.launch();
  for (const state of states) {
    const scene = review[state];
    if (!scene) continue;
    for (const device of devices)
      for (const theme of themes) {
        const file = screenshot(state, device, theme);
        const image = await capture(browser, origin, scene, device, theme);
        await writeFile(`${temp}/${file}`, image, { flag: 'wx' });
        staged.push(file);
      }
  }
  for (const file of staged) await rename(`${temp}/${file}`, `${output}/${file}`);
  console.log(
    `Captured ${staged.length} screenshots in ${output}. Inspect the captures before publishing.`,
  );
} finally {
  try {
    await browser?.close();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
