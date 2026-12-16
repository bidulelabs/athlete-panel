import { randomUUID } from 'node:crypto';
import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { emptyWorkspace, type RaceAnalysis } from '@athlete-panel/contracts';
import { courseRace, courseReferences, syntheticGpx } from '../fixtures/race-analysis';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Synthetic E2E_PASSWORD required.');
const endpoint = '/api/plugins/race-analysis/';

async function signIn(page: Page, theme: string) {
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
async function createRace(page: Page, baseURL: string) {
  const race = { ...courseRace(), id: randomUUID() };
  const values = {
    id: race.id,
    title: race.title,
    date: race.date,
    kind: race.kind,
    notes: race.notes,
  };
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: baseURL },
    data: { idempotencyKey: randomUUID(), commands: [{ action: 'event.create', values }] },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return race.id;
}
async function readAnalysis(page: Page, baseURL: string, raceId: string): Promise<RaceAnalysis> {
  const response = await page.request.post(endpoint + 'analysis', {
    headers: { Origin: baseURL },
    data: { raceId },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function uploadCourse(page: Page, xml: string, replacing = false) {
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
}
async function addReferences(page: Page, baseURL: string, raceId: string) {
  let value = await readAnalysis(page, baseURL, raceId);
  for (const ref of courseReferences) {
    const response = await page.request.post(endpoint + 'uploads/track', {
      headers: { Origin: baseURL },
      multipart: {
        file: {
          name: ref.title + '.gpx',
          mimeType: 'application/gpx+xml',
          buffer: Buffer.from(syntheticGpx(ref)),
        },
        metadata: JSON.stringify({
          raceId,
          purpose: 'reference',
          title: ref.title,
          terrain: 3,
          durationSeconds: null,
          expectedRevision: value.revision,
          idempotencyKey: randomUUID(),
        }),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    value = await readAnalysis(page, baseURL, raceId);
  }
}

for (const theme of ['light', 'dark']) {
  test(`upload, inspect, save terrain and review evidence (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await expect(page.getByText('See what the course asks of you')).toBeVisible();
    await uploadCourse(page, syntheticGpx());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('3 more usable past efforts', { exact: false })).toBeVisible();
    await expect(page.getByText(/Each terrain level adds an illustrative 3.5%/)).toBeVisible();
    const cursorWithoutEstimate = page.getByRole('group', { name: 'At the cursor' });
    await expect(cursorWithoutEstimate.locator('dt', { hasText: 'Moving time' })).toHaveCount(0);
    await expect(cursorWithoutEstimate.locator('dt', { hasText: 'Section' })).toHaveCount(1);
    await addReferences(page, baseURL!, raceId);
    await page.reload();
    await expect(page.locator('.race-finish')).toContainText(/h/);
    await expect(page.getByText(/Planning range/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Slope bands' }).getByRole('listitem')).toHaveCount(
      5,
    );
    await expect(page.locator('.race-slope-strip')).toBeVisible();
    await expect(page.locator('.race-elevation-chart linearGradient')).toHaveCount(0);
    const slider = page.getByRole('slider', { name: 'Course position' });
    const marker = page.getByTestId('route-selection');
    const cursor = page.getByRole('group', { name: 'At the cursor' });
    const fact = (name: string) =>
      cursor.locator('dt', { hasText: name }).locator('xpath=following-sibling::dd');
    const climbing = (await page
      .locator('.race-metrics dt', { hasText: 'Smoothed climbing' })
      .locator('xpath=following-sibling::dd')
      .textContent())!;
    await expect(fact('Distance')).toHaveText('0.0 km');
    await expect(fact('Climbed so far')).toHaveText('+0 m');
    await expect(fact('Descended so far')).toHaveText('−0 m');
    await expect(fact('Moving time')).toHaveText(/^0h 00m 0h 00m to 0h 00m$/);
    await expect(fact('Section')).toHaveText(/^1 of \d+$/);
    await expect(fact('To finish')).toHaveText(new RegExp(`^4[12]\\.\\d km \\+${climbing}$`));
    const before = await marker.getAttribute('cx');
    const slopeMark = page.locator('.race-slope-strip i');
    await expect(slopeMark).toHaveAttribute('style', 'left: 0%;');
    await slider.focus();
    await slider.press('ArrowRight');
    await expect(slider).toHaveValue('1');
    await expect(slopeMark).not.toHaveAttribute('style', 'left: 0%;');
    expect(await marker.getAttribute('cx')).not.toBe(before);
    await expect(slider).toHaveAttribute('aria-valuetext', /, climbed 0 m, descended \d+ m$/);
    const route = page.getByRole('img', { name: /^Course route\. Use/ });
    const box = (await route.boundingBox())!;
    const position = { x: box.width / 2, y: box.height * 0.85 };
    if (info.project.name === 'mobile') await route.tap({ position });
    else await route.click({ position });
    expect(Number(await slider.inputValue())).toBeGreaterThan(100);
    await expect(fact('Distance')).not.toHaveText('0.0 km');
    await expect(fact('Climbed so far')).not.toHaveText('+0 m');
    const routePosition = await slider.inputValue();
    const profile = page.locator('.race-elevation-chart .recharts-wrapper');
    const profileBox = (await profile.boundingBox())!;
    const profilePosition = { x: profileBox.width * 0.8, y: profileBox.height / 2 };
    if (info.project.name === 'mobile') await profile.tap({ position: profilePosition });
    else await profile.click({ position: profilePosition });
    await expect(slider).not.toHaveValue(routePosition);
    const cursorLine = page.locator(
      '.race-elevation-chart .recharts-reference-line line[stroke-dasharray="3 3"]',
    );
    const centerX = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.x + box.width / 2;
    };
    expect(Math.abs((await centerX(slopeMark)) - (await centerX(cursorLine)))).toBeLessThan(2);
    await slider.press('End');
    await expect(fact('Climbed so far')).toHaveText(`+${climbing}`);
    const finishEstimate = (await page.locator('.race-finish').textContent())!;
    await expect(fact('Moving time')).toHaveText(new RegExp(`^${finishEstimate} `));
    await expect(fact('To finish')).toHaveText('0.0 km +0 m');
    await page.getByText('Section by section', { exact: true }).click();
    await expect(page.getByText(/Suggested sections follow the terrain/)).toBeVisible();
    await expect(page.getByText(/^Climb · /).first()).toBeVisible();
    const thirdSection = page.getByRole('button', { name: /^Select section 3/ });
    const thirdSectionStartKilometers = Number(
      (await thirdSection.locator('strong + span').textContent())!.match(/^(\d+\.\d) km–/)![1],
    );
    await thirdSection.click();
    await expect
      .poll(async () =>
        Math.abs(
          Number((await fact('Distance').textContent())!.split(' ')[0]) -
            thirdSectionStartKilometers,
        ),
      )
      .toBeLessThanOrEqual(0.1);
    await expect(fact('Section')).toHaveText(/^3 of \d+$/);
    await page.getByRole('combobox', { name: 'Section 1 terrain', exact: true }).selectOption('5');
    await expect(page.getByText('Preview · unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
    await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
    await page.reload();
    await page.getByText('Section by section', { exact: true }).click();
    await expect(
      page.getByRole('combobox', { name: 'Section 1 terrain', exact: true }),
    ).toHaveValue('5');
    await page.getByText('Section by section', { exact: true }).click();
    await page.mouse.move(-1, -1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `.runtime/race-analysis/overview-${info.project.name}-${theme}.png`,
      fullPage: true,
    });
    await page.getByText('How we worked this out', { exact: true }).click();
    await expect(page.locator('.race-reference-list > li')).toHaveCount(4);
    await expect(page.locator('.race-reference-list > li').first()).toContainText('Predicted');
    await page.getByRole('button', { name: 'Edit Crêtes du Lac', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Moving time (minutes)', { exact: true }).fill('320');
    await page.getByRole('button', { name: 'Save effort', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.locator('.race-reference-list > li').filter({ hasText: 'Crêtes du Lac' }),
    ).toContainText('5h 20m');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `.runtime/race-analysis/evidence-${info.project.name}-${theme}.png`,
      fullPage: true,
    });
    const savedAnalysis = await readAnalysis(page, baseURL!, raceId);
    expect(savedAnalysis.sectionTerrain).toEqual({ [savedAnalysis.sections[0]!.id]: 5 });
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (info.project.name === 'mobile') {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `.runtime/race-analysis/narrow-${theme}.png`,
        fullPage: true,
        scale: 'css',
      });
    }
  });
}

for (const theme of ['light', 'dark']) {
  test(`the route opens full screen, closes with Escape or the close button and gives focus back (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const open = page.getByRole('button', { name: 'Full screen' });
    const inlineRoute = page.getByRole('img', { name: /^Course route\. Use/ });
    const inlineWidth = (await inlineRoute.boundingBox())!.width;
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await open.locator('svg').boundingBox())!.width).toBeLessThanOrEqual(24);

    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Course route' });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole('button', { name: 'Close full screen' });
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);
    const route = dialog.getByRole('img', { name: /^Course route\. Move over/ });
    const routeBox = (await route.boundingBox())!;
    const strokes = await route
      .locator('line')
      .evaluateAll((lines) => lines.map((line) => getComputedStyle(line).stroke));
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes).not.toContain('none');
    const viewport = page.viewportSize()!;
    expect(routeBox.width).toBeGreaterThan(inlineWidth);
    expect(routeBox.width).toBeLessThanOrEqual(viewport.width);
    expect(routeBox.y + routeBox.height).toBeLessThanOrEqual(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const caption = dialog.locator('figcaption');
    const captionBefore = await caption.innerText();
    const position = { x: routeBox.width * 0.9, y: routeBox.height * 0.1 };
    if (info.project.name === 'mobile') await route.tap({ position });
    else await route.click({ position });
    await expect(caption).not.toHaveText(captionBefore);
    const captionAfterPointer = await caption.innerText();
    const dialogSlider = dialog.getByRole('slider', { name: 'Course position' });
    await dialogSlider.focus();
    await dialogSlider.press('End');
    await expect(caption).not.toHaveText(captionAfterPointer);
    await page.screenshot({
      path: `.runtime/race-analysis/full-screen-${info.project.name}-${theme}.png`,
    });

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();

    await open.click();
    await expect(dialog).toBeVisible();
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(page.getByTestId('route-selection')).toBeVisible();
  });
}

test('a stretch measured with Shift and the arrow keys, or by dragging, shows its figures until cleared', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await addReferences(page, baseURL!, raceId);
  await page.reload();
  const slider = page.getByRole('slider', { name: 'Course position' });
  const stretch = page.getByRole('group', { name: /^Stretch from/ });
  const stretchFact = (name: string) =>
    stretch.locator('dt', { hasText: name }).locator('xpath=following-sibling::dd');
  const routeOutline = page.locator('.race-route line[stroke-width="12"]');
  const climbing = (await page
    .locator('.race-metrics dt', { hasText: 'Smoothed climbing' })
    .locator('xpath=following-sibling::dd')
    .textContent())!;
  const finishEstimate = (await page.locator('.race-finish').textContent())!;
  await expect(stretch).toHaveCount(0);
  await slider.focus();
  await slider.press('ArrowRight');
  await expect(stretch).toHaveCount(0);
  await slider.press('Shift+ArrowRight');
  await slider.press('Shift+ArrowRight');
  await slider.press('Shift+ArrowRight');
  await expect(stretch).toBeVisible();
  await expect(stretchFact('Distance')).toHaveText('0.1 km');
  await expect(routeOutline.first()).toBeVisible();
  await slider.press('Shift+ArrowLeft');
  await slider.press('Shift+ArrowLeft');
  await slider.press('Shift+ArrowLeft');
  await expect(stretch).toHaveCount(0);
  await expect(routeOutline).toHaveCount(0);
  await slider.press('Home');
  await slider.press('Shift+End');
  await expect(stretch).toBeVisible();
  await expect(stretchFact('Climb')).toHaveText(`+${climbing}`);
  await expect(stretchFact('Moving time')).toHaveText(new RegExp(`^${finishEstimate} `));
  await expect(stretchFact('Average slope')).toHaveText(/^[+-]?\d+\.\d%$/);
  await page.getByRole('button', { name: 'Clear stretch', exact: true }).click();
  await expect(stretch).toHaveCount(0);
  await expect(routeOutline).toHaveCount(0);
  if (info.project.name === 'mobile') return;
  const profile = page.locator('.race-elevation-chart .recharts-wrapper');
  const box = (await profile.boundingBox())!;
  const at = (share: number) => ({
    x: box.x + box.width * share,
    y: box.y + box.height / 2,
  });
  await page.mouse.move(at(0.3).x, at(0.3).y);
  await page.mouse.down();
  await page.mouse.move(at(0.5).x, at(0.5).y, { steps: 8 });
  await page.mouse.move(at(0.7).x, at(0.7).y, { steps: 8 });
  await page.mouse.up();
  await expect(stretch).toBeVisible();
  const outlinedInProfile = await profile
    .locator('*')
    .evaluateAll(
      (elements) =>
        elements.filter((element) => getComputedStyle(element).outlineStyle !== 'none').length,
    );
  expect(outlinedInProfile).toBe(0);
  const draggedKilometers = Number((await stretchFact('Distance').textContent())!.split(' ')[0]);
  expect(draggedKilometers).toBeGreaterThan(8);
  expect(draggedKilometers).toBeLessThan(25);
  await expect(routeOutline.first()).toBeVisible();
  await page.mouse.click(at(0.2).x, at(0.2).y);
  await expect(stretch).toHaveCount(0);
  await page.mouse.move(at(0.3).x, at(0.3).y);
  await page.mouse.down();
  await page.mouse.move(at(0.6).x, at(0.6).y, { steps: 10 });
  await page.mouse.up();
  await expect(stretch).toBeVisible();
  await page.mouse.move(at(0.4).x, at(0.4).y);
  await page.mouse.down();
  await page.mouse.move(at(0.4).x + 1, at(0.4).y);
  await page.mouse.up();
  await expect(stretch).toHaveCount(0);
});

test('invalid replacement retains the course; missing elevation stays unknown', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await readAnalysis(page, baseURL!, raceId);
  await uploadCourse(page, '<gpx><trk></gpx>', true);
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect((await readAnalysis(page, baseURL!, raceId)).course?.id).toBe(saved.course?.id);
  await page.screenshot({ path: `.runtime/race-analysis/upload-error-${info.project.name}.png` });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await uploadCourse(page, syntheticGpx({ elevation: 'none' }), true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/No elevation in this file/)).toBeVisible();
  await expect(page.locator('.race-metrics')).toContainText('Unknown');
  await expect(page.locator('.race-finish')).toHaveCount(0);
  const cursor = page.getByRole('group', { name: 'At the cursor' });
  const slider = page.getByRole('slider', { name: 'Course position' });
  await expect(cursor.locator('dt', { hasText: 'Altitude' })).toHaveCount(1);
  await expect(cursor.locator('dt', { hasText: 'Climbed so far' })).toHaveCount(0);
  await expect(cursor.locator('dt', { hasText: 'Descended so far' })).toHaveCount(0);
  await uploadCourse(page, syntheticGpx({ ascent: 0 }), true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/No elevation in this file/)).toHaveCount(0);
  await expect(page.locator('.race-metrics')).toContainText('0 m');
  await slider.press('End');
  await expect(cursor).not.toContainText('NaN');
  await expect(cursor.locator('dt', { hasText: 'Climbed so far' })).toHaveCount(1);
  await expect(
    cursor.locator('dt', { hasText: 'Climbed so far' }).locator('xpath=following-sibling::dd'),
  ).toHaveText('+0 m');
  await page
    .locator('.race-profile')
    .screenshot({ path: `.runtime/race-analysis/flat-${info.project.name}.png`, scale: 'css' });
});

