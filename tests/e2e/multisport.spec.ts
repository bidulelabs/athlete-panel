import { test, expect } from '@playwright/test';
import postgres from 'postgres';
import { signIn } from '../support/browser-login';
import { isolatedDatabaseUrl } from '../support/test-database';
import type { MultisportLoad } from '@athlete-panel/contracts';
import { sportFixture, loadWeek } from '../fixtures/multisport';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
const created: { workout: string[]; activity: string[] } = { workout: [], activity: [] };
test.beforeAll(async () => {
  const fixture = sportFixture();
  for (const kind of ['activity', 'workout'] as const) {
    const table = kind === 'activity' ? 'activity_records.records' : 'training.records';
    for (const item of kind === 'activity' ? fixture.activities : fixture.workouts) {
      const inserted =
        await sql`insert into ${sql(table)}(kind,id,revision,data) values(${kind},${item.id},1,${sql.json(item)}) on conflict do nothing returning id`;
      if (inserted.length) created[kind].push(item.id);
    }
  }
});
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));
test.afterAll(async () => {
  try {
    if (created.workout.length)
      await sql`delete from training.records where kind='workout' and id in ${sql(created.workout)}`;
    if (created.activity.length)
      await sql`delete from activity_records.records where kind='activity' and id in ${sql(created.activity)}`;
  } finally {
    await sql.end();
  }
});
for (const theme of ['light', 'dark']) {
  test(
    'inspect the same running week in Calendar and Charts by keyboard in ' + theme,
    { tag: '@smoke' },
    async ({ page }, info) => {
      await page.route('**/api/workspace?**', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.state.profile = { ...body.state.profile, weekStartsOnPreference: 'monday' };
        await route.fulfill({ response, json: body });
      });
      await signIn(page, theme);
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 800 });
      await page.goto('/calendar?date=' + loadWeek);
      const week = page.locator('[data-week-start="' + loadWeek + '"]');
      await week.locator('.week-summary-toggle').click();
      const tab = week.getByRole('tab', { name: 'Summary', exact: true });
      await tab.focus();
      await page.route(
        '**/api/plugins/training/multisport-load',
        (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }),
        { times: 1 },
      );
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await week.getByRole('button', { name: 'Try again' }).click();
      const running = week.getByRole('button', { name: 'Inspect Running' });
      await expect(running).toContainText('1 of 2');
      await expect(week.locator('.sport-breakdown')).toContainText('7 sets');
      await running.focus();
      await page.keyboard.press('Enter');
      const sheet = page.getByRole('dialog', { name: 'Running' });
      await expect(sheet).toContainText('River path run');
      await expect(sheet).toContainText('Hill repeats');
      await expect(sheet).toContainText('No heart rate');
      await expect(sheet).toContainText('162 bpm average');
      expect(
        await sheet.locator('.sport-detail').evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(running).toBeFocused();
      await week.getByText('Coverage & sources').click();
      await expect(week.locator('.sport-foot')).toContainText('No records on');
      await week.getByRole('link', { name: 'View in Charts' }).click();
      await expect(page).toHaveURL(/\/charts\?.*week=2026-02-16/);
      // The calendar has the same Inspect button while the route is changing.
      await expect(page.getByRole('heading', { name: 'Charts', exact: true })).toBeVisible();
      await expect(week).toHaveCount(0);
      const chartRunning = page.getByRole('button', { name: 'Inspect Running' });
      await expect(chartRunning).toContainText('1 of 2');
      await chartRunning.click();
      await expect(sheet).toContainText('River path run');
      // A same-week workspace refresh must update the open detail without dismissing it.
      await page.route('**/api/plugins/training/multisport-load', async (route) => {
        const response = await route.fetch();
        const load: MultisportLoad = await response.json();
        const run = load.current.sports
          .flatMap((sport) => sport.recordings)
          .find((recording) => recording.title === 'River path run')!;
        run.title = 'Updated river run';
        await route.fulfill({ response, json: load });
      });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(sheet).toContainText('Updated river run');
      await page.keyboard.press('Escape');
      await expect(chartRunning).toBeFocused();
      // Mobile browsers can enlarge innerWidth to fit overflowing content.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );
    },
  );
}
