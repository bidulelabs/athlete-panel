import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { standaloneAgent } from '../support/agent-cli';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import postgres from 'postgres';
import { syntheticDay } from '../fixtures/historical';
import { recordedFit } from '../fixtures/race-recording';
import { syntheticGpx, trailPaceGpx } from '../fixtures/race-analysis';
import { isolatedDatabaseUrl } from '../support/test-database';
import { signIn, ownerCommand, uploadCourse } from './race-helpers';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

async function proposeUnlink(
  agent: Awaited<ReturnType<typeof standaloneAgent>>,
  id: string,
  summary: string,
) {
  const matches = JSON.parse(await agent.success('race-matches'));
  expect(matches.capabilities).toMatchObject({ propose: true, importRoutes: false });
  expect(matches.races).toHaveLength(1);
  const { expectedRaceRevision, expectedLinkRevision, matchDigest } = matches.races[0];
  const { contextDigest } = matches;
  await writeFile(
    join(agent.home, 'links.json'),
    JSON.stringify({
      contextDigest,
      summary,
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'raceLink.set',
          operation: 'unlink',
          raceId: id,
          matchDigest,
          expectedRaceRevision,
          expectedLinkRevision,
          expectedActivityRevision: null,
          activityId: null,
          route: 'none',
        },
      ],
    }),
  );
  await agent.success('propose', '--check', '--file', 'links.json');
  return JSON.parse(await agent.success('propose', '--file', 'links.json'));
}

