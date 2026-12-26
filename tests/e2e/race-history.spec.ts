import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { signIn, ownerCommand } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { syntheticGpx } from '../fixtures/race-analysis';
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
  const row = page.locator('article.rh-row');
  await expect(row.getByRole('button', { name: 'View activity' })).toHaveCount(0);
  await row.getByText('More actions').press('Enter');
  await expect(row.getByRole('button', { name: 'Open calendar' })).toBeVisible();
  await row.getByRole('button', { name: 'Manage GPS track' }).press('Enter');
  const picker = page.getByRole('dialog', { name: 'Manage GPS track' });
  await expect(picker.getByRole('radio', { name: /Current recording/ })).toBeChecked();
  await expect(picker).not.toContainText('There is no clear match');
  await page.keyboard.press('Escape');
  await expect(row.getByRole('button', { name: 'Manage GPS track' })).toBeFocused();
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
      await row.getByText('More actions').press('Enter');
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
      await row.getByText('More actions').press('Enter');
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
// Return while the rejection is still refreshing the workspace. Release both
// real JSON responses in one turn so the first history result is superseded
// in the same commit in which the row would normally regain focus.
async function backDuringRejection(page: Page) {
  await page.evaluate(() => {
    const json = Response.prototype.json;
    let release!: () => void;
    const together = new Promise<void>((resolve) => {
      release = resolve;
    });
    let rejecting = false;
    Response.prototype.json = async function () {
      const body = await json.call(this);
      const path = new URL(this.url).pathname;
      if (path === '/api/plugins/agent-bridge/reject-proposals') rejecting = true;
      if (rejecting && path === '/api/workspace') {
        document.documentElement.dataset.refreshHeld = 'yes';
        await together;
      } else if (rejecting && path === '/api/plugins/race-analysis/race-history') {
        Response.prototype.json = json;
        release();
      }
      return body;
    };
  });
  await page.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-refresh-held', 'yes');
  let reads = 0;
  const refreshed = page.waitForResponse(
    (response) => response.url().endsWith('/race-analysis/race-history') && ++reads === 2,
  );
  await page.goBack();
  await refreshed;
}

