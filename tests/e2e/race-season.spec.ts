import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';
import { addDays, localDate } from '../../packages/ui/src/calendar-dates';

// The season timeline starts on the athlete's current day, which crosses midnight before UTC does.
const dayFromToday = (days: number) => addDays(localDate(new Date(), 'Europe/Paris'), days);
const shortDate = (days: number) =>
  new Date(`${dayFromToday(days)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

const fullDate = (days: number) =>
  new Date(`${dayFromToday(days)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

type Race = { id: string; title: string; days: number; priority?: string };
type Phase = { id: string; role: string; fromDay: number; toDay: number };
const race = (title: string, days: number, priority?: string): Race => ({
  id: randomUUID(),
  title,
  days,
  priority,
});
const phase = (role: string, fromDay: number, toDay: number): Phase => ({
  id: randomUUID(),
  role,
  fromDay,
  toDay,
});

async function createSeason(page: Page, baseURL: string, races: Race[], phases: Phase[] = []) {
  for (const { id, title, days, priority } of races)
    await ownerCommand(page, baseURL, {
      action: 'event.create',
      values: { id, title, date: dayFromToday(days), kind: 'race', ...(priority && { priority }) },
    });
  for (const { id, role, fromDay, toDay } of phases)
    await ownerCommand(page, baseURL, {
      action: 'period.create',
      values: {
        id,
        name: `${role[0]!.toUpperCase()}${role.slice(1)}`,
        role,
        startDate: dayFromToday(fromDay),
        endDate: dayFromToday(toDay),
      },
    });
}

async function deleteSeason(
  page: Page,
  baseURL: string,
  races: Race[],
  phases: Phase[],
  planIds: string[] = [],
) {
  const windowDays = 120;
  for (const firstDay of [-30, 90, 210, 330]) {
    const response = await page.request.get(
      `/api/workspace?from=${dayFromToday(firstDay)}&to=${dayFromToday(firstDay + windowDays - 1)}`,
    );
    const { events, periods, plans } = (await response.json()).state;
    for (const { id, revision } of events.filter((event: { id: string }) =>
      races.some((candidate) => candidate.id === event.id),
    ))
      await ownerCommand(page, baseURL, { action: 'event.delete', id, expectedRevision: revision });
    for (const { id, revision } of periods.filter((period: { id: string }) =>
      phases.some((candidate) => candidate.id === period.id),
    ))
      await ownerCommand(page, baseURL, {
        action: 'period.delete',
        id,
        expectedRevision: revision,
      });
    for (const { id, revision } of plans.filter((plan: { id: string }) =>
      planIds.includes(plan.id),
    ))
      await ownerCommand(page, baseURL, { action: 'plan.delete', id, expectedRevision: revision });
  }
}

const seasonList = (page: Page) => page.getByRole('list', { name: 'Races of the season' });
const card = (page: Page, title: string) =>
  seasonList(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });

for (const theme of ['light', 'dark']) {
  test(`the Season block lists the races with their priority and the days of taper and recovery (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const lakeside = race('Lakeside 10K', 13, 'C');
    const valley = race('Valley Trail 30', 40, 'B');
    const ridge = race('Ridge Sky 25', 69, 'A');
    const coast = race('Coast Trail 50', 150, 'A');
    const races = [lakeside, valley, ridge, coast];
    const phases = [
      phase('recovery', 14, 17),
      phase('build', 18, 33),
      phase('taper', 34, 39),
      phase('recovery', 41, 45),
      phase('build', 46, 58),
      phase('taper', 59, 68),
      phase('recovery', 70, 77),
    ];
    try {
      await createSeason(page, baseURL!, races, phases);
      await page.goto(`/races?race=${valley.id}&tab=season`);
      await expect(page.getByRole('heading', { name: 'Season', exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Season' })).toContainText(
        new RegExp(
          `Main goals: Ridge Sky 25 on ${shortDate(69)}, Coast Trail 50 on ${shortDate(150)} · \\d+ races in the next \\d+ weeks`,
        ),
      );
      const titles = await seasonList(page).getByRole('heading', { level: 3 }).allTextContents();
      expect(titles.filter((title) => races.some((added) => added.title === title))).toEqual([
        'Lakeside 10K',
        'Valley Trail 30',
        'Ridge Sky 25',
        'Coast Trail 50',
      ]);

      await expect(card(page, 'Lakeside 10K')).toContainText('C · Training race');
      await expect(card(page, 'Lakeside 10K')).toContainText(/1[23] days to go/);
      await expect(card(page, 'Lakeside 10K')).toContainText(
        'No taper phase · 4 days of recovery after',
      );
      await expect(card(page, 'Valley Trail 30')).toContainText('B · Important race');
      await expect(card(page, 'Valley Trail 30')).toContainText('5 weeks to go');
      await expect(card(page, 'Valley Trail 30')).toContainText(
        '6 days of taper · 5 days of recovery after',
      );
      await expect(card(page, 'Ridge Sky 25')).toContainText('A · Main goal');
      await expect(card(page, 'Ridge Sky 25')).toContainText(
        '10 days of taper · 8 days of recovery after',
      );
      await expect(card(page, 'Coast Trail 50')).toContainText('A · Main goal');
      await expect(card(page, 'Coast Trail 50')).toContainText('No taper or recovery phase yet');
      await expect(card(page, 'Coast Trail 50')).not.toContainText('0 days');

      await expect(
        card(page, 'Valley Trail 30').getByRole('heading').getByRole('button'),
      ).toHaveAttribute('aria-current', 'true');
      await expect(
        card(page, 'Lakeside 10K').getByRole('heading').getByRole('button'),
      ).not.toHaveAttribute('aria-current', 'true');

      const phone = info.project.name === 'mobile';
      await expect(page.locator('.season-timeline')).toBeVisible();
      await expect(card(page, 'Ridge Sky 25').getByText('4 weeks later')).toBeVisible({
        visible: phone,
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);

      const seasonBox = (await page.locator('.race-season').boundingBox())!;
      await page.screenshot({
        path: `.runtime/browser/race-season-${theme}-${info.project.name}.png`,
        fullPage: true,
        clip: {
          x: Math.max(0, seasonBox.x - 16),
          y: Math.max(0, seasonBox.y - 16),
          width: seasonBox.width + 32,
          height: seasonBox.height + 32,
        },
      });

      await card(page, 'Lakeside 10K').getByRole('button', { name: 'Lakeside 10K' }).click();
      await expect(page).toHaveURL(new RegExp(`/races\\?race=${lakeside.id}&tab=season$`));
      await expect(
        page.getByRole('combobox', { name: 'Race', exact: true }).locator('option:checked'),
      ).toContainText('Lakeside 10K');
      await expect(
        card(page, 'Lakeside 10K').getByRole('heading').getByRole('button'),
      ).toHaveAttribute('aria-current', 'true');
      await expect(
        card(page, 'Valley Trail 30').getByRole('heading').getByRole('button'),
      ).not.toHaveAttribute('aria-current', 'true');
    } finally {
      await deleteSeason(page, baseURL!, races, phases);
    }
  });
}

const pseudoOpacity = (mark: Locator) =>
  mark.evaluate((element) => getComputedStyle(element, '::before').opacity);

for (const theme of ['light', 'dark']) {
  test(`the Season timeline runs from the first phase of the active plan to the race, with today and the race date on hover and focus (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const valley = race('Valley Trail 30', 40, 'A');
    const phases = [phase('build', -2, 30), phase('taper', 31, 39)];
    const planId = randomUUID();
    try {
      await createSeason(page, baseURL!, [valley], phases);
      await ownerCommand(page, baseURL!, {
        action: 'plan.create',
        values: { id: planId, title: 'Synthetic season plan', startDate: dayFromToday(-2) },
      });
      await page.goto(`/races?race=${valley.id}&tab=season`);
      await expect(page.getByRole('region', { name: 'Season' })).toContainText(
        'Main goal: Valley Trail 30',
      );
      await expect(page.getByRole('region', { name: 'Season' })).toContainText(
        /\d+ races? in the next \d+ weeks/,
      );
      const timeline = page.getByRole('group', {
        name: new RegExp(`^Timeline from ${fullDate(-2)} to `),
      });
      await expect(timeline).toBeVisible();
      const track = (await timeline.locator('.season-timeline-track').boundingBox())!;
      const build = (await timeline.getByRole('button', { name: /^Build, / }).boundingBox())!;
      expect(Math.abs(build.x - track.x)).toBeLessThan(1);
      const today = timeline.getByRole('img', { name: /^Today, week of / });
      await expect(today).toBeVisible();
      const week = (await today.boundingBox())!;
      expect(week.x).toBeGreaterThanOrEqual(track.x - 1);
      expect(week.x + week.width).toBeLessThanOrEqual(track.x + track.width + 1);

      const mark = timeline.getByRole('button', { name: /^Valley Trail 30, .+, A · Main goal$/ });
      await expect(mark).toHaveAttribute('data-date', shortDate(40));
      expect(await pseudoOpacity(mark)).toBe('0');
      await mark.hover();
      expect(await pseudoOpacity(mark)).toBe('1');
      await page.mouse.move(0, 0);
      expect(await pseudoOpacity(mark)).toBe('0');
      await mark.focus();
      expect(await pseudoOpacity(mark)).toBe('1');

      const seasonBox = (await page.locator('.race-season').boundingBox())!;
      await page.screenshot({
        path: `.runtime/browser/season-timeline-${theme}-${info.project.name}.png`,
        fullPage: true,
        clip: {
          x: Math.max(0, seasonBox.x - 16),
          y: Math.max(0, seasonBox.y - 16),
          width: seasonBox.width + 32,
          height: seasonBox.height + 32,
        },
      });
    } finally {
      await deleteSeason(page, baseURL!, [valley], phases, [planId]);
    }
  });
}

test('a race with no phase in the active plan still gets a timeline starting today', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const valley = race('Valley Trail 30', 40);
  const planId = randomUUID();
  try {
    await createSeason(page, baseURL!, [valley]);
    await ownerCommand(page, baseURL!, {
      action: 'plan.create',
      values: { id: planId, title: 'Synthetic empty plan', startDate: dayFromToday(-2) },
    });
    await page.goto(`/races?race=${valley.id}&tab=season`);
    await expect(
      page.getByRole('group', {
        name: new RegExp(`^Timeline from ${fullDate(0)} to `),
      }),
    ).toBeVisible();
  } finally {
    await deleteSeason(page, baseURL!, [valley], [], [planId]);
  }
});