for (const theme of ['light', 'dark']) {
  test(
    'an open Review follows the confirmed watch until the review is saved in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID();
      const day = (theme === 'light' ? 1 : 2) + (info.project.name === 'mobile' ? 2 : 0);
      const date = '2024-03-0' + day;
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date, title: 'Ridge ' + id.slice(0, 8), kind: 'race' },
      });
      const addRun = async (title: string, km: number) => {
        const run = {
          ...syntheticDay(date, day).activities[0]!,
          id: randomUUID(),
          externalId: randomUUID(),
          title,
          distanceMeters: km * 1000,
        };
        await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
        return run.id;
      };
      const first = await addRun('Early recording', 12);
      await page.goto('/races?race=' + id);
      await page.getByRole('tab', { name: 'Review', exact: true }).click();
      const watch = page.getByLabel('Watch activity of the race');
      await expect(watch).toContainText('Early recording');
      await expect(watch).toHaveValue('');
      const change = async (name: RegExp) => {
        await page.getByRole('button', { name: 'Find matching activities' }).click();
        const modal = page.getByRole('dialog');
        await modal.getByRole('button', { name: 'Find recordings' }).click();
        await modal.getByRole('radio', { name }).check();
        await modal.getByRole('button', { name: 'Review changes (1)' }).click();
        await modal.getByRole('button', { name: 'Confirm changes' }).click();
        await expect(modal).toHaveCount(0);
      };
      await change(/12(?:\.0+)?\s*km/);
      await expect(watch).toHaveValue(first);
      const second = await addRun('Late upload', 24);
      await change(/24(?:\.0+)?\s*km/);
      await expect(watch).toHaveValue(second);
      await change(/Unlink recording/);
      await expect(watch).toBeEnabled();
      await expect(watch).toHaveValue('');
      await change(/24(?:\.0+)?\s*km/);
      await expect(watch).toHaveValue(second);
      await page.getByRole('button', { name: 'Start the review' }).click();
      await expect(page.getByRole('button', { name: 'Edit result' })).toBeVisible();
      await change(/12(?:\.0+)?\s*km/);
      await expect(page.getByText(/current race recording differs/)).toBeVisible();
      const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
      const { state } = await response.json();
      expect(state.raceReviews).toContainEqual(
        expect.objectContaining({ eventId: id, activity: expect.objectContaining({ id: second }) }),
      );
    },
  );

  test('review a FIT without GPS in ' + theme, async ({ page, baseURL }, info) => {
    await signIn(page, theme);
    const id = randomUUID(),
      date = '2024-06-02';
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, date, title: 'Indoor race ' + id.slice(0, 6), kind: 'race' },
    });
    await page.goto('/races?race=' + id);
    await page.getByRole('button', { name: 'Find matching activities' }).click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: 'Find recordings' }).click();
    await modal.getByRole('radio', { name: 'GPX or FIT without a watch activity' }).check();
    await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
      name: 'watch.fit',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(recordedFit(false).bytes),
    });
    await modal.getByRole('button', { name: 'Review changes (1)' }).click();
    await expect(modal).toContainText('heart rate and cadence data');
    await modal.getByRole('button', { name: 'Confirm changes' }).click();
    const summary = page.locator('.match-summary');
    await expect(summary).toContainText('6 timestamped samples');
    await expect(summary).toContainText('heart rate, cadence');
    await expect(summary).toContainText('Recorded pauses 90 s (1 stop)');
    await expect(summary.getByRole('button', { name: 'View recorded route' })).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.body.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await summary.screenshot({
      path: '.runtime/browser/race-fit-' + info.project.name + '-' + theme + '.png',
    });
    await page.route('**/api/plugins/race-analysis/recording-traces', (route) => route.abort(), {
      times: 1,
    });
    await page.getByRole('tab', { name: 'Analysis', exact: true }).click();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText('No recorded GPS track')).toBeVisible();
    const recorded = page.getByRole('region', { name: 'Recorded splits' });
    await recorded.getByRole('button', { name: '1 km', exact: true }).click();
    await expect(recorded).toContainText('Partial');
    await page.getByRole('button', { name: /Pause ·/ }).click();
    const slider = page.getByRole('slider', { name: 'Recording point' });
    await expect(slider).toHaveValue('2');
    await page.getByRole('button', { name: 'Distance', exact: true }).click();
    await slider.press('ArrowRight');
    await expect(slider).toHaveValue('3');
    await expect(slider).toHaveAttribute('aria-valuetext', /2:30/);
    await page.getByRole('button', { name: 'Elapsed time', exact: true }).click();
    await slider.press('Home');
    await page.getByRole('button', { name: 'Set start' }).click();
    await slider.press('End');
    await page.getByRole('button', { name: 'Set end' }).click();
    const row = page.locator('.interval-row');
    await expect(row).toContainText('Recorded stop1:30');
    await expect(row).toContainText('Moving2:00');
    await page.getByRole('link', { name: 'Interval link' }).click();
    await expect(row).toContainText('Recorded stop1:30');
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await slider.press('Home');
    await page.getByRole('button', { name: 'Set start' }).click();
    await slider.press('ArrowRight');
    await page.getByRole('button', { name: 'Set end' }).click();
    await expect(row).toHaveCount(2);
    await page.getByRole('button', { name: 'Charts', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Cadence' }).uncheck();
    await page.keyboard.press('Escape');
    await expect(page.locator('.trace-lane[data-series="cadence"]')).toHaveCount(0);
    const invalid = new URL(
      (await page.getByRole('link', { name: 'Interval link' }).getAttribute('href')) ?? '',
      page.url(),
    );
    invalid.searchParams.set('from', ' ');
    await page.goto(invalid.href);
    await expect(
      page.getByText('This recording changed or the link is invalid. Select a new interval.'),
    ).toBeVisible();
    await expect(row).toHaveCount(0);
  });

  test('match GPX and approve an agent unlink in ' + theme, async ({ page, baseURL }, info) => {
    await signIn(page, theme);
    const id = randomUUID(),
      title = 'Recorded race ' + id.slice(0, 8);
    const date = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, date, title, kind: 'race' },
    });
    await page.goto('/races?race=' + id);
    await uploadCourse(page, syntheticGpx({ km: 15 }));
    await page.getByRole('button', { name: 'Find matching activities' }).click();
    const modal = page.getByRole('dialog');
    await page.route(
      '**/api/plugins/race-analysis/match-candidates',
      (route) => route.fulfill({ status: 503, json: { message: 'Try again' } }),
      { times: 1 },
    );
    const find = modal.getByRole('button', { name: 'Find recordings' });
    await find.click();
    await expect(modal.getByRole('alert')).toBeVisible();
    await find.click();
    await modal.getByRole('radio', { name: 'GPX or FIT without a watch activity' }).focus();
    await page.keyboard.press('Space');
    await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
      name: 'synthetic.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from(
        syntheticGpx({ km: 12, count: 125, seconds: 3600 }).replaceAll('2027-06-01', date),
      ),
    });
    await expect
      .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await modal.getByRole('button', { name: 'Review changes (1)' }).click();
    await page.screenshot({
      path: '.runtime/browser/race-matching-' + info.project.name + '-' + theme + '.png',
    });
    await modal.getByRole('button', { name: 'Confirm changes' }).click();
    await expect(modal).toHaveCount(0);
    await page.route(
      '**/api/plugins/race-analysis/race-recording',
      (route) => route.fulfill({ status: 503, json: { message: 'Try again' } }),
      { times: 1 },
    );
    await page.reload();
    await page.locator('.match-summary').getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('.match-summary')).toContainText(
      '125 timestamped samples · GPS, elevation',
    );
    await page.getByRole('button', { name: 'View recorded route' }).click();
    await expect(page.getByRole('button', { name: 'Hide recorded route' })).toBeVisible();
    await page.goto('/races?race=' + id + '&tab=overview&route=1');
    await expect(page.getByRole('button', { name: 'Hide recorded route' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Awaiting result' })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.body.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);

    await page.goto('/races?race=' + id + '&tab=analysis');
    const plot = page.locator('.trace-plot').first();
    await plot.scrollIntoViewIfNeeded();
    const { x, y, width } = (await plot.boundingBox())!;
    if (info.project.name === 'mobile') {
      await page.touchscreen.tap(x + width * 0.2, y + 8);
      await page.getByRole('button', { name: 'Set start' }).click();
      // A sticky mobile header can cover a plot still inside the viewport.
      await plot.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const bounds = (await plot.boundingBox())!;
      await page.touchscreen.tap(bounds.x + bounds.width * 0.7, bounds.y + 8);
      await page.getByRole('button', { name: 'Set end' }).click();
    } else {
      await page.mouse.move(x + width * 0.2, y + 8);
      await page.mouse.down();
      await page.mouse.move(x + width * 0.7, y + 8, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.locator('.trace-highlight')).toBeVisible();
    await expect(page.locator('.trace-selected-route')).toHaveAttribute('d', /^M.+L/);
    await expect(page.locator('.trace-lane[data-series="heartRate"]')).toHaveCount(0);
    await page.getByRole('link', { name: 'Interval link' }).click();
    await expect(page.locator('.trace-selected-route')).toBeVisible();
    await page
      .getByRole('region', { name: 'Interval analysis' })
      .getByRole('button', { name: 'Clear' })
      .click();
    await expect(page).not.toHaveURL(/recording=/);
    await expect(page.locator('.trace-highlight, .trace-selected-route')).toHaveCount(0);
    const splits = page.getByRole('region', { name: 'Recorded splits' });
    await splits.getByRole('button', { name: 'Terrain', exact: true }).click();
    await expect(splits).toContainText('Second half even');
    const climb = splits.getByRole('button', { name: /Climb 1/ }).first();
    await climb.click();
    await expect(climb).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.trace-highlight')).toBeVisible();
    await expect(page.locator('.trace-selected-route')).toHaveAttribute('d', /^M.+L/);

    await approveUnlink(page, baseURL!, info, { id, title, date }, 'gpx');
  });

  test(
    'review a paired FIT before retaining or detaching it in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID(),
        title = 'Paired FIT ' + id.slice(0, 8);
      const day = (theme === 'light' ? 1 : 2) + (info.project.name === 'mobile' ? 2 : 0);
      const date = '2024-06-0' + day;
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, date, title, kind: 'race' },
      });
      const run = {
        ...syntheticDay(date, day).activities[0]!,
        id: randomUUID(),
        externalId: randomUUID(),
        distanceMeters: 16000,
      };
      await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
      await page.goto('/races?race=' + id);
      const modal = page.getByRole('dialog');
      const review = modal.getByRole('button', { name: 'Review changes (1)' });
      async function selectRun() {
        await page.getByRole('button', { name: 'Find matching activities' }).click();
        await modal.getByRole('button', { name: 'Find recordings' }).click();
        await modal.getByRole('radio', { name: /16(?:\.0+)?\s*km/ }).check();
      }
      await selectRun();
      await modal.getByRole('combobox', { name: /Recorded route/ }).selectOption('manual');
      await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
        name: 'stationary.fit',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(recordedFit('stationary', date, { pause: false }).bytes),
      });
      await review.click();
      await modal.getByRole('button', { name: 'Confirm changes' }).click();
      await expect(page.locator('.match-summary')).toContainText('6 timestamped samples');
      await expect(page.locator('.match-summary')).not.toContainText('Recorded pauses');
      await expect(page.getByRole('button', { name: 'View recorded route' })).toHaveCount(0);
      await selectRun();
      await review.click();
      await expect(modal).toContainText('Keep FIT measurements without a route');
      await modal.getByRole('button', { name: 'Change selection' }).click();
      await modal.getByRole('radio', { name: /Unlink recording/ }).check();
      await review.click();
      await expect(modal).toContainText('Detach previous FIT measurements');
      await modal.getByRole('button', { name: 'Cancel' }).click();
      await approveUnlink(page, baseURL!, info, { id, title, date }, 'fit');
    },
  );

  async function approveUnlink(
    page: Page,
    baseURL: string,
    info: TestInfo,
    { id, title, date }: { id: string; title: string; date: string },
    format: 'gpx' | 'fit',
  ) {
    const modal = page.getByRole('dialog');
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
    const agent = await standaloneAgent(baseURL);
    const pairing = agent.invoke(
      'connect',
      '--no-open',
      '--label',
      'Synthetic recording assistant',
    );
    let connected = false;
    try {
      await expect.poll(pairing.output).toContain('Approval code:');
      await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
      await page.getByRole('radio', { name: /^Analyse/ }).check();
      await page.getByText('Customize permissions', { exact: true }).click();
      await page.getByText('Shared data', { exact: true }).click();
      await page.getByRole('checkbox', { name: 'Read race history', exact: true }).check();
      await page.getByLabel('First race date').fill(date);
      await page.getByRole('checkbox', { name: /Read recording coverage/ }).check();
      await page.getByRole('checkbox', { name: /Compare recording intervals/ }).check();
      const access = page.getByRole('group', { name: 'Match past races' });
      await access.getByRole('checkbox', { name: title }).check();
      await access.getByRole('checkbox', { name: /Allow link/ }).check();
      await expect(
        access.getByRole('checkbox', { name: /Allow recorded route/ }),
      ).not.toBeChecked();
      await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
      expect(await pairing.done).toBe(0);
      connected = true;
      expect(pairing.output()).toContain('race-matches');
      await expect(page.locator('.permission-receipt')).toContainText(title);
      await expect(page.locator('.permission-receipt')).toContainText(
        'Heart rate and cadence coverage excluded',
      );
      const coverage = JSON.parse(await agent.success('race-recording', id));
      expect(coverage).toMatchObject({
        sensorsShared: false,
        coverage: { timestampedSamples: format === 'fit' ? 6 : 125, format },
      });
      expect(coverage.intervalAccess.sensors).toBe(false);
      if (format === 'fit') {
        const file = join(agent.home, 'sections.json');
        await writeFile(
          file,
          JSON.stringify({
            raceId: id,
            stamp: coverage.intervalAccess.stamp,
            intervals: [{ axis: 'seconds', from: 0, to: 210 }],
          }),
        );
        const result = JSON.parse(await agent.success('race-intervals', '--file', file));
        const [section] = result.sections;
        // This paired FIT has a 90-second sample gap with a running watch timer.
        expect(section.stats).toMatchObject({
          recordedPauseSeconds: 0,
          movingSeconds: null,
          gaps: 1,
          excludedSeconds: 90,
        });
        expect(section.stats).not.toHaveProperty('sensors');
        await page.goto(section.ownerPath);
        const row = page.locator('.interval-row');
        await expect(row).toContainText('Recorded stop0:00');
        await expect(row).toContainText('1 gap · 1:30 excluded');
      }
      const summary = 'Unlink ' + format.toUpperCase() + ' for ' + title;
      const proposal = await proposeUnlink(agent, id, summary);
      await page.goto('/agent');
      await page
        .locator('.proposal-row')
        .filter({ hasText: summary })
        .getByRole('button', { name: /^Review / })
        .click();
      const changes = modal.getByRole('region', { name: 'Race recording changes' });
      if (format === 'fit') {
        await expect(changes).toContainText('FIT measurements without a route');
        await expect(changes).toContainText('Detach previous FIT measurements');
      } else {
        await expect(changes).toContainText('Uploaded recording');
        await expect(changes).toContainText('Detach previous route');
      }
      await expect(changes).toContainText('Unlinked');
      await expect
        .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path:
          '.runtime/browser/race-agent-' + format + '-' + info.project.name + '-' + theme + '.png',
      });
      const apply = modal.getByRole('button', { name: 'Apply change' });
      await expect(apply).toBeDisabled();
      await modal.getByRole('checkbox').check();
      const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
      await apply.click();
      const applied = await application;
      expect(applied.ok(), await applied.text()).toBe(true);
      expect(JSON.parse(await agent.success('race-matches')).decisions).toContainEqual({
        id: proposal.id,
        ownerPath: '/agent?proposal=' + proposal.id,
        status: 'applied',
      });
      await page.goto('/races?race=' + id);
      await page.getByRole('tab', { name: 'Course', exact: true }).click();
      if (format === 'gpx')
        await expect(page.getByRole('button', { name: 'Replace GPX', exact: true })).toBeVisible();
      await expect(page.locator('.match-summary')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'View recorded route' })).toHaveCount(0);
    } finally {
      if (connected) await agent.success('disconnect');
      else pairing.child.kill();
      await agent.dispose();
    }
  }
}

