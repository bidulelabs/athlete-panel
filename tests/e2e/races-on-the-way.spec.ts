import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';

const inDays = (days: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function createEvents(
  page: Page,
  baseURL: string,
  events: { title: string; days: number; kind?: string; priority?: string }[],
) {
  const ids: string[] = [];
  for (const { title, days, kind = 'race', priority } of events) {
    const id = randomUUID();
    ids.push(id);
    await ownerCommand(page, baseURL, {
      action: 'event.create',
      values: { id, title, date: inDays(days), kind, ...(priority && { priority }) },
    });
  }
  return ids;
}
async function showOnlyEvents(page: Page, ids: string[]) {
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.state.events = body.state.events.filter((event: { id: string }) => ids.includes(event.id));
    await route.fulfill({ response, json: body });
  });
}
async function deleteEvents(page: Page, baseURL: string, ids: string[]) {
  for (const id of ids)
    await ownerCommand(page, baseURL, { action: 'event.delete', id, expectedRevision: 1 });
}

for (const theme of ['light', 'dark']) {
  test(`Preparation names the races on the way and lists them by week (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const ids = await createEvents(page, baseURL!, [
      { title: 'Valley Trail 30', days: 50, priority: 'B' },
      { title: 'Lakeside 10K', days: 30, priority: 'C' },
      { title: 'Evening 5K', days: 50 },
      { title: 'Ridge Sky 25', days: 80, priority: 'A' },
      { title: 'Summer goal', days: 40, kind: 'goal' },
    ]);
    try {
      await showOnlyEvents(page, ids);
      await page.goto(`/races?race=${ids[0]}`);
      await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Races on the way' }).locator('li')).toHaveText([
        /^Lakeside 10K \(C · Training race\) is on the way, \w{3,4} \d{1,2} \w{3,4}\.$/,
        /^Evening 5K is on the way, \w{3,4} \d{1,2} \w{3,4}\.$/,
      ]);

      await page.getByText('Week by week', { exact: true }).click();
      const weeks = page.getByRole('table').filter({ hasText: 'Week of' });
      await expect(weeks.getByRole('columnheader')).toHaveText([
        'Week of',
        'Phase',
        'Target',
        'Planned',
        'Races',
      ]);
      const lakesideWeek = weeks.locator('tbody tr', { hasText: 'Lakeside 10K' });
      await expect(lakesideWeek).toHaveCount(1);
      await expect(lakesideWeek.locator('.race-week-race')).toHaveCount(1);
      await expect(lakesideWeek.locator('[data-slot="badge"] [aria-hidden="true"]')).toHaveText(
        'C',
      );
      await expect(lakesideWeek.locator('[data-slot="badge"] .sr-only')).toHaveText(
        'C · Training race',
      );
      await expect(weeks.locator('tbody tr', { hasText: 'Evening 5K' })).toHaveCount(1);
      await expect(weeks.locator('[data-slot="badge"]')).toHaveCount(1);
      await expect(weeks).not.toContainText('Ridge Sky 25');
      await expect(weeks).not.toContainText('Summer goal');
      if (info.project.name === 'mobile') {
        await page.setViewportSize({ width: 320, height: 800 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBe(320);
        await expect(page.locator('.phone-navigation')).toBeInViewport({ ratio: 1 });
        await page.getByLabel('Target', { exact: true }).focus();
        await page
          .getByRole('button', { name: 'Save preparation', exact: true })
          .click({ trial: true });
      }
      await page.locator('.race-countdown').screenshot({
        path: `.runtime/browser/races-on-the-way-${theme}-${info.project.name}.png`,
      });
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await deleteEvents(page, baseURL!, ids);
    }
  });
}

test('Preparation shows no line and no Races column when no other race is on the way', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const ids = await createEvents(page, baseURL!, [
    { title: 'Valley Trail 30', days: 10, priority: 'B' },
    { title: 'Ridge Sky 25', days: 80, priority: 'A' },
    { title: 'Spring goal', days: 5, kind: 'goal' },
  ]);
  try {
    await showOnlyEvents(page, ids);
    await page.goto(`/races?race=${ids[0]}`);
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await expect(page.locator('.race-countdown-amount')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Races on the way' })).toHaveCount(0);
    await page.getByText('Week by week', { exact: true }).click();
    await expect(
      page.getByRole('table').filter({ hasText: 'Week of' }).getByRole('columnheader'),
    ).toHaveText(['Week of', 'Phase', 'Target', 'Planned']);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await deleteEvents(page, baseURL!, ids);
  }
});