for (const flow of ['read', 'review', 'back'] as const)
  test(
    {
      read: 'owner opts in and standalone agent reads only the selected race',
      review: 'owner reviews and applies a scoped race result from the standalone agent',
      back: 'Back during proposal rejection keeps the race history URL and final row focus',
    }[flow],
    async ({ page, baseURL }, info) => {
      const drafts = flow !== 'read';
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
          const status = page.getByRole('checkbox', { name: /Share race proposal status/ });
          await expect(status).not.toBeChecked();
          await status.check();
          await page.getByRole('checkbox', { name: 'Allow suggested lessons' }).check();
          if (flow === 'review') {
            await page.getByRole('checkbox', { name: /Read race feedback/ }).check();
            await page.getByRole('checkbox', { name: /Propose race feedback/ }).check();
          }
        }
        await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
        expect(await pairing.done).toBe(0);
        connected = true;
        await expect(page.locator('.permission-receipt')).toContainText(title);
        expect(pairing.output()).toContain('race-history');
        const results = JSON.parse(await agent.success('race-history'));
        expect(results.totals.coverage).toEqual({ results: { count: 0, eligible: 1 } });
        expect(results.totals.recorded).toBeUndefined();
        if (!drafts) {
          const denied = agent.invoke('race-proposals');
          expect(await denied.done).not.toBe(0);
          expect(denied.output()).toContain('Approve race proposal status');
        }
        expect(Object.keys(results.missingPaths)).toEqual(['result']);
        expect(results.incomplete.preview[0].missing).toEqual(['result']);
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
          ...(flow === 'review' && { feedback: true }),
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
          const pending = JSON.parse(await agent.success('propose', '--file', 'result.json'));
          const filter = { kind: 'raceResult', raceId: id, status: 'pending' };
          await writeFile(join(agent.home, 'filter.json'), JSON.stringify(filter));
          const status = async () =>
            JSON.parse(await agent.success('race-proposals', '--file', 'filter.json'));
          expect((await status()).items).toMatchObject([
            {
              proposalId: pending.id,
              status: 'pending',
              ownerPath: pending.ownerPath,
              nextStep: 'review',
            },
          ]);
          expect(JSON.parse(await agent.success('race-overview', id)).actions).toEqual([
            { label: 'Review proposal', path: pending.ownerPath },
          ]);
          await page.route(
            '**/api/plugins/agent-bridge/pending-races',
            (route) => route.fulfill({ status: 503, body: '{}' }),
            { times: 1 },
          );
          await page.goto(results.ownerPath);
          await expect(page.getByRole('region', { name: 'Filtered totals' })).toContainText(
            'Results recorded 0/1',
          );
          await expect(
            page.getByText('Could not load race proposals.', { exact: false }),
          ).toBeVisible();
          let resume!: () => void;
          const hold = new Promise<void>((resolve) => {
            resume = resolve;
          });
          await page.route(
            '**/api/plugins/agent-bridge/pending-races',
            async (route) => {
              await hold;
              await route.continue();
            },
            { times: 1 },
          );
          await page.getByRole('button', { name: 'Retry proposals' }).press('Enter');
          try {
            await expect(page.getByText('Checking for pending race proposals…')).toBeVisible();
            await expect(
              page.getByRole('button', { name: 'View race', exact: true }),
            ).toBeVisible();
          } finally {
            resume();
          }
          await expect(page.getByText('Awaiting approval', { exact: true })).toBeVisible();
          const historyAction = page.getByRole('button', { name: 'Review proposal', exact: true });
          const detail = page.getByLabel('More actions for ' + title);
          if (info.project.name === 'desktop') {
            const reviewBox = (await historyAction.boundingBox())!;
            expect((await detail.boundingBox())!.y).toBeGreaterThanOrEqual(
              reviewBox.y + reviewBox.height - 1,
            );
          }
          const historyUrl = new URL(page.url());
          historyUrl.searchParams.sort();
          await page.getByRole('button', { name: 'Review proposal', exact: true }).press('Enter');
          await expect(page).toHaveURL(new RegExp('proposal=' + pending.id));
          await page.getByRole('button', { name: 'Reject proposal', exact: true }).click();
          if (flow === 'back') {
            await backDuringRejection(page);
          } else {
            await page.getByRole('button', { name: 'Confirm rejection' }).click();
            await expect(page).toHaveURL('/agent');
            await expect(page.getByRole('alertdialog')).toHaveCount(0);
            await expect(page.getByRole('dialog')).toHaveCount(0);
            const returnButton = page.getByRole('button', { name: 'Back to race history' });
            await expect(returnButton).toBeFocused();
            await returnButton.press('Enter');
          }
          await expect(page).toHaveURL((url) => {
            url.searchParams.sort();
            return url.href === historyUrl.href;
          });
          await expect(page.getByRole('region', { name: 'Filtered totals' })).toContainText(
            'Results recorded 0/1',
          );
          await expect(
            page.getByRole('button', { name: 'Record result', exact: true }),
          ).toBeFocused();
          expect(
            JSON.parse(await agent.success('race-history')).totals.coverage.results.count,
          ).toBe(0);
          expect((await status()).items).toEqual([]);
          if (flow === 'back') return;
          const replacement = JSON.parse(await readFile(join(agent.home, 'result.json'), 'utf8'));
          await writeFile(
            join(agent.home, 'result.json'),
            JSON.stringify({
              ...replacement,
              idempotencyKey: randomUUID(),
              retryRejected: pending.id,
            }),
          );
          await agent.success('propose', '--file', 'result.json');
          await page.goto(overview.ownerPath);
          await expect(page.getByText('Awaiting approval', { exact: true })).toBeVisible();
          await expect(
            page.getByRole('button', { name: 'Record result', exact: true }),
          ).toHaveCount(0);
          await page.getByRole('button', { name: 'Review proposal', exact: true }).click();
          const modal = page.getByRole('dialog', { name: 'Review proposed changes' });
          await expect(modal).toContainText('26:03:07');
          const proposalURL = page.url();
          const other = await page.context().newPage();
          await other.goto(proposalURL);
          const observer = other.getByRole('dialog', { name: 'Review proposed changes' });
          await expect(
            observer.getByRole('button', { name: 'Apply result', exact: true }),
          ).toBeVisible();
          await page.bringToFront();
          await expect(modal).toContainText('Assistant suggestion');
          const apply = modal.getByRole('button', { name: 'Apply result', exact: true });
          await expect(apply).toBeDisabled();
          await modal
            .getByRole('checkbox', {
              name: 'I confirm the official facts. I approve adding the proposed lesson.',
              exact: true,
            })
            .check();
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

          await other.reload();
          await expect(observer.getByText('applied', { exact: true })).toBeVisible();
          await expect(
            observer.getByRole('button', { name: 'Apply result', exact: true }),
          ).toHaveCount(0);
          await other.close();
          const source = JSON.parse(await agent.success('race-history')).rows[0].feedback;
          expect(source).toMatchObject({
            source: 'raceReview',
            date: '2024-07-14',
            limiters: null,
          });
          await writeFile(
            join(agent.home, 'feedback.json'),
            JSON.stringify({
              summary: 'Report legs and heat for ' + title,
              idempotencyKey: randomUUID(),
              contextDigest: source.contextDigest,
              commands: [
                {
                  action: 'raceFeedback.patch',
                  raceId: id,
                  values: { limiters: ['legs', 'heat'] },
                },
              ],
            }),
          );
          expect(
            JSON.parse(await agent.success('propose', '--check', '--file', 'feedback.json'))
              .raceFeedback.fields,
          ).toEqual([{ key: 'limiters', before: null, after: ['legs', 'heat'] }]);
          const report = JSON.parse(await agent.success('propose', '--file', 'feedback.json'));
          await page.goto(report.ownerPath);
          await expect(modal).toContainText('Not answered → Legs, Heat');
          const accept = modal.getByRole('button', { name: 'Apply feedback' });
          await expect(accept).toBeDisabled();
          await modal
            .getByRole('checkbox', { name: 'I confirm these are my reported answers.' })
            .check();
          await accept.click();
          await expect(modal).toHaveCount(0);
          expect(
            JSON.parse(await agent.success('race-history')).totals.limitations.factors,
          ).toEqual({ legs: 1, heat: 1 });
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
        if (drafts) {
          await expect(page.locator('article.rh-row')).toContainText('26:03:07');
          await expect(page.getByRole('region', { name: 'Filtered totals' })).toContainText(
            'Results recorded 1/1',
          );
          expect(
            JSON.parse(await agent.success('race-history')).totals.coverage.results.count,
          ).toBe(1);
        }
        await expect(page.locator('article.rh-row')).toHaveCount(1);
        await expect(page.locator('article.rh-row')).toContainText(title);
      } finally {
        if (connected) await agent.success('disconnect');
        else pairing.child.kill();
        await agent.dispose();
      }
    },
  );

