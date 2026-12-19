import { navigate } from './navigation';
import { isPluginWrite } from '../support/plugin-write';
import {
  calendarDateOption,
  expectPhoneDayAtTop,
  firstCalendarWeek,
  goToCalendarDate,
} from './calendar-picker';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { noteSchema } from '@athlete-panel/contracts';
import { calendarFixture, calendarId } from '../fixtures/calendar';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function preview(page: Page, theme = 'dark') {
  if (test.info().project.name === 'desktop')
    await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.clock.setFixedTime(new Date('2030-01-10T00:30:00Z'));
  const data = calendarFixture();
  data.profile!.timezone = 'America/Los_Angeles';
  data.injuries[1]!.endDate = '2030-01-14';
  for (const [week, date] of ['2030-01-07', '2030-01-14', '2030-01-21'].entries()) {
    for (let index = 0; index < 6; index++) {
      data.notes.push(
        noteSchema.parse({
          id: calendarId(100 + week * 10 + index),
          revision: 1,
          title: `Planning note ${week + 1}.${index + 1}`,
          body: 'Synthetic planning context. Keep an easy pace and leave time to recover.',
          schedule: { kind: 'independent', date },
        }),
      );
    }
  }
  let writes = 0;
  page.on('request', (request) => {
    if (isPluginWrite(request)) writes++;
  });
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state: data } });
  });
  await signIn(page);
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  return { data, writes: () => writes };
}

async function expectUncovered(page: Page, target: Locator) {
  await expect
    .poll(async () => {
      const bar = await page.locator('.calendar-sticky').boundingBox();
      const box = await target.boundingBox();
      const heading = await target.evaluate(
        (el) =>
          el
            .closest('.calendar-week')
            ?.querySelector('.week-summary-heading')
            ?.getBoundingClientRect().bottom ?? 0,
      );
      return (
        !!bar &&
        !!box &&
        box.y >= Math.max(heading, bar.y + bar.height) - 1 &&
        box.y < page.viewportSize()!.height
      );
    })
    .toBe(true);
}

function dayAdd(page: Page, date: string) {
  return page.locator(`[data-date="${date}"]`).getByRole('button', { name: /^Add to / });
}

