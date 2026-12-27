import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { syntheticDay } from '../fixtures/historical';
import { syntheticGpx } from '../fixtures/race-analysis';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import { signIn, ownerCommand } from './race-helpers';

// Keep recording requests visible to Playwright after navigating to race history.
test.use({ serviceWorkers: 'block' });

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

async function fixture(page: Page, baseURL: string, date: string, title: string) {
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id, date, title, kind: 'race' },
  });
  await page.goto('/races?race=' + id);
  return { id, title, date };
}
async function run(date: string, km: number, cached = false) {
  const activity = {
    ...syntheticDay(date, 5).activities[0]!,
    id: randomUUID(),
    externalId: randomUUID(),
    distanceMeters: km * 1000,
    startedAt: date + (km === 19 ? 'T13:30:00Z' : 'T08:30:00Z'),
    durationSeconds: km * 420,
    elevationMeters: km * 40,
  };
  await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${activity.id},1,${sql.json(activity)})`;
  if (cached)
    await sql`insert into activity_records.routes(activity_id,gpx) values(${activity.id},${syntheticGpx({ km, seconds: activity.durationSeconds, ascent: activity.elevationMeters })})`;
  return activity;
}

async function mockAvailability(page: Page, date: string, id: string) {
  // Intercept the picker responses only, keeping this browser fixture offline.
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const known = await run(date, 18);
  const older = await run(date, 19);
  let empty = true;
  await page.route('**/race-analysis/match-candidates', async (route) => {
    const response = await route.fetch();
    const rows = await response.json();
    const row = rows.find((r: { raceId: string }) => r.raceId === id);
    row.candidates = empty
      ? []
      : [known, older].map((activity) => {
          const candidate = row.candidates.find((c: { id: string }) => c.id === activity.id);
          const unknown = activity.id === older.id;
          return {
            ...candidate,
            routeAvailable: !unknown,
            garminGps: {
              evidence: unknown ? 'unknown' : 'hint',
              availability: 'ready',
              action: unknown ? 'tryGarmin' : 'provider',
              reason: unknown
                ? 'GPS unknown. The Garmin summary has no route information.'
                : 'Garmin reports a GPS track.',
            },
          };
        });
    await wait;
    await route.fulfill({ response, json: rows });
  });
  return {
    resume,
    populate: () => {
      empty = false;
    },
  };
}

for (const theme of ['light', 'dark']) {
  test(
    'review Garmin hints, unknown GPS and retry safely in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const date =
        '2024-01-' + (10 + (theme === 'light' ? 1 : 2) + (info.project.name === 'mobile' ? 2 : 0));
      const { id } = await fixture(page, baseURL!, date, 'Alpine winter trail');
      const modal = page.getByRole('dialog');
      const button = (name: string) => modal.getByRole('button', { name, exact: true });
      const snapshot = async (state: string) => {
        await expect
          .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          scale: 'css',
          path:
            '.runtime/browser/race-gps-' + state + '-' + info.project.name + '-' + theme + '.png',
        });
      };
      await page.getByRole('button', { name: 'Find matching activities' }).click();
      const { resume, populate } = await mockAvailability(page, date, id);
      await button('Find recordings').click();
      try {
        await expect(button('Searching…')).toBeDisabled();
      } finally {
        resume();
      }
      await expect(modal).toContainText('No compatible recording');
      populate();
      await button('Choose races').click();
      await button('Find recordings').click();
      const hint = modal.getByRole('radio', { name: /Garmin reports a GPS track/ });
      await hint.focus();
      await hint.press('Space');
      const save = modal.getByRole('checkbox', { name: 'Save GPS track with this race' });
      await expect(save).toBeChecked();
      await expect(modal).toContainText('1 Garmin download on confirmation');
      await snapshot('hint');
      await save.press('Space');
      await expect(modal).toContainText('0 Garmin downloads on confirmation');
      await button('Review changes (1)').click();
      await button('Change selection').click();
      await expect(save).not.toBeChecked();
      await modal.getByRole('radio', { name: /GPS unknown/ }).check();
      const attempt = modal.getByRole('checkbox', { name: /Try Garmin/ });
      await expect(attempt).not.toBeChecked();
      await attempt.press('Space');
      await expect(attempt).toBeChecked();
      await snapshot('unknown');
      await button('Review changes (1)').click();
      await expect(modal).toContainText('Try Garmin · download original');
      await snapshot('review');
      const attempts: string[] = [];
      await page.route('**/race-analysis/save-matches', async (route) => {
        const body = route.request().postDataJSON();
        expect(body.commands[0].route).toBe('tryGarmin');
        attempts.push(body.idempotencyKey);
        await route.fulfill({
          status: 409,
          json: {
            error: { code: 'no_gps', message: 'The Garmin original contains no GPS track.' },
          },
        });
      });
      await button('Confirm changes').click();
      await expect(modal.getByRole('alert')).toContainText(
        'Use Change selection to refresh recordings',
      );
      await snapshot('retry');
      await button('Retry confirmation').click();
      await expect.poll(() => attempts.length).toBe(2);
      expect(attempts[1]).toBe(attempts[0]);
      await button('Change selection').click();
      await attempt.press('Space');
      await button('Review changes (1)').click();
      await expect(modal).toContainText('0 Garmin downloads on confirmation');
    },
  );
}

for (const replacement of ['none', 'manual', 'linked upload']) {
  test(
    'refreshes after a Garmin 429 before confirming ' + replacement,
    async ({ page, baseURL }, info) => {
      await signIn(page, 'light');
      const linked = replacement === 'linked upload';
      const day =
        (linked ? 24 : replacement === 'none' ? 20 : 22) + (info.project.name === 'mobile' ? 1 : 0);
      // A failed attempt can leave a linked recording on the original race day.
      const date = `${2024 - info.retry}-01-${day}`;
      const activity = await run(date, 18);
      const race = await fixture(page, baseURL!, date, 'Cooldown recovery');
      const modal = page.getByRole('dialog');
      const button = (name: string) => modal.getByRole('button', { name, exact: true });
      if (linked) {
        await page.getByRole('button', { name: 'Find matching activities' }).click();
        await button('Find recordings').click();
        await modal.locator('.match-candidate').getByRole('radio').check();
        await button('Review changes (1)').click();
        await button('Confirm changes').click();
        await expect(modal).toHaveCount(0);
        await page.goto('/races?history=1&year=all&raceIds=' + race.id);
      }
      let requests = 0;
      let searches = 0;
      await page.route('**/race-analysis/match-candidates', async (route) => {
        const response = await route.fetch();
        const rows = await response.json();
        const row = rows[0];
        const candidate = row.candidates.find((c: { id: string }) => c.id === activity.id);
        // The first request uses simulated ready evidence. Leave the refreshed server
        // digest intact to exercise a real save with no Garmin connection.
        if (++searches === 1) row.matchDigest = 'a'.repeat(64);
        candidate.routeAvailable = !requests;
        candidate.garminGps = requests
          ? {
              evidence: 'hint',
              availability: 'rateLimited',
              action: null,
              reason: 'Garmin is limiting downloads.',
            }
          : {
              evidence: 'hint',
              availability: 'ready',
              action: 'provider',
              reason: 'Garmin reports a GPS track.',
            };
        await route.fulfill({ response, json: rows });
      });
      await page.route('**/race-analysis/save-matches', async (route) => {
        const command = route.request().postDataJSON().commands[0];
        if (command.route === 'none') return route.continue();
        expect(command.route).toBe('provider');
        requests++;
        await route.fulfill({
          status: 429,
          headers: { 'Retry-After': '90' },
          json: { error: { code: 'rate_limited', message: 'Retry in 90 seconds.' } },
        });
      });
      if (linked) {
        await page.getByText('More actions', { exact: true }).press('Enter');
        await page.getByRole('button', { name: 'Manage GPS track' }).press('Enter');
        await expect(modal.getByRole('radio', { name: /Current recording/ })).toBeChecked();
      } else {
        await page.getByRole('button', { name: 'Find matching activities' }).click();
        await button('Find recordings').click();
        await modal.getByRole('radio', { name: /Garmin reports a GPS track/ }).check();
      }
      await button('Review changes (1)').click();
      await button('Confirm changes').click();
      await expect(modal.getByRole('alert')).toContainText('refresh recordings');
      await button('Change selection').click();
      const refreshed = modal.getByRole('radio', { name: /Garmin is limiting downloads/ });
      await expect(refreshed).not.toBeChecked();
      await refreshed.check();
      await expect(modal.getByRole('checkbox', { name: /Save GPS track/ })).toHaveCount(0);
      if (replacement !== 'none') {
        await modal.getByRole('combobox', { name: 'Recorded route' }).selectOption('manual');
        await modal.getByLabel('Recorded GPX or FIT file').setInputFiles({
          name: 'recovery.gpx',
          mimeType: 'application/gpx+xml',
          buffer: Buffer.from(
            syntheticGpx({ km: 18, count: 125, seconds: 7560 }).replaceAll('2027-06-01', date),
          ),
        });
      }
      await button('Review changes (1)').click();
      await expect(modal).toContainText('0 Garmin downloads on confirmation');
      await expect(modal).toContainText(
        replacement === 'none' ? 'No recorded route' : 'recovery.gpx',
      );
      await button('Confirm changes').click();
      await expect(modal).toHaveCount(0);
      expect(searches).toBe(2);
      expect(requests).toBe(1);
    },
  );
}

async function propose(
  page: Page,
  baseURL: string,
  race: Awaited<ReturnType<typeof fixture>>,
  activity: Awaited<ReturnType<typeof run>>,
  allowed: boolean,
) {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  const agent = await standaloneAgent(baseURL);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Race GPS assistant');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    const access = page.getByRole('group', { name: 'Match past races' });
    await access.getByRole('checkbox', { name: race.title }).check();
    await access.getByRole('checkbox', { name: /Allow link/ }).check();
    if (allowed) await access.getByRole('checkbox', { name: /Allow recorded route/ }).check();
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    const history = agent.invoke('race-history');
    expect(await history.done).not.toBe(0);
    expect(history.output()).not.toContain(race.title);
    const json = await agent.success('race-matches');
    expect(json).not.toContain(activity.externalId);
    expect(json).not.toMatch(/<trkpt|sourceAccountId|synthetic-a|latitude|longitude/);
    const { contextDigest, races, capabilities } = JSON.parse(json);
    expect(capabilities.importRoutes).toBe(allowed);
    const { expectedRaceRevision, expectedLinkRevision, matchDigest, candidates } = races[0];
    const candidate = candidates.find((c: { id: string }) => c.id === activity.id);
    expect(candidate.garminGps).toMatchObject({
      evidence: 'cached',
      action: allowed ? 'provider' : null,
      availability: allowed ? 'local' : 'withheld',
    });
    const summary = 'Reuse saved track for ' + race.title;
    const command = {
      action: 'raceLink.set',
      operation: 'relink',
      raceId: race.id,
      activityId: activity.id,
      expectedRaceRevision,
      expectedLinkRevision,
      expectedActivityRevision: candidate.revision,
      matchDigest,
      route: 'provider',
    };
    await writeFile(
      join(agent.home, 'gps.json'),
      JSON.stringify({ summary, contextDigest, idempotencyKey: randomUUID(), commands: [command] }),
    );
    if (!allowed) {
      for (const flags of [['--check'], []]) {
        const denied = agent.invoke('propose', ...flags, '--file', 'gps.json');
        expect(await denied.done).not.toBe(0);
        expect(denied.output()).toMatch(/forbidden|does not allow/i);
      }
      return;
    }
    await agent.success('propose', '--check', '--file', 'gps.json');
    const submit = async () => JSON.parse(await agent.success('propose', '--file', 'gps.json'));
    const draft = await submit();
    expect((await submit()).id).toBe(draft.id);
    const { decisions } = JSON.parse(await agent.success('race-matches'));
    expect(decisions[0].ownerPath).toBe('/agent?proposal=' + draft.id);
    await page.goto(decisions[0].ownerPath);
    const modal = page.getByRole('dialog');
    await expect(modal).toContainText('0 Garmin downloads on confirmation');
    await expect(modal).toContainText('Reuse saved Garmin GPS track');
    await page.screenshot({
      scale: 'css',
      path:
        '.runtime/browser/race-gps-agent-' +
        (page.viewportSize()!.width < 600 ? 'mobile' : 'desktop') +
        '.png',
    });
    await modal.getByRole('checkbox').check();
    await modal.getByRole('button', { name: 'Apply change' }).click();
    await expect(modal).toHaveCount(0);
    expect(JSON.parse(await agent.success('race-matches')).decisions[0].status).toBe('applied');
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
}

test('standalone CLI respects the separate import right on a confirmed recording', async ({
  page,
  baseURL,
}, info) => {
  test.slow();
  await signIn(page, info.project.name === 'mobile' ? 'dark' : 'light');
  const date = new Date(Date.now() - (info.project.name === 'mobile' ? 11 : 10) * 86400000)
    .toISOString()
    .slice(0, 10);
  const race = await fixture(page, baseURL!, date, 'Canyon trail ' + randomUUID().slice(0, 5));
  const activity = await run(date, 21, true);
  await page.getByRole('button', { name: 'Find matching activities' }).click();
  const modal = page.getByRole('dialog');
  const matching = page.waitForResponse((r) => r.url().endsWith('/race-analysis/match-candidates'));
  await modal.getByRole('button', { name: 'Find recordings' }).click();
  const [{ candidates }] = await (await matching).json();
  const candidate = candidates.findIndex((c: { id: string }) => c.id === activity.id);
  expect(candidate).toBeGreaterThanOrEqual(0);
  await modal.locator('.match-candidate').getByRole('radio').nth(candidate).check();
  await modal.getByRole('checkbox', { name: 'Save GPS track with this race' }).press('Space');
  await modal.getByRole('button', { name: 'Review changes (1)' }).click();
  await modal.getByRole('button', { name: 'Confirm changes' }).click();
  await expect(modal).toHaveCount(0);
  await propose(page, baseURL!, race, activity, false);
  await propose(page, baseURL!, race, activity, true);
});