test('a refreshed inbox hides a resolved race proposal while other drafts remain pending', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const raceId = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id: raceId, date: '2024-06-11', title: 'Ridge refresh', kind: 'race' },
  });
  await page.clock.install();
  // The navigation poll still reports other proposals after this one was resolved in another tab.
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const query = new URL(route.request().url()).searchParams;
    body.pendingProposalsPage.remaining = query.get('from') === query.get('to') ? 1 : 2;
    await route.fulfill({ response, json: body });
  });
  const endpoint = '**/api/plugins/agent-bridge/pending-races';
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: [
        { raceId, proposalId: randomUUID(), kind: 'raceResult' },
        { raceId, proposalId: randomUUID(), kind: 'raceLink' },
      ],
    }),
  );
  await page.goto('/races?history=1&year=all&raceIds=' + raceId);
  const review = page.getByRole('button', { name: 'Review proposal', exact: true });
  await expect(review).toHaveCount(2);
  await expect(review.first()).toHaveAccessibleDescription('Result');
  await expect(review.last()).toHaveAccessibleDescription('Recording');
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(endpoint, async (route) => {
    await held;
    await route.fulfill({ json: [] });
  });
  try {
    await page.clock.fastForward(31_000);
    await expect(page.getByText('Checking for pending race proposals…')).toBeVisible();
    await expect(review).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View race', exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('button', { name: 'Record result', exact: true })).toBeVisible();
  await expect(review).toHaveCount(0);
});