test('each Season card shows the goal of its race plan and nothing without one', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const lakeside = race('Lakeside 10K', 13, 'C');
  const valley = race('Valley Trail 30', 40, 'B');
  const ridge = race('Ridge Sky 25', 69, 'A');
  const races = [lakeside, valley, ridge];
  try {
    await createSeason(page, baseURL!, races);
    for (const [{ id }, target] of [
      [lakeside, 'Under 2h45'],
      [ridge, ''],
    ] as const)
      await ownerCommand(page, baseURL!, {
        action: 'racePlan.create',
        values: { id: randomUUID(), eventId: id, target },
      });
    await page.goto(`/races?race=${valley.id}&tab=season`);
    await expect(card(page, 'Lakeside 10K').locator('.race-season-target')).toHaveText(
      'Goal: Under 2h45',
    );
    await expect(card(page, 'Valley Trail 30')).not.toContainText('Goal');
    await expect(card(page, 'Ridge Sky 25')).not.toContainText('Goal');
  } finally {
    await deleteSeason(page, baseURL!, races, []);
  }
});

test('races saved without a priority show a dashed No priority chip and ask for one', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const races = [race('Lakeside 10K', 13), race('Valley Trail 30', 40)];
  try {
    await createSeason(page, baseURL!, races);
    await page.goto(`/races?race=${races[1]!.id}&tab=season`);
    await expect(page.getByRole('region', { name: 'Season' })).toContainText(
      'Set a priority on a race to see how it fits the season',
    );
    await expect(card(page, 'Lakeside 10K')).toContainText('No priority');
    await expect(card(page, 'Valley Trail 30')).toContainText('No priority');
    await expect(card(page, 'Valley Trail 30')).toContainText('No taper or recovery phase yet');
  } finally {
    await deleteSeason(page, baseURL!, races, []);
  }
});

