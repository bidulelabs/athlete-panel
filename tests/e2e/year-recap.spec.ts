import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { recapExampleRecords, recapExampleYear } from '../fixtures/year-recap';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
const records = recapExampleRecords();
const recordsByTable = [
  ['activity_records', 'activity', records.activities],
  ['training', 'workout', records.workouts],
  ['training', 'event', records.events],
  ['training', 'raceReview', records.raceReviews],
] as const;
async function deleteExampleRecords() {
  for (const [schema, kind, list] of recordsByTable)
    await sql`delete from ${sql(schema + '.records')} where kind=${kind} and id in ${sql(list.map(({ id }) => id))}`;
}

test.beforeAll(async () => {
  await deleteExampleRecords();
  for (const [schema, kind, list] of recordsByTable)
    for (const record of list)
      await sql`insert into ${sql(schema + '.records')}(kind,id,revision,data) values(${kind},${record.id},1,${sql.json(record)})`;
});
test.afterAll(async () => {
  await deleteExampleRecords();
  await sql.end();
});

async function openCalendarOn(page: Page, today: string) {
  await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
const yearButton = (page: Page) =>
  page.getByRole('button', { name: `Your ${recapExampleYear}`, exact: true });

test('the recap sits left of Add workout beside the calendar title', async ({ page, isMobile }) => {
  await openCalendarOn(page, `${recapExampleYear}-12-11`);
  const title = page.getByRole('heading', { name: 'Training calendar', exact: true });
  const recap = yearButton(page);
  const add = page.getByRole('button', { name: 'Add workout', exact: true });
  await page.evaluate(() => document.fonts.ready);
  for (const width of isMobile ? [320, 390, 760] : [761, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    const heading = (await title.boundingBox())!;
    const trophy = (await recap.boundingBox())!;
    const plus = (await add.boundingBox())!;
    expect(heading.x + heading.width).toBeLessThanOrEqual(trophy.x);
    expect(trophy.x + trophy.width).toBeLessThan(plus.x);
    expect(plus.x + plus.width).toBeLessThanOrEqual(width);
    for (const box of [trophy, plus]) {
      expect(box.y + box.height / 2).toBeCloseTo(heading.y + heading.height / 2, 0);
      expect(box.height).toBeGreaterThanOrEqual(isMobile ? 44 : 40);
      if (isMobile) expect(box.width).toBe(44);
      else expect(box.width).toBeGreaterThan(80);
    }
    expect(
      await title.evaluate(
        (el) => el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight),
      ),
    ).toBe(true);
  }
  await recap.focus();
  await page.keyboard.press('Tab');
  await expect(add).toBeFocused();
  if (isMobile) await add.tap();
  else await add.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Add workout' })).toBeVisible();
});

test('recaps the year to date from the Calendar in December', async ({ page }) => {
  await openCalendarOn(page, `${recapExampleYear}-12-11`);
  await yearButton(page).click();
  const recap = page.getByRole('dialog', { name: `Your ${recapExampleYear}` });
  await expect(recap.getByText('From 1 January to 11 December')).toBeVisible();
  await expect(recap.getByText('39% of Everest in climbing')).toBeVisible();

  const tiles = recap.getByRole('list', { name: 'Totals for the year' });
  const tile = (label: string) => tiles.getByRole('listitem').filter({ hasText: label });
  await expect(tile('Activities')).toContainText('6+50% vs 2029');
  await expect(tile('Active days')).toContainText('6+50% vs 2029');
  await expect(tile('Hours')).toContainText('11h+77% vs 2029');
  await expect(tile('Distance')).toContainText('105km+17% vs 2029');
  await expect(tile('Climbing')).toContainText('3,510m−12% vs 2029');

  const sports = recap.getByRole('region', { name: 'By sport' }).getByRole('listitem');
  await expect(sports.nth(0)).toContainText('Running');
  await expect(sports.nth(0)).toContainText('6h 21m');
  await expect(sports.nth(0)).toContainText('57.2 km');
  await expect(sports.nth(0)).toContainText('2,510 m');
  await expect(sports.nth(0)).toContainText('3 sessions');
  await expect(sports.nth(3)).toContainText('Fitness equipment');

  await expect(
    recap.getByRole('region', { name: 'Hours per day, scrolls sideways' }),
  ).toBeVisible();
  // UX-09. This sparse year ends with one recorded day in December.
  const selected = recap.locator('.year-recap-cell[aria-pressed="true"]');
  const readout = recap.locator('.year-recap-readout');
  await page.keyboard.press('Tab');
  await expect(selected).toBeFocused();
  await expect(readout).toBeInViewport({ ratio: 1 });
  await expect(selected).toBeInViewport();
  await expect(readout).toHaveText('Wed 11 Dec: 45m');
  await selected.press('ArrowUp');
  await expect(selected).toBeFocused();
  await expect(readout).toHaveText('Tue 10 Dec: no activity');
  await selected.press('ArrowLeft');
  await expect(readout).toHaveText('Tue 3 Dec: no activity');
  if (test.info().project.name === 'mobile') {
    // With the grid at the lower edge, the first tap must select the day
    // even when the readout needs to scroll into view.
    await recap
      .locator('.year-recap-heatmap')
      .evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await recap.getByTitle('Mon 9 Dec: no activity').tap();
    await expect(readout).toHaveText('Mon 9 Dec: no activity');
    await expect(readout).toBeInViewport({ ratio: 1 });
  }
  const june = recap.getByTitle('Sat 15 Jun: 4h 51m');
  if (test.info().project.name === 'mobile') await june.tap();
  else await june.click();
  await expect(readout).toHaveText('Sat 15 Jun: 4h 51m');
  await expect(recap.getByTitle('Sat 15 Jun: 4h 51m')).toHaveAttribute('data-level', '4');
  await expect(recap.getByTitle('Sat 2 Mar: 1h')).toHaveAttribute('data-level', '2');
  await expect(recap.getByTitle('Tue 1 Jan: no activity')).toHaveAttribute('data-level', '0');
  await expect(recap.getByText('Active on 6 days. Busiest day: 4h 51m on 15 June.')).toBeVisible();

  const card = (label: string) =>
    recap
      .getByRole('region', { name: 'Highlights' })
      .getByRole('listitem')
      .filter({ hasText: label });
  await expect(card('Longest run')).toContainText('42.2 km');
  await expect(card('Longest outing')).toContainText('4h 51m');
  await expect(card('Biggest climb')).toContainText('2,310 m');
  await expect(card('Record week')).toContainText('Week of 10 June');
  await expect(card('Longest streak')).toContainText('3 days');
  await expect(card('Longest streak')).toContainText('2 Mar to 4 Mar');

  const races = recap.getByRole('region', { name: 'Races' }).getByRole('listitem');
  await expect(races).toHaveCount(2);
  await expect(races.nth(0)).toContainText('42.2 km · 2,310 m · 4:51:00');
  await expect(races.nth(1)).toContainText('No result recorded');

  const totals = tiles.getByRole('listitem');
  await expect(totals).toHaveCount(5);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expect(tiles).toBeVisible();
    expect(
      await totals.evaluateAll((items) =>
        items.every((item) => item.clientWidth > 0 && item.scrollWidth <= item.clientWidth),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(recap).toBeHidden();
});

test('recaps the whole previous year in January', async ({ page }) => {
  await openCalendarOn(page, `${recapExampleYear + 1}-01-10`);
  await yearButton(page).click();
  const recap = page.getByRole('dialog', { name: `Your ${recapExampleYear}` });
  await expect(recap.getByText('From 1 January to 31 December')).toBeVisible();
  await expect(recap.getByText('Active on 6 days.')).toBeVisible();
});

test('offers no recap from February to November', async ({ page }) => {
  await openCalendarOn(page, `${recapExampleYear}-06-15`);
  await expect(page.getByRole('button', { name: /^Your 20\d\d$/ })).toHaveCount(0);
});

test('says so when nothing is recorded in the year', async ({ page }) => {
  await openCalendarOn(page, '2041-12-11');
  await page.getByRole('button', { name: 'Your 2041', exact: true }).click();
  await expect(page.getByText('Nothing recorded in 2041 yet')).toBeVisible();
  await expect(page.locator('.year-recap-cell')).toHaveCount(0);
});
