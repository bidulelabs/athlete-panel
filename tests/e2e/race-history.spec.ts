import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { signIn, ownerCommand } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { syntheticDay } from '../fixtures/historical';

test('race activity edits use the refreshed race day and survive reloading a stale draft', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const date = '2022-05-07',
    id = randomUUID(),
    title = 'Hill Run ' + id.slice(0, 6);
  const run = {
    ...syntheticDay(date, 17).activities[0]!,
    id: randomUUID(),
    externalId: randomUUID(),
    title,
  };
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
  } finally {
    await sql.end();
  }
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id, date, title, kind: 'race' },
  });
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.create',
    values: {
      eventId: id,
      raceDate: date,
      planned: null,
      outcome: 'finished',
      activity: {
        id: run.id,
        startedAt: run.startedAt,
        durationSeconds: run.durationSeconds,
        distanceMeters: run.distanceMeters,
        elevationGainMeters: run.elevationMeters,
        averageHeartRate: run.averageHeartRateBpm,
      },
    },
  });
  await page.goto('/races?history=1&year=all&raceIds=' + id);
  await expect(page.getByText('Shared selection · Selected races', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View activity', exact: true }).click();
  const details = page.getByRole('dialog', { name: title, exact: true });
  const edit = details.getByRole('button', { name: 'Edit sport' });
  const editor = page.getByRole('dialog', { name: 'Edit sport' });
  const subgroup = editor.getByRole('combobox', { name: 'Sport subgroup' });
  await edit.click();
  await subgroup.selectOption('trail_running');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) =>
      url.pathname === '/api/workspace' &&
      url.searchParams.get('from') === date &&
      url.searchParams.get('to') === date,
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await editor.getByRole('button', { name: 'Save sport' }).click();
    await expect(editor).toHaveCount(0);
    await expect(edit).toBeDisabled();
  } finally {
    release();
  }
  await expect(details).toContainText(/trail running/i);
  await edit.click();
  await expect(subgroup).toHaveValue('trail_running');
  await editor.getByRole('button', { name: 'Use imported sport' }).click();
  await expect(details).not.toContainText(/trail running/i);
  await edit.click();
  await subgroup.selectOption('trail_running');
  const other = await page.request.post('/api/plugins/activity-records/set-sport', {
    headers: { Origin: baseURL! },
    data: {
      idempotencyKey: randomUUID(),
      id: run.id,
      expectedRevision: 3,
      selection: { sport: 'running', sportSubgroup: 'treadmill_running' },
    },
  });
  expect(other.ok(), await other.text()).toBe(true);
  await editor.getByRole('button', { name: 'Save sport' }).click();
  await editor.getByRole('button', { name: 'Reload saved data' }).click();
  await editor.getByRole('button', { name: 'Keep editing with this version' }).click();
  await expect(subgroup).toHaveValue('trail_running');
  await editor.getByRole('button', { name: 'Save sport' }).click();
  await expect(details).toContainText(/trail running/i);
});