test('a race title without spaces stays inside its card next to the priority', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const longTitle = `Ultra${'x'.repeat(70)}`;
  const longRace = race(longTitle, 13, 'A');
  const races = [longRace, race('Valley Trail 30', 40, 'B')];
  try {
    await createSeason(page, baseURL!, races);
    await page.goto(`/races?race=${races[1]!.id}&tab=season`);
    const longCard = card(page, longTitle).locator('.race-season-race');
    const cardBox = (await longCard.boundingBox())!;
    const chipBox = (await longCard.locator('.race-priority-chip').boundingBox())!;
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    expect(await longCard.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
  } finally {
    await deleteSeason(page, baseURL!, races, []);
  }
});

test('the Season block leaves out races that are past or over a year away', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const valley = race('Valley Trail 30', 40, 'B');
  const ridge = race('Ridge Sky 25', 69, 'A');
  const past = race('Lakeside 10K', -5, 'C');
  const farAway = race('Coast Trail 50', 400, 'A');
  const races = [valley, ridge, past, farAway];
  try {
    await createSeason(page, baseURL!, races);
    await page.goto(`/races?race=${valley.id}&tab=season`);
    await expect(card(page, 'Valley Trail 30')).toBeVisible();
    await expect(card(page, 'Ridge Sky 25')).toBeVisible();
    await expect(card(page, 'Lakeside 10K')).toHaveCount(0);
    await expect(card(page, 'Coast Trail 50')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Season' })).not.toContainText(
      'Coast Trail 50 on',
    );
    await expect(
      page.getByRole('combobox', { name: 'Race', exact: true }).getByRole('option', {
        name: /^(Lakeside 10K|Coast Trail 50) · /,
      }),
    ).toHaveCount(2);
  } finally {
    await deleteSeason(page, baseURL!, races, []);
  }
});