test('replacing a long recording on page two returns to the first split', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = randomUUID(),
    date = '2024-08-03';
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id, date, title: 'Replacement ' + id.slice(0, 6), kind: 'race', raceType: 'road' },
  });
  await page.goto('/races?race=' + id);
  async function upload(km: number) {
    await page.getByRole('button', { name: 'Find matching activities' }).click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: 'Find recordings' }).click();
    await modal.getByRole('radio', { name: 'GPX or FIT without a watch activity' }).check();
    await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
      name: 'course-' + km + '.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from(
        syntheticGpx({ km, count: km * 10 + 1, seconds: km * 300 }).replaceAll('2027-06-01', date),
      ),
    });
    await modal.getByRole('button', { name: 'Review changes (1)' }).click();
    await modal.getByRole('button', { name: 'Confirm changes' }).click();
    await expect(modal).toHaveCount(0);
  }
  await upload(52);
  await page.getByRole('tab', { name: 'Analysis', exact: true }).click();
  const splits = page.getByRole('region', { name: 'Recorded splits' });
  await splits.getByRole('button', { name: '1 km', exact: true }).click();
  await splits.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(splits.getByText('Split 51', { exact: true })).toBeVisible();
  await upload(4);
  await expect(splits.getByText('Split 1', { exact: true })).toBeVisible();
  await expect(splits.getByText('Split 51', { exact: true })).toHaveCount(0);
  await expect(splits.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
});