for (const theme of ['light', 'dark']) {
  test(
    'race history keeps filters and focus, retries and confirms editions in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID(),
        title = 'Summit Trail ' + id.slice(0, 6);
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date: '2024-06-02', title, kind: 'race' },
      });
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: {
          id: randomUUID(),
          date: '2024-06-08',
          title: 'River Run ' + id,
          kind: 'race',
          raceType: 'road',
        },
      });
      await page.goto('/races?race=' + id + '&tab=season');
      await page.getByRole('button', { name: /^Past \d/ }).click();
      await page.route(
        '**/api/plugins/race-analysis/race-history',
        (route) => route.fulfill({ status: 503, body: '{}' }),
        { times: 1 },
      );
      await page.getByText('Open race history', { exact: true }).click();
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      // Other tests can populate several pages of more recent results.
      await expect(page.locator('article.rh-row').first()).toBeVisible();
      if (info.project.name === 'mobile')
        await page
          .locator('summary')
          .filter({ hasText: /^Filters ·/ })
          .click();
      await page.getByLabel('Race name', { exact: true }).fill(title);
      await page.getByRole('combobox', { name: 'Race type', exact: true }).selectOption('trail');
      await page.getByRole('combobox', { name: 'Missing', exact: true }).selectOption('result');
      await page.getByRole('button', { name: 'Apply filters' }).press('Enter');
      const row = page.locator('article.rh-row');
      await expect(row).toHaveCount(1);
      await expect(row.getByRole('button', { name: title })).toBeVisible();
      await expect(row).toContainText('No result');
      await row.getByRole('button', { name: 'Link activity' }).click();
      const chooser = page.getByRole('dialog', { name: 'Find matching activities' });
      const choices = await chooser.locator('label').allTextContents();
      const newer = choices.findIndex((t) => t.includes('River Run ' + id));
      expect(newer).toBeGreaterThanOrEqual(0);
      expect(choices.findIndex((t) => t.includes(title))).toBeGreaterThan(newer);
      await page.keyboard.press('Escape');
      await expect(chooser).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.body.scrollWidth - innerWidth))
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: '.runtime/browser/race-history-' + info.project.name + '-' + theme + '.png',
        fullPage: true,
        scale: 'css',
      });
      const period = page.getByText(/^All races in this period/);
      await period.click();
      await expect(page.getByRole('region', { name: 'Period totals' })).toBeVisible();
      await period.click();
      const review = row.getByRole('button', { name: 'Record result' });
      await review.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Record result' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await page.getByRole('button', { name: 'Back to race history' }).click();
      await expect(review).toBeFocused();
      await expect(page.getByLabel('Race name', { exact: true })).toHaveValue(title);
      await row.getByText('Editions', { exact: true }).click();
      await row.getByRole('button', { name: 'Confirm edition' }).click();
      const modal = page.getByRole('dialog');
      await modal.getByLabel('Course variant').fill('Short');
      await modal.getByLabel(/Course distance/).fill('12');
      await modal.getByRole('button', { name: 'Confirm edition' }).click();
      await expect(row).toContainText('Short');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(row).toContainText('Editions');
      if (info.project.name === 'mobile')
        await page
          .locator('summary')
          .filter({ hasText: /^Filters ·/ })
          .click();
      await page.getByLabel('Race name', { exact: true }).fill('unknown-' + id);
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page.getByText('No races match these filters')).toBeVisible();
    },
  );
}
for (const drafts of [false, true])
  test(
    drafts
      ? 'owner reviews and applies a scoped race result from the standalone agent'
      : 'owner opts in and standalone agent reads only the selected race',
    async ({ page, baseURL }, info) => {
      await signIn(page, drafts ? 'dark' : 'light');
      const id = randomUUID(),
        title = 'Bridge Run ' + id.slice(0, 6);
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date: '2024-07-14', title, kind: 'race' },
      });
      const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
      try {
        await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
      } finally {
        await sql.end();
      }
      const agent = await standaloneAgent(baseURL!);
      const pairing = agent.invoke('connect', '--no-open', '--label', 'Race history browser');
      let connected = false;
      try {
        await expect.poll(pairing.output).toContain('Approval code:');
        await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
        await page.getByText('Customize permissions', { exact: true }).click();
        await page.getByText('Shared data', { exact: true }).click();
        const read = page.getByRole('checkbox', { name: 'Read race history', exact: true });
        await expect(read).toBeChecked();
        await page.getByRole('radio', { name: /^Analyse/ }).check();
        await expect(read).not.toBeChecked();
        await read.check();
        for (const label of [
          'Recorded activities',
          'Health measurements',
          'Plans, workouts and completion',
          'Current profile, goals, events and injuries',
        ])
          await page.getByRole('checkbox', { name: label, exact: true }).uncheck();
        await page.getByLabel('First race date').fill('2024-01-01');
        await page.getByLabel('Last race date').fill('2024-12-31');
        await page.getByRole('checkbox', { name: /All races in these dates/ }).uncheck();
        await page
          .getByRole('group', { name: 'Race history', exact: true })
          .getByRole('checkbox', { name: title })
          .check();
        await page.getByRole('checkbox', { name: /Read result metrics/ }).check();
        if (drafts) {
          await page.getByRole('checkbox', { name: /Share official results/ }).check();
          const propose = page.getByRole('checkbox', { name: /Allow result proposals/ });
          await expect(propose).not.toBeChecked();
          await propose.check();
          await page.getByRole('checkbox', { name: 'Allow suggested lessons' }).check();
        }
        await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
        expect(await pairing.done).toBe(0);
        connected = true;
        await expect(page.locator('.permission-receipt')).toContainText(title);
        expect(pairing.output()).toContain('race-history');
        const results = JSON.parse(await agent.success('race-history'));
        const overview = JSON.parse(await agent.success('race-overview', id));
        expect(overview).toMatchObject({
          raceId: id,
          state: 'past',
          ownerPath: '/races?race=' + id + '&tab=overview',
        });
        expect(overview.recording).toBeUndefined();
        expect(overview.actions.map((a: { label: string }) => a.label)).toEqual(['Record result']);
        expect(results.access).toEqual({
          raceHistory: true,
          raceResults: true,
          ...(drafts && { structured: true }),
          activities: false,
          manual: false,
        });
        expect(results.rows.map((r: { id: string }) => r.id)).toEqual([id]);
        if (drafts) {
          expect(results.proposals).toMatchObject({ results: true, lessons: true });
          const summary = 'Record the reported finish for ' + title;
          await writeFile(
            join(agent.home, 'result.json'),
            JSON.stringify({
              summary,
              idempotencyKey: randomUUID(),
              contextDigest: results.rows[0].result.contextDigest,
              commands: [
                {
                  action: 'raceResult.patch',
                  raceId: id,
                  source: 'owner',
                  values: { outcome: 'finished', officialSeconds: 93787 },
                  suggestedLessons: [{ kind: 'repeat', text: 'Keep the opening pace steady.' }],
                },
              ],
            }),
          );
          await agent.success('propose', '--check', '--file', 'result.json');
          await agent.success('propose', '--file', 'result.json');
          await page.goto(overview.ownerPath);
          await page.getByRole('button', { name: 'Review proposal', exact: true }).click();
          await page.getByRole('button', { name: 'Reject proposal', exact: true }).click();
          await page.getByRole('button', { name: 'Confirm rejection' }).click();
          await page.getByRole('button', { name: 'Back to ' + title + ' · 2024-07-14' }).click();
          await expect(page.getByRole('heading', { name: 'Awaiting result' })).toBeVisible();
          const replacement = JSON.parse(await readFile(join(agent.home, 'result.json'), 'utf8'));
          await writeFile(
            join(agent.home, 'result.json'),
            JSON.stringify({ ...replacement, idempotencyKey: randomUUID() }),
          );
          await agent.success('propose', '--file', 'result.json');
          await page.goto(overview.ownerPath);
          await page.getByRole('button', { name: 'Review proposal', exact: true }).click();
          const modal = page.getByRole('dialog', { name: 'Review proposed changes' });
          await expect(modal).toContainText('26:03:07');
          const proposalURL = page.url();
          await expect(modal).toContainText('Assistant suggestion');
          const apply = modal.getByRole('button', { name: /^Apply all/ });
          await expect(apply).toBeDisabled();
          await modal.getByRole('checkbox', { name: /I confirm the official facts/ }).check();
          await apply.click();
          await expect(modal).toHaveCount(0);
          const back = page.getByRole('button', { name: 'Back to ' + title + ' · 2024-07-14' });
          await expect(back).toBeFocused();
          await back.press('Enter');
          const panel = page.getByRole('region', { name: 'Race overview' });
          await expect(panel).toBeFocused();
          await expect(panel).toContainText('26:03:07');
          await page.screenshot({
            path: '.runtime/browser/overview-finish-dark-' + info.project.name + '.png',
          });
          await expect(panel.getByText('Review proposal')).toHaveCount(0);
          expect(JSON.parse(await agent.success('race-overview', id))).toMatchObject({
            state: 'reviewed',
            result: { timeSeconds: 93787, timeSource: 'official' },
          });

          // Revisit the same proposal after the owner has turned off Race analysis.
          await page.route('**/api/workspace?*', async (route) => {
            const response = await route.fetch();
            const body = await response.json();
            body.plugins = body.plugins.map((plugin: { id: string }) =>
              plugin.id === 'race-analysis' ? { ...plugin, enabled: false } : plugin,
            );
            await route.fulfill({ response, json: body });
          });
          await page.goto(proposalURL);
          await expect(modal).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(modal).toHaveCount(0);
          await expect(back).toHaveCount(0);
          await page.unroute('**/api/workspace?*');
        }
        await page.goto(results.ownerPath);
        if (drafts) await expect(page.locator('article.rh-row')).toContainText('26:03:07');
        await expect(page.locator('article.rh-row')).toHaveCount(1);
        await expect(page.locator('article.rh-row')).toContainText(title);
      } finally {
        if (connected) await agent.success('disconnect');
        else pairing.child.kill();
        await agent.dispose();
      }
    },
  );