test('on a phone the race selector has a row of its own so a long race name stays readable', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, 'light');
  const longName = race('Synthetic Mountain Ultra Trail 100 Miles', 40, 'A');
  try {
    await createSeason(page, baseURL!, [longName]);
    await page.goto(`/races?race=${longName.id}&tab=season`);
    const raceSelect = page.getByRole('combobox', { name: 'Race', exact: true });
    const selectWidth = (await raceSelect.boundingBox())!.width;
    const viewportWidth = page.viewportSize()!.width;
    if (info.project.name === 'mobile') expect(selectWidth).toBeGreaterThan(viewportWidth - 80);
    else expect(selectWidth).toBeGreaterThan(300);
  } finally {
    await deleteSeason(page, baseURL!, [longName], []);
  }
});

test('same-day and adjacent race targets stay separate and open the intended preview', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, 'light');
  const first = race('Hillside relay', 241, 'A');
  const races = [first, race('Ridge warmup', 241, 'C'), race('Forest 5K', 242, 'B')];
  try {
    await createSeason(page, baseURL!, races);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 693 });
    await page.goto(`/races?race=${first.id}&tab=season`);
    const track = page.locator('.season-timeline-track');
    for (const { title, id } of races.slice().reverse()) {
      const target = track.getByRole('button', { name: new RegExp('^' + title + ',') });
      await expect(target).toBeVisible();
      const bounds = await target.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      if (info.project.name === 'mobile') await target.tap();
      else await target.click();
      await expect(page.locator('.season-preview h2')).toHaveText(title);
      await expect(page).toHaveURL(new RegExp('race=' + id));
      await expect(target).toHaveAttribute('data-selected', 'true');
    }
    if (info.project.name === 'mobile') {
      await page.getByRole('button', { name: 'View selected race · Hillside relay' }).tap();
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
  } finally {
    await deleteSeason(page, baseURL!, races, []);
  }
});