test('a near-stop breaks only the pace line and a slow climb stays visible', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, 'light');
  const id = randomUUID();
  const date = info.project.name === 'mobile' ? '2024-07-14' : '2024-07-13';
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id, date, title: 'Ridge trail', kind: 'race' },
  });
  await page.goto('/races?race=' + id);
  await page.getByRole('button', { name: 'Find matching activities' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByRole('button', { name: 'Find recordings' }).click();
  await modal.getByRole('radio', { name: 'GPX or FIT without a watch activity' }).check();
  await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
    name: 'ridge.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(trailPaceGpx(date)),
  });
  await modal.getByRole('button', { name: 'Review changes (1)' }).click();
  await modal.getByRole('button', { name: 'Confirm changes' }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('tab', { name: 'Analysis', exact: true }).click();
  await page.getByRole('button', { name: 'Elapsed time', exact: true }).click();
  const pace = page.locator('.trace-lane[data-series="pace"]');
  await expect(pace).toContainText('log scale');
  const slider = page.getByRole('slider', { name: 'Recording point' });
  await slider.fill('30');
  await expect(pace.locator('strong')).toHaveText('—');
  await expect(pace.locator('.trace-plot i')).toHaveCount(0);
  await expect(pace.locator('.trace-plot path[stroke]')).toHaveAttribute('d', /^M[^M]+M[^M]+$/);
  await expect(page.locator('.trace-lane[data-series="elevation"] .trace-plot i')).toBeVisible();
  await slider.fill('43');
  await expect(pace.locator('strong')).toHaveText('29:31');
  await expect(pace.locator('.trace-plot i')).toBeVisible();
});