for (const theme of ['light', 'dark']) {
  test(`opening the phone calendar reveals the athlete's day in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'Phone day-list positioning');
    const { data } = await preview(page, theme);
    await expectPhoneDayAtTop(page, '2030-01-09');
    await expect(page.locator('.calendar-day[data-selected]')).toHaveCount(0);
    await expect(page.locator('.calendar-day:focus')).toHaveCount(0);

    await goToCalendarDate(page, '2029-12-20');
    const position = await page.evaluate(() => scrollY);
    await page.clock.setFixedTime(new Date('2030-01-19T00:30:00Z'));
    const refreshed = page.waitForResponse('**/api/workspace?from=2029-12-17&**');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await refreshed;
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2029-12-17');
    await expectPhoneDayAtTop(page, '2029-12-20');
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(position, 0);

    data.profile!.weekStartsOnPreference = 'sunday';
    await page.reload();
    await expectPhoneDayAtTop(page, '2030-01-18');
    await expect(page.locator('[data-date="2030-01-18"]')).toHaveClass(/is-empty/);
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-13');

    await page.goto('/calendar?date=2029-12-20');
    await expectPhoneDayAtTop(page, '2029-12-20');
    await page.reload();
    await expectPhoneDayAtTop(page, '2029-12-20');
    await navigate(page, 'Calendar');
    await expectPhoneDayAtTop(page, '2030-01-18');
  });

  test(`month picker jumps to an exact day and keeps one range per week in ${theme}`, async ({
    page,
  }, info) => {
    await preview(page, theme);
    const mobile = info.project.name === 'mobile';
    if (mobile) await page.setViewportSize({ width: 320, height: 720 });
    const trigger = page.getByRole('button', { name: 'Go to date', exact: true });
    const picker = page.getByRole('dialog', { name: 'Go to date', exact: true });
    if (mobile) {
      const box = (await trigger.boundingBox())!;
      const arrows = (await page.getByRole('group', { name: 'Week navigation' }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(box.y + box.height / 2 - arrows.y - arrows.height / 2)).toBeLessThan(2);
    }
    await trigger.click();
    await expect(picker).toHaveAttribute('data-slot', mobile ? 'sheet-content' : 'popover-content');
    await expect(picker.getByRole('button', { name: 'Wednesday, 9 January 2030' })).toBeFocused();
    await expect(picker.getByRole('button', { name: 'Wednesday, 9 January 2030' })).toHaveAttribute(
      'aria-current',
      'date',
    );
    await expect(picker.getByRole('columnheader').first()).toHaveText('mo');
    await expect(picker.getByRole('gridcell', { selected: true })).toHaveCount(0);
    if (mobile) {
      await page.keyboard.press('Tab');
      await expect(picker.getByRole('button', { name: 'Close date picker' })).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(picker.getByRole('button', { name: 'Wednesday, 9 January 2030' })).toBeFocused();
    }
    await picker.getByRole('button', { name: 'Previous month' }).click();
    await expect(picker.getByRole('grid')).toHaveAccessibleName('December 2029');
    await picker.getByRole('button', { name: 'Next month' }).click();
    await expect(picker.getByRole('grid')).toHaveAccessibleName('January 2030');
    await page.screenshot({
      path: `.runtime/month-picker/${info.project.name}-${theme}-picker.png`,
      animations: 'disabled',
    });
    for (const item of [
      picker.getByLabel('Calendar month'),
      picker.getByLabel('Calendar year'),
      picker.getByRole('button', { name: 'Thursday, 10 January 2030' }),
    ]) {
      if (mobile) {
        const box = (await item.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
    if (mobile)
      expect((await picker.boundingBox())!.y + (await picker.boundingBox())!.height).toBeCloseTo(
        720,
        0,
      );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    const leapDay = await calendarDateOption(page, '2028-02-29');
    if (mobile) await leapDay.tap();
    else await leapDay.click();
    const day = page.locator('[data-date="2028-02-29"]');
    await expect(day).toBeFocused();
    await expect(day.getByText('Selected', { exact: true })).toBeVisible();
    await expect(day).toHaveAccessibleDescription('Selected');
    await expect(page.locator('.calendar-day[data-selected]')).toHaveCount(1);
    await expect(page.locator('.calendar-week .week-summary-date h2')).toHaveCount(3);
    await expect(
      page.locator('.calendar-week').first().getByRole('heading', { name: '28 Feb – 5 Mar 2028' }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('navigation', { name: 'Calendar date navigation' }),
    ).not.toContainText(/2028|Feb|Mar/);
    await expectUncovered(page, day);
    if (mobile) {
      const heading = (await firstCalendarWeek(page)
        .locator('.week-summary-heading')
        .boundingBox())!;
      expect(heading.height).toBeLessThanOrEqual(48);
      expect(
        (await firstCalendarWeek(page).locator('.week-header-metrics').boundingBox())!.y,
      ).toBeLessThan(heading.y);
    }
    await page.screenshot({
      path: `.runtime/month-picker/${info.project.name}-${theme}-selected.png`,
      animations: 'disabled',
    });
    await trigger.click();
    await expect(picker.getByRole('button', { name: 'Tuesday, 29 February 2028' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(picker.getByRole('button', { name: 'Wednesday, 1 March 2028' })).toBeFocused();
    await expect(picker.getByRole('gridcell', { selected: true })).toHaveAccessibleName(
      'Tuesday, 29 February 2028',
    );
    await page.keyboard.press('Home');
    await expect(picker.getByRole('button', { name: 'Monday, 28 February 2028' })).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('Shift+PageUp');
    await expect(picker.getByRole('button', { name: 'Monday, 5 April 2027' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-date="2027-04-05"]')).toBeFocused();
  });

  test(`one click or tap selects a day directly after typing a year in ${theme}`, async ({
    page,
  }, info) => {
    await preview(page, theme);
    await page.getByRole('button', { name: 'Go to date', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Go to date' });
    const year = picker.getByLabel('Calendar year');
    await year.fill('');
    await year.pressSequentially('2027');
    await expect(year).toBeFocused();
    const grid = picker.getByRole('grid', { name: 'January 2027' });
    await expect(grid).toBeVisible();
    await expect(picker.locator('[aria-live="polite"]')).toHaveText('Saturday, 9 January 2027');
    await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');

    const day = grid.getByRole('button', { name: 'Friday, 15 January 2027' });
    await expect(day).toBeInViewport();
    const column = await day.evaluate((button) => button.closest('td')!.cellIndex);
    await expect(grid.getByRole('columnheader').nth(column)).toHaveAttribute('abbr', 'friday');
    await expect(grid.getByRole('gridcell', { selected: true })).toHaveCount(0);
    const box = (await day.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (info.project.use.hasTouch) await page.touchscreen.tap(x, y);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await expect(picker).toHaveAttribute('data-state', 'open');
      await page.mouse.up();
    }

    await expect(picker).toBeHidden();
    const selected = page.locator('.calendar-day[data-selected]');
    await expect(selected).toHaveAttribute('data-date', '2027-01-15');
    await expect(selected).toBeFocused();
  });

  test(`sticky navigation, weekday alignment and overlays in ${theme}`, async ({ page }, info) => {
    const { writes } = await preview(page, theme);
    await page
      .getByRole('button', { name: /^Expand summary/ })
      .first()
      .click();
    await page.locator('[data-date="2030-01-21"]').scrollIntoViewIfNeeded();
    const sticky = page.locator('.calendar-sticky');
    const mobile = info.project.name === 'mobile';
    if (mobile) {
      const tabs = page.getByRole('navigation', { name: 'Calendar pages' });
      await expect.poll(async () => (await tabs.boundingBox())!.y).toBe(56);
      expect((await tabs.boundingBox())!.height).toBe(45);
    }
    await expect.poll(async () => (await sticky.boundingBox())!.y).toBe(mobile ? 101 : 0);
    for (const name of ['Previous week', 'Today', 'Next week']) {
      const button = page.getByRole('button', { name, exact: true });
      await expect(button).toBeInViewport();
      if (mobile) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole('heading', { name: 'Training calendar' })).not.toBeInViewport();
    if (mobile) {
      await expect(page.locator('.calendar-weekdays')).toBeHidden();
    } else {
      await expect(page.locator('.calendar-weekdays')).toBeInViewport();
      await expect(page.locator('.week-summary-heading').first()).not.toBeInViewport();
      const labels = page.locator('.calendar-weekdays > span');
      const days = page.locator('.calendar-week').last().locator('.calendar-day');
      for (let index = 0; index < 7; index++) {
        expect(
          Math.abs(
            (await labels.nth(index).boundingBox())!.x - (await days.nth(index).boundingBox())!.x,
          ),
        ).toBeLessThan(2);
      }
    }
    await page.screenshot({
      path: `.runtime/calendar-navigation/${info.project.name}-${theme}-scrolled.png`,
    });
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
    const card = page.getByRole('button', { name: 'Open Steady endurance ride', exact: true });
    await card.click();
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    await expect(inspector).toBeVisible();
    if (!mobile) {
      const label = await page.locator('.calendar-weekdays > span').last().boundingBox();
      const day = await page
        .locator('.calendar-week')
        .first()
        .locator('.calendar-day')
        .last()
        .boundingBox();
      expect(Math.abs(label!.x - day!.x)).toBeLessThan(2);
      await expectUncovered(page, inspector.getByRole('button', { name: 'Close workout details' }));
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await expect(page.getByRole('dialog', { name: 'Workout details', exact: true })).toBeVisible();
    await inspector.getByRole('button', { name: 'Close workout details' }).click();
    await expect(card).toBeFocused();
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
      await expect(page.getByRole('button', { name: 'Go to date', exact: true })).toBeInViewport();
      await page.screenshot({ path: `.runtime/calendar-navigation/phone-narrow-${theme}.png` });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(writes()).toBe(0);
  });

  test(`day creation is discoverable and returns focus without scrolling in ${theme}`, async ({
    page,
  }, info) => {
    const { writes } = await preview(page, theme);
    const day = page.locator('[data-date="2030-01-14"]');
    await day.scrollIntoViewIfNeeded();
    const add = dayAdd(page, '2030-01-14');
    const empty = dayAdd(page, '2030-01-25');
    if (info.project.name === 'desktop') {
      await page.mouse.move(0, 0);
      await expect(add).toHaveCSS('opacity', '0');
      await expect(empty).toHaveCSS('opacity', '1');
      const before = await day.boundingBox();
      await day.hover();
      await expect(add).toHaveCSS('opacity', '1');
      expect((await day.boundingBox())!.height).toBe(before!.height);
      const lastCard = day.locator('.calendar-day-content > button').nth(-2);
      const box = await lastCard.boundingBox();
      expect((await add.boundingBox())!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
      await page.mouse.move(0, 0);
      await lastCard.focus();
      await page.keyboard.press('Tab');
      await expect(add).toBeFocused();
      await expect(add).toHaveCSS('opacity', '1');
    } else {
      expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await add.focus();
    }
    await expectUncovered(page, add);
    await page.screenshot({
      path: `.runtime/calendar-navigation/${info.project.name}-${theme}-add.png`,
    });
    const scroll = await page.evaluate(() => scrollY);
    for (const kind of ['Workout', 'Note', 'Event', 'Injury constraint']) {
      await add.press('Enter');
      const chooser = page.getByRole('dialog', { name: /^Add to / });
      await expect(chooser).toBeVisible();
      await chooser.getByRole('button', { name: kind, exact: true }).click();
      const editor = page.getByRole('dialog').last();
      await expect(
        editor.getByLabel(
          kind === 'Workout' || kind === 'Note'
            ? 'Scheduled date'
            : kind === 'Event'
              ? 'Date'
              : 'Start date',
          { exact: true },
        ),
      ).toHaveValue('2030-01-14');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(add).toBeFocused();
      await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0);
    }
    await add.press('Enter');
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0);
    await empty.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Workout', exact: true }).click();
    await expect(page.getByLabel('Scheduled date')).toHaveValue('2030-01-25');
    await page.keyboard.press('Escape');
    await expect(empty).toBeFocused();
    expect(writes()).toBe(0);
  });
}

async function mockMondayInTokyo(page: Page) {
  // It is still Sunday in the browser, but already Monday for the athlete.
  await page.clock.setFixedTime(new Date('2030-01-06T15:30:00Z'));
  const data = calendarFixture();
  data.profile!.timezone = 'Asia/Tokyo';
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state: data } });
  });
  return '**/api/workspace?from=2030-01-07&**';
}

test('a date picked while a phone opening is loading takes precedence', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Phone day-list positioning');
  await preview(page);
  await goToCalendarDate(page, '2029-12-19');
  const athleteWeek = '**/api/workspace?from=2030-01-07&**';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(athleteWeek, async (route) => {
    await gate;
    await route.fallback();
  });
  const requested = page.waitForRequest(athleteWeek);
  const finished = page.waitForResponse(athleteWeek);
  try {
    await navigate(page, 'Calendar');
    await requested;
    await goToCalendarDate(page, '2029-12-20');
  } finally {
    release();
  }
  await finished;
  await expectPhoneDayAtTop(page, '2029-12-20');
  await expect(page.locator('[data-date="2029-12-20"]')).toBeFocused();
});

test('the first date jump keeps Sunday when the saved calendar week loads slowly', async ({
  page,
}) => {
  const athleteWeek = await mockMondayInTokyo(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(athleteWeek, async (route) => {
    await gate;
    await route.fallback();
  });
  const requested = page.waitForRequest(athleteWeek);
  try {
    await signIn(page);
    await requested;
    await expect(page.getByRole('button', { name: 'Go to date', disabled: false })).toHaveCount(0);
  } finally {
    release();
  }
  await goToCalendarDate(page, '2030-01-06');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2029-12-31');
  await expectUncovered(page, page.locator('[data-date="2030-01-06"]'));
});

test('a failed initial week keeps the loaded dates and Settings usable through retry', async ({
  page,
}) => {
  const athleteWeek = await mockMondayInTokyo(page);
  await page.route(
    athleteWeek,
    (route) => route.fulfill({ status: 500, json: { error: 'Could not load the athlete week' } }),
    { times: 1 },
  );
  await signIn(page);
  const error = page.locator('.page-error');
  await expect(error.getByRole('alert')).toHaveText('Could not load the athlete week');
  await expect(error).toContainText('Showing the last loaded dates: 6 Jan — 26 Jan.');
  const sunday = page.locator('[data-date="2030-01-06"]');
  await expect(sunday.getByRole('button', { name: 'Open note Travel day' })).toBeVisible();
  const picker = page.getByRole('button', { name: 'Go to date', exact: true });
  await expect(picker).toBeDisabled();
  for (const name of ['Previous week', 'Today', 'Next week']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  }

  await navigate(page, 'Settings');
  const directory = page.getByRole('navigation', { name: 'Settings sections' });
  await directory.getByRole('link', { name: /^Athlete profile/ }).click();
  const displayName = page.getByLabel('Display name');
  await expect(displayName).toHaveValue('Alex Morgan');
  await displayName.fill('Unsaved name');
  await error.getByRole('button', { name: 'Try again' }).click();
  await expect(error).toBeHidden();
  await expect(displayName).toHaveValue('Unsaved name');

  const profileUrl = page.url();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(profileUrl);
  await expect(displayName).toHaveValue('Unsaved name');

  page.once('dialog', (dialog) => dialog.accept());
  await page.goBack();
  await expect(directory).toBeVisible();
  await page.goBack();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  if (test.info().project.name === 'mobile') await expectPhoneDayAtTop(page, '2030-01-07');
  await goToCalendarDate(page, '2030-01-06');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2029-12-31');
  await expectUncovered(page, sunday);
});

test('date navigation waits for loaded ranges, retries failures and reveals Today again', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { data } = await preview(page);
  await page.locator('[data-date="2030-01-21"]').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-14');
  await expectUncovered(page, page.locator('[data-date="2030-01-14"]'));
  await page.getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  await expectUncovered(page, page.locator('[data-date="2030-01-07"]'));
  await expect(page.locator('.calendar-day[data-selected]')).toHaveCount(0);
  await goToCalendarDate(page, '2030-01-10');

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/workspace?from=2030-01-14&**', async (route) => {
    await gate;
    await route.fulfill({ status: 503, json: { error: 'Synthetic range outage' } });
  });
  // This day already exists in the loaded three-week grid. Without the loaded-range
  // guard, navigation would scroll to that stale element before the request settles.
  await expect(page.locator('[data-date="2030-01-16"]')).toHaveCount(1);
  // Measure before opening the picker to catch scrolling while the range is pending.
  await page.getByRole('button', { name: 'Go to date', exact: true }).focus();
  const scrollBeforeRequest = await page.evaluate(() => scrollY);
  const requested = page.waitForRequest((request) =>
    request.url().includes('/api/workspace?from=2030-01-14&'),
  );
  await (await calendarDateOption(page, '2030-01-16')).click();
  try {
    await requested;
    // Let effects and browser scrolling run while the response is still held.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(page.locator('.calendar-day').first()).toHaveAttribute('data-date', '2030-01-07');
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(scrollBeforeRequest, 0);
  } finally {
    release();
  }
  await expect(page.locator('.page-error').getByRole('alert')).toContainText(
    'Synthetic range outage',
  );
  await expect(page.locator('.page-error')).toContainText('Showing the last loaded dates');
  await expect(page.locator('.calendar-day[data-selected]')).toHaveAttribute(
    'data-date',
    '2030-01-10',
  );
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-07');
  await page.unroute('**/api/workspace?from=2030-01-14&**');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-14');
  await expectUncovered(page, page.locator('[data-date="2030-01-16"]'));
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
  await expect(page.locator('.calendar-day[data-selected]')).toHaveAttribute(
    'data-date',
    '2030-01-16',
  );
  data.profile!.weekStartsOnPreference = 'sunday';
  await page.reload();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-06');
  await expect(page.locator('.calendar-weekdays span').first()).toHaveText('Sun');
  const decemberDay = await calendarDateOption(page, '2029-12-31');
  await expect(page.getByRole('grid').getByRole('columnheader').first()).toHaveText('su');
  await decemberDay.click();
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2029-12-30');
  await expectUncovered(page, page.locator('[data-date="2029-12-31"]'));
  await expect(await calendarDateOption(page, '0001-01-01')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2029-12-30');
  expect(errors).toEqual([]);
});

test('week arrows follow the pinned week and keep keyboard focus while browsing', async ({
  page,
}) => {
  await preview(page);
  const middleWeek = page.locator('[data-week-start="2030-01-14"]');
  await middleWeek
    .locator('.calendar-day')
    .first()
    .evaluate((el) => {
      const bar = document.querySelector('.calendar-sticky')!;
      const header = document.querySelector('.week-summary-heading')!;
      window.scrollBy(
        0,
        el.getBoundingClientRect().top -
          (parseFloat(getComputedStyle(bar).top) + bar.getBoundingClientRect().height) -
          header.getBoundingClientRect().height +
          65,
      );
    });
  await expect
    .poll(async () => {
      const header = (await middleWeek.locator('.week-summary-heading').boundingBox())!;
      const bar = (await page.locator('.calendar-sticky').boundingBox())!;
      return Math.abs(header.y - bar.y - bar.height);
    })
    .toBeLessThan(2);
  const trigger = page.getByRole('button', { name: 'Go to date', exact: true });
  const scrollBefore = await page.evaluate(() => scrollY);
  await trigger.click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  await expect(picker.getByRole('button', { name: 'Monday, 14 January 2030' })).toBeFocused();
  await expect(picker.getByRole('gridcell', { selected: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(scrollBefore, 0);
  const next = page.getByRole('button', { name: 'Next week', exact: true });
  await page.keyboard.press('Shift+Tab');
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-21');
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-28');
  await expect(next).toBeFocused();
  const previous = page.getByRole('button', { name: 'Previous week', exact: true });
  await previous.press('Enter');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '2030-01-21');
  await expect(previous).toBeFocused();
  const today = page.getByRole('button', { name: 'Today', exact: true });
  await today.press('Enter');
  await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
  await expect(today).toBeFocused();
  await expect(page.locator('.calendar-day[data-selected]')).toHaveCount(0);
});

test('a complete year immediately exposes leap day for the first click or tap', async ({
  page,
}, info) => {
  await preview(page);
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  const year = picker.getByLabel('Calendar year');
  await year.fill('2027');
  await year.press('Enter');
  await picker.getByLabel('Calendar month').selectOption('1');
  await expect(picker.getByRole('grid', { name: 'February 2027' })).toBeVisible();
  await expect(picker.getByRole('button', { name: /29 February/ })).toHaveCount(0);

  await year.fill('2028');
  await expect(year).toBeFocused();
  const grid = picker.getByRole('grid', { name: 'February 2028' });
  const leapDay = grid.getByRole('button', { name: 'Tuesday, 29 February 2028' });
  await expect(leapDay).toBeVisible();
  const column = await leapDay.evaluate((button) => button.closest('td')!.cellIndex);
  await expect(grid.getByRole('columnheader').nth(column)).toHaveAttribute('abbr', 'tuesday');
  if (info.project.use.hasTouch) await leapDay.tap();
  else await leapDay.click();
  await expect(page.locator('.calendar-day[data-selected]')).toHaveAttribute(
    'data-date',
    '2028-02-29',
  );
  await expect(page.locator('[data-date="2028-02-29"]')).toBeFocused();
});

test('a short year supports a direct day click or tap', async ({ page }, info) => {
  await preview(page);
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  const year = picker.getByLabel('Calendar year');
  await year.fill('42');
  await expect(year).toHaveValue('42');
  const day = picker.getByRole('grid').getByRole('button', { name: /, 15 January / });
  if (info.project.use.hasTouch) await day.tap();
  else await day.click();
  await expect(page.locator('.calendar-day[data-selected]')).toHaveAttribute(
    'data-date',
    '0042-01-15',
  );
});

test('editing the year announces the committed date and leaves browser shortcuts available', async ({
  page,
}) => {
  await preview(page);
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  const year = picker.getByLabel('Calendar year');
  const caption = picker.locator('[aria-live="polite"]');
  await year.fill('');
  for (const digit of '202') {
    await year.press(digit);
    await expect(picker.getByRole('grid')).toHaveAccessibleName('January 2030');
    await expect(caption).toHaveText('Wednesday, 9 January 2030');
  }
  await year.press('8');
  await expect(year).toBeFocused();
  await expect(picker.getByRole('grid')).toHaveAccessibleName('January 2028');
  await expect(caption).toHaveText('Sunday, 9 January 2028');
  await year.press('Enter');
  const day = picker.getByRole('button', { name: 'Sunday, 9 January 2028' });
  await expect(day).toBeFocused();
  await expect(caption).toHaveText('Sunday, 9 January 2028');
  const prevented = await day.evaluate((button) =>
    [
      { key: 'ArrowLeft', altKey: true },
      { key: 'Home', ctrlKey: true },
      { key: 'End', metaKey: true },
    ].map((options) => {
      const event = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  );
  expect(prevented).toEqual([false, false, false]);
  await expect(day).toBeFocused();
  const previous = picker.getByRole('button', { name: 'Previous month' });
  const next = picker.getByRole('button', { name: 'Next month' });
  await year.fill('42');
  await year.press('Tab');
  await expect(year).toHaveValue('0042');
  await expect(previous).toBeFocused();
  await expect(picker.getByRole('grid')).toHaveAccessibleName('January 42');
  await expect(picker.getByRole('gridcell', { selected: true })).toHaveCount(0);
  await year.fill('1');
  await year.press('Tab');
  await expect(picker.getByRole('grid')).toHaveAccessibleName('January 1');
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker.getByRole('grid')).toHaveAccessibleName('February 1');
  await previous.press('Enter');
  await expect(previous).toBeDisabled();
  await expect(previous).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker.getByRole('grid')).toHaveAccessibleName('January 1');
  await year.fill('2026');
  await next.click();
  await expect(picker.getByRole('grid')).toHaveAccessibleName('February 2026');
});

test('enlarging text keeps the date and month controls visible at 320px', async ({ page }) => {
  await preview(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/calendar?date=2030-01-09');
  await expectPhoneDayAtTop(page, '2030-01-09');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expectUncovered(page, page.locator('[data-date="2030-01-09"]'));
  await page.getByRole('button', { name: 'Go to date' }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  await expect(picker.getByRole('button', { name: 'Next month' })).toBeInViewport({ ratio: 1 });
  expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await picker.getByRole('button', { name: 'Next month' }).click();
  await expect(picker.getByRole('grid')).toHaveAccessibleName('February 2030');
});

test('week navigation at the supported limits reveals the week and opens on an enabled day', async ({
  page,
}) => {
  await preview(page);
  await goToCalendarDate(page, '0001-01-08');
  const previous = page.getByRole('button', { name: 'Previous week' });
  await previous.press('Enter');
  await expect(firstCalendarWeek(page)).toHaveAttribute('data-week-start', '0001-01-01');
  await expectUncovered(page, page.locator('[data-date="0001-01-01"]'));
  await expect(previous).toBeDisabled();
  await expect(previous).toBeFocused();
  await expect(page.locator('.calendar-day[data-selected]')).toHaveAttribute(
    'data-date',
    '0001-01-08',
  );

  await goToCalendarDate(page, '9999-12-11');
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 390 });
  const lastWeek = page.locator('.calendar-week').last();
  await lastWeek.locator('.calendar-day').last().scrollIntoViewIfNeeded();
  await expect
    .poll(async () => {
      const first = (await firstCalendarWeek(page).boundingBox())!;
      const bar = (await page.locator('.calendar-sticky').boundingBox())!;
      return first.y + first.height <= bar.y + bar.height;
    })
    .toBe(true);
  await page.getByRole('button', { name: 'Go to date', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Go to date' });
  const lastDay = picker.getByRole('button', { name: /11 December 9999$/ });
  await expect(lastDay).toBeFocused();
  await expect(lastDay).toBeEnabled();
});
