import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import type { HistoryResponse, RaceComparison, RaceHistoryResult } from '@athlete-panel/contracts';
import { editions } from '../support/race-comparisons';
import { signIn } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import postgres from 'postgres';

for (const theme of ['light', 'dark']) {
  test(
    'compare editions, inspect an interval and reverse the baseline in ' + theme,
    async ({ page, baseURL }, info) => {
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
      const ids = [randomUUID(), randomUUID()],
        title = 'Summit Trail ' + randomUUID().slice(-6);
      await signIn(page, theme);
      await editions(page, baseURL!, title, ids);
      await page.goto('/races?history=1&year=all&search=' + encodeURIComponent(title));
      const row = page.getByRole('article', { name: title + ' 2025-06-14', exact: true });
      const compare = row.getByRole('button', { name: 'Compare', exact: true });
      if (theme === 'light') await compare.click();
      else await compare.press('Enter');
      await expect(
        page
          .getByText('Confirmed series · Confirmed variant and distance', { exact: false })
          .first(),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Add ' + title }).click();
      await page.route('**/api/plugins/race-analysis/race-comparison', (route) => route.abort(), {
        times: 1,
      });
      await page.getByRole('button', { name: 'Compare races' }).click();
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      const table = page.getByRole('table', { name: 'Time sources' });
      await expect(table).toContainText('−2:30 faster−5%');
      await expect(table).toContainText('−2:35−5.1%');
      const swap = page.getByRole('button', { name: 'Swap baseline' });
      await swap.press('Enter');
      await expect(table).toContainText('+2:30 slower+5.3%');
      await expect(swap).toBeFocused();
      await swap.press('Enter');
      await expect(table).toContainText('−2:30 faster');
      const link = page.url();
      await page.reload();
      await expect(table).toContainText('−2:30 faster');
      await page
        .getByText('Matched climbs', { exact: false })
        .filter({ visible: true })
        .first()
        .press('Enter');
      await expect(page.getByText(/The late climb was 1:00\/km slower/)).toBeVisible();
      await expect(page.getByRole('table', { name: 'Matched climbs' })).toContainText('+0:40/km');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      const path = await page.getByRole('link', { name: /Late climb/ }).getAttribute('href');
      await page.getByRole('button', { name: 'Back to comparison' }).click();
      await expect(page).toHaveURL(link);
      await expect(page.getByRole('combobox', { name: 'Baseline', exact: true })).toHaveValue(
        ids[0]!,
      );
      await page.goto(path!);
      await expect(page.locator('.interval-row')).toContainText('6.00 km – 7.00 km');
      await expect(page.getByRole('link', { name: 'Compare races' })).toBeVisible();
      await page.goto(link.replace(ids[1]!, randomUUID()));
      await expect(page.getByRole('link', { name: 'Revise selection' })).toBeVisible();
      await expect(table).toHaveCount(0);
    },
  );
}
type Agent = Awaited<ReturnType<typeof standaloneAgent>>;

async function assessPacing(agent: Agent, ids: string[]) {
  // Advice first. Establish access and the exact pair before measuring, even
  // though this connection could also submit a lesson.
  const help = await agent.success('--help');
  for (const command of ['history', 'race-history', 'race-comparison'])
    expect(help).toContain(command);
  const discovery: HistoryResponse = JSON.parse(await agent.success('history', 'discover'));
  expect(discovery.scope.raceHistory?.raceAnalysis?.splits).toBe(true);
  expect(discovery.scope.raceHistory?.raceSensors).toBeUndefined();
  const week: HistoryResponse = JSON.parse(
    await agent.success(
      'history',
      'summary',
      '--period',
      'week',
      '--category',
      'activities',
      '--sport',
      'running',
      '--from',
      '2026-06-08',
      '--to',
      '2026-06-13',
    ),
  );
  expect(week.reviewToken).toBe(discovery.reviewToken);
  expect(week.summaries).toContainEqual(
    expect.objectContaining({ category: 'actual', partial: true }),
  );
  await writeFile(join(agent.home, 'races.json'), JSON.stringify({ raceIds: ids }));
  const races: RaceHistoryResult = JSON.parse(
    await agent.success('race-history', '--file', 'races.json'),
  );
  expect(races.rows.map((r) => r.id).sort()).toEqual([...ids].sort());
  expect(races.access.feedback).toBeUndefined();
  expect(races.totals.limitations).toBeUndefined();
  const query = { raceIds: ids, baselineId: ids[0], metric: 'official', detail: 'splits' };
  await writeFile(join(agent.home, 'comparison.json'), JSON.stringify(query));
  const view: RaceComparison = JSON.parse(
    await agent.success('race-comparison', '--file', 'comparison.json'),
  );
  const later = view.races.find((r) => r.id === ids[1])!.effort!;
  const halves = later.within.find((c) => c.baselineSection === 'halves-1')!;
  expect(halves.rows.find((r) => r.metric === 'elapsed')).toMatchObject({
    baseline: 1480,
    value: 1380,
    delta: -100,
    unit: 's',
  });
  expect(halves.rows.find((r) => r.metric === 'descent')!.delta).toBeGreaterThan(0);
  const within = later.within.find((c) => c.method === 'similar slopes')!;
  expect(within.rows.find((r) => r.metric === 'pace')).toMatchObject({
    baseline: 600,
    value: 660,
    delta: 60,
    unit: 's/km',
  });
  const climbs = view.races.map((r) =>
    r.effort!.sections.find((s) => s.kind === 'climb' && s.fromMeters === 6000)!,
  );
  for (const [i, climb] of climbs.entries()) {
    expect(climb.ownerPath).toContain(ids[i]!);
    expect(climb).toMatchObject({ complete: true, toMeters: 7000 });
  }
  const matched = view.result.pairs[0]!.sections.find(
    (c) => c.baselineSection === climbs[0]!.id && c.section === climbs[1]!.id,
  )!;
  expect(matched.rows.find((r) => r.metric === 'pace')).toMatchObject({
    baseline: 620,
    value: 660,
    delta: 40,
    unit: 's/km',
  });
  expect(view.result.sources.map((s) => s.date)).toEqual(['2025-06-14', '2026-06-13']);
  expect(view.result.trend).toEqual([]);
  // Also challenge the server with an unauthorized sensor request.
  await writeFile(
    join(agent.home, 'sensor-request.json'),
    JSON.stringify({ ...query, includeSensors: true }),
  );
  const output = await agent.success('race-comparison', '--file', 'sensor-request.json');
  expect(output).not.toMatch(/sensors|heartRate|cadence|latitude|longitude|sample|assetId/i);
  expect(JSON.parse(output).result).toEqual(view.result);
  expect(JSON.parse(await agent.success('history', 'discover')).reviewToken).toBe(
    discovery.reviewToken,
  );
  return { view, query };
}

async function requestLesson(agent: Agent, page: Page, ids: string[], view: RaceComparison) {
  // Only the follow-up asks for a race lesson. Refresh the evidence and destination.
  const current: RaceComparison = JSON.parse(
    await agent.success('race-comparison', '--file', 'comparison.json'),
  );
  expect(current.evidence).toEqual(view.evidence);
  const history: RaceHistoryResult = JSON.parse(
    await agent.success('race-history', '--file', 'races.json'),
  );
  const draft = {
    summary: 'Check pacing on the final climb',
    contextDigest: history.rows.find((r) => r.id === ids[1])!.result!.contextDigest,
    idempotencyKey: randomUUID(),
    comparisonEvidence: { ...current.evidence, targetRaceId: ids[1] },
    commands: [
      {
        action: 'raceResult.patch',
        source: 'owner',
        raceId: ids[1],
        values: {},
        suggestedLessons: [{ kind: 'change', text: 'Keep the opening climb controlled.' }],
      },
    ],
  };
  await writeFile(join(agent.home, 'lesson.json'), JSON.stringify(draft));
  await agent.success('propose', '--check', '--file', 'lesson.json');
  const { id } = JSON.parse(await agent.success('propose', '--file', 'lesson.json'));
  await page.goto('/agent?proposal=' + id);
  const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
  await expect(dialog.getByRole('link', { name: 'Inspect current comparison' })).toHaveAttribute(
    'href',
    view.ownerPath,
  );
  await expect(dialog.getByRole('button', { name: 'Apply lesson', exact: true })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /I reviewed the comparison/ }).check();
  await expect(dialog.getByRole('button', { name: 'Apply lesson', exact: true })).toBeEnabled();
}