test('loading, retry and no-race states stay actionable', async ({ page, baseURL }, info) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let analysisReads = 0;
  await page.route(
    '**' + endpoint + 'analysis',
    async (route) => {
      analysisReads += 1;
      await pending;
      if (analysisReads === 1)
        await route.fulfill({
          status: 502,
          contentType: 'text/html',
          body: '<html><body>Bad gateway</body></html>',
        });
      else await route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
    },
    { times: 2 },
  );
  await page.goto(`/races?race=${raceId}`);
  await expect(page.getByRole('status', { name: 'Loading course analysis' })).toBeVisible();
  release();
  await expect(
    page.getByText('The server did not answer. Try loading the data again.'),
  ).toBeVisible();
  await expect(page.getByText(/may have been saved|Reload saved data/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText('Temporarily unavailable')).toBeVisible();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText('See what the course asks of you')).toBeVisible();
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), state: emptyWorkspace() },
    });
  });
  await page.reload();
  await expect(page.getByText('Add a race to your calendar', { exact: true })).toBeVisible();
  await page.screenshot({ path: `.runtime/race-analysis/no-races-${info.project.name}.png` });
});

test('upload transport rejects anonymous and foreign-origin requests', async ({
  page,
  request,
  baseURL,
}) => {
  const anonymous = await request.post(endpoint + 'uploads/track', {
    headers: { Origin: baseURL! },
  });
  expect(anonymous.status()).toBe(401);
  await signIn(page, 'light');
  const foreign = await page.request.post(endpoint + 'uploads/track', {
    headers: { Origin: 'https://example.invalid' },
  });
  expect(foreign.status()).toBe(403);
});