test('the standalone agent and owner count every recording across pages before a GPS review', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  const search = 'Cedar ' + randomUUID().slice(0, 8);
  const post = async (name: string, data: object) => {
    const response = await page.request.post('/api/plugins/race-analysis/' + name, {
      headers: { Origin: baseURL! },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
    for (const [i, minutes] of [20, 30, 40, 50].entries()) {
      const date = '2023-04-0' + (i + 1),
        id = randomUUID(),
        title = search + ' ' + minutes;
      const run = {
        ...syntheticDay(date, 5).activities[0]!,
        id: randomUUID(),
        externalId: randomUUID(),
        title,
        durationSeconds: minutes * 60,
        startedAt: date + 'T08:30:00Z',
        distanceMeters: 5000,
        elevationMeters: 0,
      };
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date, title, kind: 'race' },
      });
      await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
      if (i === 0)
        await sql`insert into activity_records.routes(activity_id,gpx) values(${run.id},${syntheticGpx({ km: 5, seconds: 1200, ascent: 0 })})`;
      const [m] = await post('match-candidates', { raceIds: [id] });
      await post('save-matches', {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'raceLink.set',
            operation: 'link',
            raceId: id,
            expectedLinkRevision: m.expectedLinkRevision,
            expectedRaceRevision: m.expectedRaceRevision,
            matchDigest: m.matchDigest,
            activityId: run.id,
            expectedActivityRevision: 1,
            route: i === 0 ? 'provider' : 'none',
          },
        ],
      });
      if (i < 2)
        await ownerCommand(page, baseURL!, {
          action: 'raceReview.create',
          values: {
            eventId: id,
            raceDate: date,
            planned: null,
            outcome: 'finished',
            officialSeconds: (minutes - 1) * 60,
          },
        });
    }
  } finally {
    await sql.end();
  }
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Race summary reader');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Read race history', exact: true }).check();
    await page.getByLabel('First race date').fill('2023-04-01');
    await page.getByLabel('Last race date').fill('2023-04-04');
    await page.getByRole('checkbox', { name: /Read result metrics/ }).check();
    await page.getByRole('checkbox', { name: /Share official results/ }).check();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    const query = { year: 2023, search, limit: 2, page: 2, sort: 'time', direction: 'asc' };
    await writeFile(join(agent.home, 'range.json'), JSON.stringify(query));
    const result = JSON.parse(await agent.success('race-history', '--file', 'range.json'));
    expect(result.totals).toEqual((await post('race-history', query)).totals);
    expect(result.totals).toMatchObject({
      events: 4,
      starts: 2,
      unknown: 2,
      recorded: { durationSeconds: { count: 4, value: 8400 } },
      coverage: {
        activities: { count: 4, eligible: 4 },
        results: { count: 2, eligible: 4 },
        tracks: { count: 1, eligible: 4 },
      },
    });
    expect(result.rows).toHaveLength(2);
    expect(result.missingPaths.route).toContain('scopeFrom=2023-04-01');
    const writes: string[] = [];
    page.on('request', (req) => {
      if (/save-matches|uploads|mutate|garmin\//.test(req.url())) writes.push(req.url());
    });
    await page.goto(result.ownerPath);
    const summary = page.getByRole('region', { name: 'Filtered totals' });
    await expect(summary).toContainText('2h 20m');
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await summary.getByText('Complete missing information').press('Enter');
    await expect(summary).toContainText('3 entries need attention');
    const missing = summary.getByRole('button', { name: /Missing GPS track/ });
    await missing.press('Enter');
    const params = (path: string) => Object.fromEntries(new URL(path, baseURL).searchParams);
    expect(params(page.url())).toEqual(params(result.missingPaths.route));
    await expect(summary).toContainText('Recorded GPS tracks 0/3');
    await expect(page.getByRole('button', { name: 'Manage GPS track', exact: true })).toHaveCount(
      2,
    );
    await page.goBack();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await expect(missing).toBeFocused();
    expect(writes).toEqual([]);
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});

test('empty history remains readable without Agent workspace and never queries its inbox', async ({
  page,
}) => {
  await signIn(page, 'light');
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.plugins = body.plugins.map((p: { id: string }) =>
      p.id === 'agent-bridge' ? { ...p, enabled: false } : p,
    );
    body.state.events = [];
    await route.fulfill({ response, json: body });
  });
  let inboxReads = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/pending-races')) inboxReads++;
  });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/plugins/race-analysis/race-history', async (route) => {
    await hold;
    await route.continue();
  });
  await page.goto('/races?history=1&year=1100');
  try {
    await expect(page.getByText('Loading race history…')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('heading', { name: 'No past races yet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Filtered totals' })).toContainText(
    '0/0 recordings',
  );
  await expect(page.getByText('Complete missing information')).toHaveCount(0);
  expect(inboxReads).toBe(0);
});