test('standalone comparison uses the owner calculation with approved races and no sensor access', async ({
  page,
  baseURL,
}) => {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  } finally {
    await sql.end();
  }
  const ids = [randomUUID(), randomUUID()],
    title = 'Falls ' + randomUUID().slice(-6);
  await signIn(page, 'light');
  await editions(page, baseURL!, title, ids, true);
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Compare performances');
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]!);
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    const history = page.getByRole('group', { name: 'Race history', exact: true });
    await history.getByRole('checkbox', { name: 'Read race history' }).check();
    await history.getByLabel('First race date').fill('2025-06-14');
    await history.getByLabel('Last race date').fill('2026-06-13');
    await history.getByRole('checkbox', { name: /All races in these dates/ }).uncheck();
    for (const race of await history.getByRole('checkbox', { name: new RegExp(title) }).all())
      await race.check();
    for (const name of [
      /Read recording coverage/,
      /Read recorded splits/,
      /Read result metrics/,
      /Share official results/,
      /Allow result proposals/,
      /Allow suggested lessons/,
    ])
      await history.getByRole('checkbox', { name }).check();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(title);
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(
      'Compare selected races using only shared fields',
    );
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    await expect(page.locator('.permission-receipt')).toContainText(
      'Split sensor averages excluded',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'Compare selected races using only shared fields',
    );
    await page.getByRole('button', { name: 'View connected agents' }).click();
    const connection = page
      .locator('.agent-connection-row')
      .filter({ hasText: 'Compare performances' })
      .first();
    await connection.getByRole('button', { name: 'Access details' }).click();
    await expect(connection).toContainText('Compare selected races using only shared fields');
    await expect(connection).toContainText('Expires');
    const { view, query } = await assessPacing(agent, ids);
    const owner = await page.request.post('/api/plugins/race-analysis/race-comparison', {
      headers: { Origin: baseURL! },
      data: query,
    });
    const actual: RaceComparison = await owner.json();
    expect(view.result.pairs[0]?.rows.slice(0, 3)).toMatchObject([
      { metric: 'official', delta: -150 },
      { metric: 'watch', delta: -155 },
      { metric: 'owner', baseline: 3060, value: 2880, delta: -180 },
    ]);
    const options = await page.request.post('/api/plugins/race-analysis/race-comparison-options', {
      headers: { Origin: baseURL! },
      data: { raceId: ids[0], search: title },
    });
    const choices = await options.json();
    for (const row of [choices.selected, choices.options[0], ...view.races])
      expect(row.available).toEqual(
        expect.arrayContaining(['Official time', 'Owner time', 'Watch summary']),
      );
    expect(view.result).toEqual(actual.result);
    expect(view.races).toEqual(actual.races);
    await page.goto(view.ownerPath);
    await expect(page.getByRole('table', { name: 'Time sources' })).toContainText('−2:30 faster');
    await expect(page.getByRole('row').filter({ hasText: 'Owner time' })).toContainText(
      '51:0048:00−3:00',
    );
    await expect(page.locator('.rc .trace-instrument')).toHaveCount(0);
    await requestLesson(agent, page, ids, view);
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});
