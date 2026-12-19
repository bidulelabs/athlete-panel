import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';

const longAgo = '2017-04-12';
const banner = (page: Page) => page.getByRole('region', { name: "Today's session", exact: true });
const sessionRow = (page: Page, title: string) =>
  banner(page).locator('[data-today-workout]').filter({ hasText: title });

async function dateToday(page: Page) {
  const today = await page.locator('.calendar-day[aria-current="date"]').getAttribute('data-date');
  return today!;
}

async function planForToday(
  page: Page,
  baseURL: string,
  title: string,
  values: Record<string, unknown>,
  order?: number,
) {
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: {
      id: randomUUID(),
      title,
      schedule: { kind: 'independent', date: await dateToday(page) },
      ...(order ? { order } : {}),
      ...values,
    },
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}

test('today’s session is marked completed from the banner and today’s card follows', async ({
  page,
  baseURL,
}, testInfo) => {
  const title = `Hill intervals ${randomUUID().slice(0, 8)}`;
  await signIn(page, 'light');
  await planForToday(page, baseURL!, title, {
    sport: 'running',
    durationSeconds: 3600,
    distanceMeters: 10500,
    plannedElevationGainMeters: 160,
    steps: [
      {
        kind: 'repeat',
        times: 4,
        steps: [
          {
            kind: 'work',
            durationSeconds: 180,
            target: { kind: 'paceSecondsPerKilometer', min: 215, max: 215 },
          },
          { kind: 'recovery', durationSeconds: 120 },
        ],
      },
    ],
  });
  const row = sessionRow(page, title);
  await expect(row.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(row).toContainText('Today,');
  await expect(row.locator('.calendar-today-facts')).toHaveText(
    '1h · 10.5 km · 160 m climbing · 4 × 3 min · 3:35 / km',
  );
  const complete = row.getByRole('button', { name: 'Mark completed', exact: true });
  await expect(row.getByRole('button', { name: 'Open session', exact: true })).toBeVisible();
  if (testInfo.project.name === 'mobile') {
    const rowBox = (await row.boundingBox())!;
    const buttonBox = (await complete.boundingBox())!;
    expect(rowBox.height).toBeLessThan(340);
    expect(buttonBox.height).toBeGreaterThanOrEqual(44);
    expect(buttonBox.width).toBeGreaterThan(rowBox.width - 48);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await complete.click();
  const completed = row.getByRole('button', { name: 'Completed', exact: true });
  await expect(completed).toBeDisabled();
  await expect(complete).toHaveCount(0);
  await expect(banner(page).getByRole('status')).toHaveText(`${title} marked completed`);
  const card = page
    .locator(`[data-date="${await dateToday(page)}"]`)
    .getByRole('button', { name: `Open ${title}`, exact: true });
  await expect(card.locator('.workout-status')).toHaveText('Completed');
  await page.reload();
  await expect(completed).toBeDisabled();
});

test('Open session shows the workout details of that row', async ({ page, baseURL }) => {
  const title = `Tempo ${randomUUID().slice(0, 8)}`;
  await signIn(page, 'dark');
  await planForToday(page, baseURL!, title, { sport: 'running', durationSeconds: 2400 });
  await sessionRow(page, title).getByRole('button', { name: 'Open session', exact: true }).click();
  const inspector = page
    .getByRole('complementary', { name: 'Workout details' })
    .or(page.getByRole('dialog', { name: 'Workout details' }));
  await expect(inspector.getByRole('heading', { name: title, exact: true })).toBeVisible();
});

test('several workouts today get one banner row for the longest run and the others stay on the card', async ({
  page,
  baseURL,
}) => {
  const suffix = randomUUID().slice(0, 8);
  const trail = `Trail run ${suffix}`;
  const shortRun = `Shakeout ${suffix}`;
  const ride = `Evening ride ${suffix}`;
  const core = `Core ${suffix}`;
  const rest = `Rest ${suffix}`;
  await signIn(page, 'light');
  await planForToday(page, baseURL!, rest, { kind: 'rest', sport: null }, 1);
  await planForToday(page, baseURL!, core, { sport: 'fitness_equipment', durationSeconds: 600 }, 1);
  await planForToday(page, baseURL!, ride, { sport: 'cycling', durationSeconds: 7200 }, 1);
  await planForToday(page, baseURL!, shortRun, { sport: 'running', durationSeconds: 900 }, 1);
  await planForToday(
    page,
    baseURL!,
    trail,
    { sport: 'running', sportSubgroup: 'trail_running', durationSeconds: 3300 },
    1,
  );
  await expect(banner(page).locator('[data-today-workout]')).toHaveCount(1);
  await expect(sessionRow(page, trail)).toHaveCount(1);
  for (const other of [shortRun, ride, core, rest]) {
    await expect(banner(page).getByText(other)).toHaveCount(0);
    await expect(
      page
        .locator(`[data-date="${await dateToday(page)}"]`)
        .getByRole('button', { name: `Open ${other}`, exact: true }),
    ).toBeVisible();
  }
  await sessionRow(page, trail)
    .getByRole('button', { name: 'Mark completed', exact: true })
    .click();
  await expect(
    sessionRow(page, trail).getByRole('button', { name: 'Completed', exact: true }),
  ).toBeDisabled();
});

test('a day without a run gets the bike ride in the banner', async ({ page, baseURL }) => {
  const suffix = randomUUID().slice(0, 8);
  const ride = `Indoor ride ${suffix}`;
  const gym = `Gym ${suffix}`;
  await signIn(page, 'dark');
  await planForToday(page, baseURL!, gym, { sport: 'fitness_equipment', durationSeconds: 5400 }, 1);
  await planForToday(page, baseURL!, ride, { sport: 'cycling', durationSeconds: 3600 }, 1);
  await expect(banner(page).locator('[data-today-workout]')).toHaveCount(1);
  await expect(sessionRow(page, ride)).toHaveCount(1);
});

test('the banner is hidden on another week and back on the week of today', async ({
  page,
  baseURL,
}) => {
  const title = `Steady ${randomUUID().slice(0, 8)}`;
  await signIn(page, 'light');
  await planForToday(page, baseURL!, title, { sport: 'running', durationSeconds: 3000 });
  await expect(sessionRow(page, title)).toBeVisible();
  await page.getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(
    page
      .locator(`[data-date="${await dateToday(page)}"]`)
      .getByRole('button', { name: `Open ${title}`, exact: true }),
  ).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await goToCalendarDate(page, longAgo);
  await expect(banner(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(sessionRow(page, title)).toBeVisible();
});
