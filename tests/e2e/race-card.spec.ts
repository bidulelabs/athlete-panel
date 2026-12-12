import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { syntheticGpx } from '../fixtures/race-analysis';
import {
  addReferences,
  createRace,
  ownerCommand,
  setNutrition,
  signIn,
  uploadCourse,
} from './race-helpers';

const stopTitles = (page: Page) => page.locator('.race-card-stop-head h3');
const stopNamed = (page: Page, name: string) =>
  page.locator('.race-card-node').filter({ has: page.getByRole('heading', { name }) });
const openRaceCard = (page: Page) =>
  page.getByRole('tab', { name: 'Race card', exact: true }).click();
const station = (name: string, distanceMeters: number, values = {}) => ({
  id: randomUUID(),
  name,
  distanceMeters,
  cutoff: null,
  stopSeconds: 240,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  source: '',
  verified: true,
  ...values,
});

for (const theme of ['light', 'dark']) {
  test(`plans a whole race on the card, downloads it and prints it by keyboard (${theme})`, async ({
    page,
    baseURL,
  }, testInfo) => {
    await signIn(page, theme);
    const gelId = randomUUID();
    await setNutrition(page, baseURL!, {
      products: [
        {
          id: gelId,
          name: 'Synthetic gel',
          kind: 'gel',
          carbohydrateGrams: 25,
          fluidMillilitres: null,
          sodiumMilligrams: null,
          caffeineMilligrams: null,
          source: 'label',
          tolerance: 'comfortable',
        },
      ],
      carryCapacityMillilitres: 1000,
    });
    const raceId = await createRace(page, baseURL!);
    await page.goto(`/races?race=${raceId}`);
    await uploadCourse(page, syntheticGpx());
    await addReferences(page, baseURL!, raceId);
    const analysis = await page.request.post('/api/plugins/race-analysis/analysis', {
      headers: { Origin: baseURL! },
      data: { raceId },
    });
    const { course } = (await analysis.json()) as { course: { id: string } };
    await ownerCommand(page, baseURL!, {
      action: 'racePlan.create',
      values: {
        eventId: raceId,
        courseId: course.id,
        target: 'Finish comfortably',
        briefing: 'Easy start. Protect the final climb.',
        startTime: '07:00',
        finishCutoff: { dayOffset: 0, time: '15:00' },
        stations: [
          station('Les Pins', 9000, { action: 'Refill both bottles' }),
          station('La Combe', 19000, { action: 'Refill water', verified: false }),
          station('Grand Col', 28000, {
            action: 'Collect the drop bag',
            cutoff: { dayOffset: 0, time: '12:45' },
            dropBag: [{ productId: gelId, servings: 2 }],
          }),
          station('Le Refuge', 35000, { action: 'Top up water' }),
        ],
        nutrition: {
          targets: {
            carbohydrateGramsPerHour: 50,
            fluidMillilitresPerHour: 500,
            sodiumMilligramsPerHour: null,
          },
          schedule: [{ productId: gelId, servings: 1, everyMinutes: 30 }],
          cues: [{ when: 'Final climb', text: 'Take a gel at the foot of it' }],
          daysBefore: 'Not on the card',
          breakfast: 'Rice and honey, two hours before the start',
          recovery: 'Drink and eat within thirty minutes of the finish',
        },
      },
    });
    await page.goto(`/races?race=${raceId}`);

    await page.getByRole('tab', { name: 'Course', exact: true }).focus();
    for (const name of ['Preparation', 'Race day', 'Scenarios', 'Nutrition', 'Race card']) {
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
    await expect(page.getByRole('tab', { name: 'Race card', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('ArrowLeft');
    const sheet = page.getByRole('article', { name: 'Race card', exact: true });
    await expect(sheet).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your race card' })).toHaveCount(0);
    await expect(page.locator('.race-card-foot')).toBeHidden();
    await expect(page.locator('.race-card-print-title')).toBeHidden();
    await expect(stopTitles(page)).toHaveText([
      /^Start$/,
      /^Les Pins ?9\.0 km$/,
      /^La Combe ?19\.0 km$/,
      /^Grand Col ?28\.0 km$/,
      /^Le Refuge ?35\.0 km$/,
      /^Finish ?42\.0 km$/,
    ]);
    await expect(page.getByText('Expected finish', { exact: true })).toBeVisible();
    await expect(page.locator('.race-card-finish')).toHaveText(/^\d\d:\d\d$/);
    await expect(page.locator('.race-card-sub')).toHaveText(
      /^Start 07:00 · likely between \d\d:\d\d and \d\d:\d\d$/,
    );
    await expect(page.locator('.race-card-assumption')).toHaveCount(0);
    await expect(
      page
        .getByRole('article', { name: 'Race card' })
        .getByText('Easy start. Protect the final climb.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    await expect(page.locator('.race-card-note').first()).toHaveText(
      'BreakfastRice and honey, two hours before the start',
    );
    await expect(page.locator('.race-card-note').last()).toHaveText(
      'RecoveryDrink and eat within thirty minutes of the finish',
    );
    await expect(page.getByText('Not on the card')).toHaveCount(0);
    await expect(page.locator('.race-card-cues li')).toHaveText(
      'Final climbTake a gel at the foot of it',
    );
    await expect(page.locator('.race-card-rates > div')).toHaveText([
      'Carbohydrate50 g',
      'Fluid500 ml',
    ]);
    await expect(page.locator('.race-card-schedule li')).toHaveText([
      'Synthetic gel1 × every 30 min',
    ]);
    await expect(page.getByText('Leave with').first()).toBeVisible();
    await expect(
      stopNamed(page, 'Les Pins')
        .locator('.race-card-chips li')
        .filter({ hasText: 'Synthetic gel' }),
    ).toHaveCount(1);
    await expect(page.getByText('Refill both bottles')).toBeVisible();
    await expect(stopNamed(page, 'La Combe').locator('.race-card-badge')).toHaveText(
      'Not confirmed',
    );
    const grandCol = stopNamed(page, 'Grand Col');
    await expect(grandCol.locator('.race-card-cutoff')).toHaveText(/^Cutoff 12:45 · .+ margin$/);
    await expect(grandCol.locator('.race-card-action')).toHaveText('Collect the drop bag');
    await expect(page.locator('.race-card-time')).toHaveCount(5);
    await expect(page.locator('.race-data-notice')).toHaveCount(0);
    await expect(page.locator('.race-review-notice')).toHaveCount(0);
    const profile = page.getByRole('img', { name: /^Course profile, 42\.0 km/ });
    await expect(profile).toBeVisible();
    await expect(profile.locator('.race-card-pin')).toHaveText(['S', '1', '2', '3', '4', 'F']);
    expect(await profile.locator('.race-card-band rect').count()).toBeGreaterThan(0);

    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const sheetBox = (await sheet.boundingBox())!;
    const profileBox = (await profile.boundingBox())!;
    expect(profileBox.x + profileBox.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width);
    await page.setViewportSize(viewport);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download offline copy', exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('alpine-trail-42-race-card.html');
    const html = await readFile((await download.path())!, 'utf8');
    expect(html).toContain('Grand Col');
    expect(html).toContain('Written for alpine-trail-42.gpx');
    expect(html).toContain('plan revision 1');
    expect(html).not.toContain('needed review');
    expect(html).not.toContain('Not on the card');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<[^>]*\b(?:src|href)\s*=/i);

    const offline = await page.context().newPage();
    await offline.setViewportSize({ width: 320, height: 900 });
    await offline.setContent(html);
    const cueTextWidth = await offline
      .locator('.cues li')
      .first()
      .evaluate((cue) => {
        const range = document.createRange();
        range.selectNodeContents(cue);
        return range.getBoundingClientRect().width;
      });
    expect(cueTextWidth).toBeGreaterThan(200);
    const stopBox = (await offline.locator('.node').nth(1).boundingBox())!;
    expect(stopBox.width).toBeGreaterThan(200);
    expect(await offline.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(offline.locator('figure.profile')).toBeVisible();
    await offline.close();

    const appMenu = page.locator(testInfo.project.name === 'mobile' ? '.mobile-bar' : '.sidebar');
    await expect(appMenu).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'Race views' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(appMenu).toBeHidden();
    await expect(page.getByRole('tablist', { name: 'Race views' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeHidden();
    await expect(page.locator('.race-card .page-header')).toBeHidden();
    await expect(page.locator('.race-card-print-title')).toBeVisible();
    await expect(page.locator('.race-card-foot')).toHaveText(
      'Written for alpine-trail-42.gpx · target Finish comfortably · plan revision 1',
    );
    await expect(sheet).toBeVisible();
    await expect(stopTitles(page).first()).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    await uploadCourse(page, syntheticGpx({ km: 30, salt: 'replacement' }), true);
    await openRaceCard(page);
    await expect(
      page.getByRole('status').getByText('This plan needs review', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'The course or your target changed after this plan was written. Check that the card still holds.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.locator('.race-card-review-line')).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.race-card-review-line')).toBeVisible();
    await expect(page.locator('.race-review-notice:visible')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    const [reviewDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download offline copy', exact: true }).click(),
    ]);
    expect(await readFile((await reviewDownload.path())!, 'utf8')).toContain(
      'This plan needed review when this copy was downloaded',
    );
    await page.getByRole('tab', { name: 'Race day', exact: true }).click();
    await expect(
      page.getByText(
        'The course or your target changed after this plan was written. Check that the stations still hold.',
        { exact: true },
      ),
    ).toBeVisible();
    await page.getByRole('tab', { name: 'Nutrition', exact: true }).click();
    await expect(
      page.getByText(
        'The course or your target changed after this plan was written. Check that the nutrition plan still holds.',
        { exact: true },
      ),
    ).toBeVisible();
    await openRaceCard(page);
    await page.getByRole('button', { name: 'Mark as reviewed', exact: true }).click();
    await expect(page.getByText('This plan needs review', { exact: true })).toHaveCount(0);
  });
}

test('folds a long briefing behind More and Less', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      target: 'Finish comfortably',
      briefing: Array.from({ length: 40 }, (_, index) => `Rule ${index + 1} of the day.`).join(' '),
      stations: [station('Les Pins', 9000)],
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await openRaceCard(page);
  const brief = page.locator('.race-card-brief');
  const more = page.getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  const foldedHeight = (await brief.boundingBox())!.height;
  await more.click();
  const less = page.getByRole('button', { name: 'Less', exact: true });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  expect((await brief.boundingBox())!.height).toBeGreaterThan(foldedHeight * 2);
  await less.click();
  await expect(more).toBeVisible();
  expect((await brief.boundingBox())!.height).toBe(foldedHeight);
});

test('keeps an aid station inside an elevation gap on the profile without a height dot', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await uploadCourse(page, syntheticGpx({ elevation: 'partial' }));
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      target: 'Finish comfortably',
      stations: [station('Les Pins', 9000), station('La Combe', 21000)],
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await openRaceCard(page);
  const profile = page.getByRole('img', { name: /^Course profile, 42\.0 km/ });
  await expect(profile.locator('.race-card-pin')).toHaveText(['S', '1', '2', 'F']);
  await expect(profile.locator('.race-card-vline')).toHaveCount(4);
  await expect(profile.locator('.race-card-dot')).toHaveCount(3);
});

test('shows the assumption chip and the note when the weather changes the plan', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: {
      eventId: raceId,
      target: 'Finish comfortably',
      weatherPercent: 4,
      weatherNote: 'Cold start',
      stations: [station('Les Pins', 9000)],
    },
  });
  await page.goto(`/races?race=${raceId}`);
  await openRaceCard(page);
  await expect(page.locator('.race-card-chip')).toHaveText('Weather +4 %');
  await expect(page.locator('.race-card-assumption')).toContainText('Your assumption: Cold start');
  await expect(page.locator('.race-card-finish')).toHaveText('Not estimated yet');
  await expect(page.getByRole('status')).toContainText('No finish estimate yet');
});

test('says there is no race card until the race has a plan', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await page.goto(`/races?race=${raceId}`);
  await openRaceCard(page);
  await expect(page.getByRole('heading', { name: 'No race card yet' })).toBeVisible();
  await expect(
    page.getByText(
      'The card is built from the aid stations and gear on Race day and the food plan on Nutrition. Add any of them to see it here.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download offline copy' })).toHaveCount(0);
});

test('says there is no race card for a plan with a target only', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const raceId = await createRace(page, baseURL!);
  await ownerCommand(page, baseURL!, {
    action: 'racePlan.create',
    values: { eventId: raceId, target: 'Finish comfortably', briefing: 'Easy start.' },
  });
  await page.goto(`/races?race=${raceId}`);
  await openRaceCard(page);
  await expect(page.getByRole('heading', { name: 'No race card yet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toHaveCount(0);
});