for (const theme of ['light', 'dark']) {
  test(`a stale terrain draft cannot overwrite saved changes after reload (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page
      .getByRole('group', { name: 'Overall terrain' })
      .getByRole('button', { name: '4 Rocky' })
      .click();
    const current = await readAnalysis(page, baseURL!, raceId);
    const changed = await page.request.post(endpoint + 'settings', {
      headers: { Origin: baseURL! },
      data: {
        raceId,
        expectedRevision: current.revision,
        idempotencyKey: randomUUID(),
        terrain: 2,
        sections: current.sections.map(({ id, toMeters }) => ({ id, toMeters })),
        sectionTerrain: {},
      },
    });
    expect(changed.ok()).toBe(true);
    await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
    await expect(
      page.getByText('The course or references changed.', { exact: false }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Reload saved data', exact: true }).click();
    await expect(
      page.getByText('Saved data reloaded. Review it before saving again.'),
    ).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Overall terrain' }).getByRole('button', { name: '4 Rocky' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect((await readAnalysis(page, baseURL!, raceId)).terrain).toBe(2);
    await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
    await expect(
      page.getByText('The course or references changed.', { exact: false }),
    ).toBeVisible();
    expect((await readAnalysis(page, baseURL!, raceId)).terrain).toBe(2);
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(
      page.getByRole('group', { name: 'Overall terrain' }).getByRole('button', { name: '2 Stony' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page
      .getByRole('group', { name: 'Overall terrain' })
      .getByRole('button', { name: '4 Rocky' })
      .click();
    await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
    await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
    expect((await readAnalysis(page, baseURL!, raceId)).terrain).toBe(4);
  });

  test(`a stale effort draft retains its base revision until the owner uses saved values (${theme})`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, theme);
    const raceId = await createRace(page, baseURL!);
    await addReferences(page, baseURL!, raceId);
    await page.goto(`/races?race=${raceId}`);
    await page.getByRole('button', { name: 'Edit Crêtes du Lac', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('320');
    const current = await readAnalysis(page, baseURL!, raceId);
    const reference = current.references.find((ref) => ref.title === 'Crêtes du Lac')!;
    const response = await page.request.post(endpoint + 'reference-update', {
      headers: { Origin: baseURL! },
      data: {
        raceId,
        expectedRevision: current.revision,
        idempotencyKey: randomUUID(),
        id: reference.id,
        title: reference.title,
        terrain: 4,
        durationSeconds: 340 * 60,
      },
    });
    expect(response.ok()).toBe(true);
    await dialog.getByRole('button', { name: 'Save effort', exact: true }).click();
    await expect(dialog.getByText(/The course or references changed/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
    await expect(
      dialog.getByText('Saved data reloaded. Review it before saving again.'),
    ).toBeVisible();
    await expect(dialog.getByLabel('Moving time (minutes)', { exact: true })).toHaveValue('320');
    await dialog.getByRole('button', { name: 'Save effort', exact: true }).click();
    await expect(dialog.getByText(/The course or references changed/)).toBeVisible();
    expect(
      (await readAnalysis(page, baseURL!, raceId)).references.find((ref) => ref.id === reference.id)
        ?.durationSeconds,
    ).toBe(340 * 60);
    await dialog.getByRole('button', { name: 'Use saved effort', exact: true }).click();
    await expect(dialog.getByLabel('Moving time (minutes)', { exact: true })).toHaveValue('340');
    await expect(dialog.getByRole('combobox', { name: 'Effort terrain', exact: true })).toHaveValue(
      '4',
    );
    await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('330');
    await dialog.getByRole('button', { name: 'Save effort', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      (await readAnalysis(page, baseURL!, raceId)).references.find((ref) => ref.id === reference.id)
        ?.durationSeconds,
    ).toBe(330 * 60);
  });
}

test('merging, moving and splitting sections previews at once and survives a save and a reload', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const suggested = await readAnalysis(page, baseURL!, raceId);
  const rows = page.locator('.race-section-row');
  await page.getByText('Section by section', { exact: true }).click();
  await expect(rows).toHaveCount(suggested.sections.length);
  await page.getByRole('button', { name: 'Merge section 1 with the next', exact: true }).click();
  await expect(page.getByText('Preview · unsaved changes')).toBeVisible();
  await expect(rows).toHaveCount(suggested.sections.length - 1);
  const firstEnd = page.getByLabel('Section 1 end (km)', { exact: true });
  const secondEnd = page.getByLabel('Section 2 end (km)', { exact: true });
  const untouchedEnd = await secondEnd.inputValue();
  await secondEnd.focus();
  await firstEnd.focus();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(secondEnd).toHaveValue(untouchedEnd);
  await firstEnd.fill('3.04');
  await firstEnd.press('Enter');
  await expect(page.getByLabel('Section 1 end (km)', { exact: true })).toHaveValue('3.04');
  await page.getByRole('button', { name: 'Split section 2', exact: true }).click();
  await expect(rows).toHaveCount(suggested.sections.length);
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
  const saved = await readAnalysis(page, baseURL!, raceId);
  expect(saved.sections).toHaveLength(suggested.sections.length);
  expect(saved.sections[0]!.toMeters).toBe(3040);
  expect(saved.sections.at(-1)!.toMeters).toBe(saved.course!.analysis.distanceMeters);
  expect(saved.sections.map((section) => section.id)).not.toEqual(
    suggested.sections.map((section) => section.id),
  );
  await page.reload();
  await page.getByText('Section by section', { exact: true }).click();
  await expect(page.getByLabel('Section 1 end (km)', { exact: true })).toHaveValue('3.04');
  await page.getByRole('button', { name: 'Suggested sections', exact: true }).click();
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
  const reset = await readAnalysis(page, baseURL!, raceId);
  expect(reset.sections.map((section) => section.toMeters)).toEqual(
    suggested.sections.map((section) => section.toMeters),
  );
});

test('adding, editing and removing an effort in the same tab keeps the terrain draft saveable', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await addReferences(page, baseURL!, raceId);
  await page.reload();
  await page
    .getByRole('group', { name: 'Overall terrain' })
    .getByRole('button', { name: '4 Rocky' })
    .click();
  await page.getByText('How we worked this out', { exact: true }).click();
  await page.getByRole('button', { name: 'Add a past effort', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX or FIT effort file', { exact: true }).setInputFiles({
    name: 'col-du-matin.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx({ km: 30, ascent: 1500, seconds: 4 * 3600, salt: 'added' })),
  });
  await dialog.getByRole('button', { name: 'Add effort', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Changes are a preview until saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Crêtes du Lac', exact: true }).click();
  await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('320');
  await dialog.getByRole('button', { name: 'Save effort', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Changes are a preview until saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove Boucle des Sapins', exact: true }).click();
  await page.getByRole('button', { name: 'Remove effort', exact: true }).click();
  await expect(page.locator('.race-reference-list > li')).toHaveCount(4);
  await expect(page.getByText('Changes are a preview until saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await expect(page.getByText('Changes saved. Estimate updated.')).toBeVisible();
  expect((await readAnalysis(page, baseURL!, raceId)).terrain).toBe(4);
});

test('a same-tab effort change does not refresh a terrain draft that another tab made stale', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await addReferences(page, baseURL!, raceId);
  await page.reload();
  await page
    .getByRole('group', { name: 'Overall terrain' })
    .getByRole('button', { name: '4 Rocky' })
    .click();
  const current = await readAnalysis(page, baseURL!, raceId);
  const changed = await page.request.post(endpoint + 'settings', {
    headers: { Origin: baseURL! },
    data: {
      raceId,
      expectedRevision: current.revision,
      idempotencyKey: randomUUID(),
      terrain: 2,
      sections: current.sections.map(({ id, toMeters }) => ({ id, toMeters })),
      sectionTerrain: {},
    },
  });
  expect(changed.ok()).toBe(true);
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await page.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(page.getByText('Saved data reloaded. Review it before saving again.')).toBeVisible();
  await page.getByText('How we worked this out', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit Crêtes du Lac', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('320');
  await dialog.getByRole('button', { name: 'Save effort', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/Your draft is retained; choose Discard changes/)).toBeVisible();
  await page.getByRole('button', { name: 'Save terrain', exact: true }).click();
  await expect(page.getByText('The course or references changed.', { exact: false })).toBeVisible();
  expect((await readAnalysis(page, baseURL!, raceId)).terrain).toBe(2);
});

test('reloading a stale course replacement requires explicit review before retrying', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Replace GPX', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX course file', { exact: true }).setInputFiles({
    name: 'replacement.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx({ km: 44 })),
  });
  const current = await readAnalysis(page, baseURL!, raceId);
  const response = await page.request.post(endpoint + 'settings', {
    headers: { Origin: baseURL! },
    data: {
      raceId,
      expectedRevision: current.revision,
      idempotencyKey: randomUUID(),
      terrain: 2,
      sections: current.sections.map(({ id, toMeters }) => ({ id, toMeters })),
      sectionTerrain: {},
    },
  });
  expect(response.ok()).toBe(true);
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(dialog.getByText(/The course or references changed/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
  await expect(
    dialog.getByText('Saved data reloaded. Review it before saving again.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(dialog.getByText(/The course or references changed/)).toBeVisible();
  expect((await readAnalysis(page, baseURL!, raceId)).course?.id).toBe(current.course?.id);
  await dialog
    .getByRole('button', {
      name: `Use saved version ${current.revision + 1} for this upload`,
      exact: true,
    })
    .click();
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await readAnalysis(page, baseURL!, raceId)).course?.filename).toBe('replacement.gpx');
});

test('a rejected course file shows its reason and no Reload saved data button', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('button', { name: 'Upload GPX', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const chooseFile = (name: string, mimeType: string, content: string) =>
    dialog
      .getByLabel('GPX course file', { exact: true })
      .setInputFiles({ name, mimeType, buffer: Buffer.from(content) });

  await chooseFile('alpine-trail-42.gpx', 'application/gpx+xml', 'not xml');
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(
    dialog.getByText('This file is not valid GPX XML. Export it again and retry.'),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toHaveCount(0);

  await chooseFile('wrong.txt', 'text/plain', 'not a course');
  await dialog.getByRole('button', { name: 'Use this course', exact: true }).click();
  await expect(dialog.getByText('Choose a .gpx course file.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toHaveCount(0);
  expect((await readAnalysis(page, baseURL!, raceId)).course).toBeNull();
});

test('a past effort faster than 2:00/km shows its reason and no Reload saved data button', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a past effort', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('GPX or FIT effort file', { exact: true }).setInputFiles({
    name: 'too-fast.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(syntheticGpx({ km: 30, salt: 'too-fast' })),
  });
  await dialog.getByLabel('Moving time (minutes)', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Add effort', exact: true }).click();
  await expect(dialog.getByText(/Moving time implies faster than 2:00\/km/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toHaveCount(0);
  expect((await readAnalysis(page, baseURL!, raceId)).references).toHaveLength(0);
});

const committedThenReplaced = (status: number, body: string) => async (route: Route) => {
  await route.fetch();
  await route.fulfill({ status, contentType: 'application/json', body });
};
for (const [reply, answer, saved] of [
  ['no reply', (route: Route) => route.abort(), false],
  [
    'an unreadable reply',
    (route: Route) => route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }),
    false,
  ],
  [
    'a server error after it was saved',
    committedThenReplaced(500, JSON.stringify({ error: { code: 'internal', message: 'Failed' } })),
    true,
  ],
  [
    'a success reply that is not a saved result, after it was saved',
    committedThenReplaced(200, JSON.stringify({ unexpected: true })),
    true,
  ],
] as const)
  test(`an upload with ${reply} still offers Reload saved data`, async ({ page, baseURL }) => {
    await signIn(page, 'light');
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await page.route('**' + endpoint + 'uploads/track', answer, { times: 1 });
    await uploadCourse(page, syntheticGpx());
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByText(/The server did not confirm the upload\. The file may have been saved/),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Reload saved data', exact: true }).click();
    await expect(
      dialog.getByText('Saved data reloaded. Review it before saving again.'),
    ).toBeVisible();
    expect((await readAnalysis(page, baseURL!, raceId)).course !== null).toBe(saved);
  });
