import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { RaceIntervalsResult } from '@athlete-panel/contracts';
import postgres from 'postgres';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { addDays } from '../../plugins/training/dates';
import { comparisonFit } from '../fixtures/race-recording';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import { ownerCommand, signIn } from './race-helpers';

type Agent = Awaited<ReturnType<typeof standaloneAgent>>;
const date = '2024-07-14';
const lesson = 'Allow time for a stop and check my pace again at 12 km.';
const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.beforeEach(async () => {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
});
test.afterAll(() => sql.end());

async function upload(page: Page, id: string, withStop: boolean) {
  await page.goto('/races?race=' + id);
  await page.getByRole('button', { name: 'Find matching activities' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Find recordings' }).click();
  await dialog.getByRole('radio', { name: 'GPX or FIT without a watch activity' }).check();
  await dialog.getByLabel('Recorded GPX or FIT file').setInputFiles({
    name: 'private-watch.fit',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(comparisonFit(date, withStop)),
  });
  await dialog.getByRole('button', { name: 'Review changes (1)' }).click();
  await dialog.getByRole('button', { name: 'Confirm changes' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.match-summary')).toContainText('heart rate, cadence');
}

async function checkAccess(view: Locator, title: string) {
  await expect(view).toContainText(title);
  await expect(view).toContainText('Read bounded intervals');
  await expect(view).toContainText('Read recorded splits');
  await expect(view).toContainText('Split sensor averages excluded');
  await expect(view).toContainText('Interval sensor averages excluded');
  await expect(view).toContainText('Lesson suggestions allowed');
}

async function approve(page: Page, title: string) {
  await page.getByRole('radio', { name: /^Analyse/ }).check();
  await page.getByText('Customize permissions', { exact: true }).click();
  await page.getByText('Shared data', { exact: true }).click();
  for (const name of [
    'Health measurements',
    'Plans, workouts and completion',
    'Current profile, goals, events and injuries',
  ])
    await page.getByRole('checkbox', { name, exact: true }).uncheck();
  const history = page.getByRole('group', { name: 'Race history', exact: true });
  await history.getByRole('checkbox', { name: 'Read race history' }).check();
  await history.getByLabel('First race date').fill(date);
  await history.getByLabel('Last race date').fill(date);
  await history.getByRole('checkbox', { name: /All races in these dates/ }).uncheck();
  await history.getByRole('checkbox', { name: title }).check();
  for (const name of [
    /Read recording coverage/,
    /Compare recording intervals/,
    /Read recorded splits/,
    /Read result metrics/,
    /Share official results/,
    /Allow result proposals/,
    /Allow suggested lessons/,
  ])
    await history.getByRole('checkbox', { name }).check();
  const summary = page.getByRole('region', { name: 'Access summary' });
  await checkAccess(summary, title);
  await expect(summary.locator('time')).toHaveAttribute('datetime', /Z$/);
  await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
}

async function checkConnection(page: Page, title: string) {
  const receipt = page.locator('.permission-receipt');
  await checkAccess(receipt, title);
  await expect(receipt).toContainText('Access expires');
  await receipt.getByRole('button', { name: 'View connected agents' }).click();
  const row = page.locator('.agent-connection-row').filter({ hasText: 'Coach for ' + title });
  await row.getByRole('button', { name: 'Access details' }).click();
  await checkAccess(row.locator('.agent-access-details'), title);
  await expect(row).toContainText('Expires');
}

async function compare(agent: Agent, raceId: string) {
  const recording = JSON.parse(await agent.success('race-recording', raceId));
  expect(recording.intervalAccess.sensors).toBe(false);
  expect(recording.coverage.series).not.toHaveProperty('heartRate');
  const intervals = [
    { axis: 'meters', from: 2000, to: 5000 },
    { axis: 'meters', from: 12000, to: 15000 },
    { axis: 'meters', from: 7000, to: 10000 },
  ];
  const stamp = recording.intervalAccess.stamp;
  expect(recording.splitAccess).toEqual({ stamp, sensors: false });
  await writeFile(
    join(agent.home, 'splits.json'),
    JSON.stringify({ raceId, stamp, preset: '5km' }),
  );
  const splitOutput = await agent.success('race-splits', '--file', 'splits.json');
  expect(splitOutput).not.toMatch(
    /sensors|heartRate|cadence|latitude|longitude|sample|private-watch/i,
  );
  const splits = JSON.parse(splitOutput);
  expect(splits.totalRows).toBe(3);
  expect(splits.rows[0]).toMatchObject({
    id: '5km-1',
    stats: { elapsedSeconds: 1500, distanceMeters: 5000 },
  });
  expect(splits.rows[1].stats.gaps).toBe(1);
  expect(splits.halves).toBeNull();
  await writeFile(join(agent.home, 'sections.json'), JSON.stringify({ raceId, stamp, intervals }));
  const output = await agent.success('race-intervals', '--file', 'sections.json');
  expect(output).not.toMatch(/sensors|heartRate|cadence|latitude|longitude|sample|private-watch/i);
  const result: RaceIntervalsResult = JSON.parse(output);
  expect(result.stamp).toEqual(stamp);
  expect(result.sections.map((s) => s.interval)).toEqual(intervals);
  expect(result.sections.map((s) => s.stats)).toMatchObject([
    {
      distanceMeters: 3000,
      elapsedSeconds: 900,
      movingSeconds: 900,
      recordedPauseSeconds: 0,
      paceSecondsPerKm: 300,
    },
    {
      distanceMeters: 3000,
      elapsedSeconds: 1050,
      movingSeconds: 960,
      recordedPauseSeconds: 90,
      paceSecondsPerKm: 320,
    },
    {
      elapsedSeconds: 990,
      movingSeconds: null,
      stoppedSeconds: null,
      recordedPauseSeconds: 0,
      gaps: 1,
      excludedSeconds: 90,
    },
  ]);
  return result;
}

async function propose(
  page: Page,
  agent: Agent,
  result: RaceIntervalsResult,
  summary: string,
  text: string,
) {
  const history = JSON.parse(await agent.success('race-history'));
  expect(history.rows.map((r: { id: string }) => r.id)).toEqual([result.raceId]);
  expect(history.proposals).toMatchObject({ results: true, lessons: true });
  const evidence = { stamp: result.stamp, interval: result.sections[1]!.interval };
  const draft = {
    summary,
    contextDigest: history.rows[0].result.contextDigest,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'raceResult.patch',
        source: 'owner',
        raceId: result.raceId,
        values: {},
        suggestedLessons: [{ kind: 'change', text, evidence }],
      },
    ],
  };
  await writeFile(join(agent.home, 'lesson.json'), JSON.stringify(draft));
  await agent.success('propose', '--check', '--file', 'lesson.json');
  const { id } = JSON.parse(await agent.success('propose', '--file', 'lesson.json'));
  await page.goto('/agent');
  await page
    .locator('[data-proposal="' + id + '"]')
    .getByRole('button', { name: /^Review / })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
  await expect(dialog).toContainText(text);
  await expect(dialog).toContainText('1 race review');
  await expect(dialog).toContainText('The official result stays unchanged.');
  await expect(
    dialog.getByRole('checkbox', { name: /I approve adding the suggested lesson/ }),
  ).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Apply lesson', exact: true })).toBeDisabled();
  return dialog;
}

async function rejectStaleLesson(
  page: Page,
  owner: Page,
  agent: Agent,
  result: RaceIntervalsResult,
) {
  const dialog = await propose(
    page,
    agent,
    result,
    'Review a second lesson',
    'Recheck the timer after the stop.',
  );
  await expect(dialog).not.toContainText(lesson);
  await dialog.getByRole('checkbox').check();
  const apply = dialog.getByRole('button', { name: 'Apply lesson', exact: true });
  await expect(apply).toBeEnabled();

  // Change the underlying recording in the other tab after acknowledgement.
  await upload(owner, result.raceId, false);
  await apply.click();
  await expect(dialog).toContainText('Blocked');
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Reject proposal', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(dialog).toHaveCount(0);
  const stale = agent.invoke('race-intervals', '--file', 'sections.json');
  expect(await stale.done).not.toBe(0);
  expect(stale.output()).toContain('Refresh race-recording');
}

async function undoLesson(page: Page, summary: string) {
  await page.goto('/agent');
  await page.getByRole('button', { name: 'Change history', exact: true }).click();
  const row = page.locator('.agent-history-row').filter({ hasText: summary });
  await row.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
  await expect(row).toContainText('Undone');
}

async function checkSection(page: Page, path: string) {
  await expect(page.getByRole('link', { name: 'Interval link' })).toHaveAttribute('href', path);
  const row = page.locator('.interval-row');
  for (const value of [
    '12.00 km – 15.00 km',
    'Elapsed17:30',
    'Moving16:00',
    'Recorded stop1:30',
    'Pace5:20/km',
    'Mean HR140 bpm',
  ])
    await expect(row).toContainText(value);
}

for (const theme of ['light', 'dark']) {
  test(
    'compare intervals and review a standalone agent lesson in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID();
      const title = 'River Run ' + id.slice(0, 8);
      const raceType = theme === 'light' ? 'road' : 'trail';
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, title, date, kind: 'race', raceType },
      });
      await upload(page, id, true);
      const agent = await standaloneAgent(baseURL!);
      const pairing = agent.invoke('connect', '--no-open', '--label', 'Coach for ' + title);
      let connected = false;
      try {
        await expect.poll(pairing.output).toContain('Approval code:');
        await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
        await approve(page, title);
        expect(await pairing.done).toBe(0);
        connected = true;
        await checkConnection(page, title);
        const result = await compare(agent, id);
        const path = result.sections[1]!.ownerPath;
        const label = '12000–15000 m · recording revision ' + result.stamp.recordingRevision;
        const summary =
          'Km 12–15 took 2:30 longer than km 2–5 for ' +
          title +
          '. Moving time increased by 1:00 and the timer stopped for 1:30.';
        const dialog = await propose(page, agent, result, summary, lesson);
        const inspect = dialog.getByRole('link', { name: 'Inspect ' + label });
        await expect(inspect).toHaveAttribute('href', path);
        await expect
          .poll(() => dialog.evaluate((e) => e.scrollWidth - e.clientWidth))
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: '.runtime/browser/interval-lesson-' + info.project.name + '-' + theme + '.png',
        });
        const [owner] = await Promise.all([page.context().waitForEvent('page'), inspect.click()]);
        await checkSection(owner, path);
        const panel = owner.getByRole('region', { name: 'Recorded splits' });
        await panel.getByRole('button', { name: '5 km', exact: true }).click();
        const split = panel.getByRole('button', { name: /Split 1/ }).first();
        await expect(split).toContainText('25:00');
        await split.focus();
        await split.press('Enter');
        await expect(split).toHaveAttribute('aria-pressed', 'true');
        await expect(owner.locator('.interval-row')).toContainText('0.00 km – 5.00 km');
        await expect(owner.locator('.trace-highlight').first()).toBeVisible();
        await panel.getByText('Gradient breakdown').click();
        await expect(panel).toContainText('Unavailable');
        await expect
          .poll(() => panel.evaluate((e) => e.scrollWidth - e.clientWidth))
          .toBeLessThanOrEqual(1);
        await panel.evaluate((e) => e.scrollIntoView({ block: 'start' }));
        await owner.evaluate(() => window.scrollBy(0, -70));
        await (info.project.name === 'mobile' ? owner : panel).screenshot({
          path: '.runtime/browser/splits-' + info.project.name + '-' + theme + '.png',
          scale: 'css',
        });
        await panel.getByRole('button', { name: 'Terrain', exact: true }).click();
        await expect(panel).toContainText('No grade');
        await owner.goto(result.sections[2]!.ownerPath);
        await expect(owner.locator('.interval-row')).toContainText('1 gap · 1:30 excluded');
        await expect(owner.locator('.interval-row')).toContainText('Moving—');
        const review = '/races?race=' + id + '&tab=review';
        await owner.goto(review);
        await expect(owner.getByRole('button', { name: 'Start the review' })).toBeVisible();

        const apply = dialog.getByRole('button', { name: 'Apply lesson', exact: true });
        await dialog.getByRole('checkbox').check();
        await apply.click();
        await expect(dialog).toHaveCount(0);
        await owner.reload();
        const lessons = owner.getByRole('region', { name: 'Lessons for the next race' });
        await expect(lessons).toContainText(lesson);
        const saved = lessons.getByRole('link', { name: label });
        await expect(saved).toHaveAttribute('href', path);
        await lessons.screenshot({
          path: '.runtime/browser/interval-saved-' + info.project.name + '-' + theme + '.png',
        });
        await saved.click();
        await checkSection(owner, path);
        await expect
          .poll(() => owner.evaluate(() => document.body.scrollWidth - innerWidth))
          .toBeLessThanOrEqual(1);
        const after = JSON.parse(await agent.success('race-history'));
        expect(after.rows[0].result).toMatchObject({ outcome: null, officialSeconds: null });
        expect(JSON.stringify(after)).not.toContain(result.stamp.key);
        await rejectStaleLesson(page, owner, agent, result);
        await owner.goto(review);
        await expect(lessons.getByRole('listitem')).toHaveCount(1);
        await expect(saved).toHaveAttribute('href', path);
        await saved.click();
        await expect(owner.getByText(/This recording changed/)).toBeVisible();
        await expect(owner.locator('.interval-row')).toHaveCount(0);

        await undoLesson(page, summary);
        await owner.goto(review);
        await expect(owner.getByRole('button', { name: 'Start the review' })).toBeVisible();
        const current = JSON.parse(await agent.success('race-recording', id));
        expect(current.recordingRevision).toBeGreaterThan(result.stamp.recordingRevision);
        expect(current.coverage.recordedPauses.seconds).toBe(0);
      } finally {
        if (connected) await agent.success('disconnect');
        else pairing.child.kill();
        await agent.dispose();
      }
    },
  );
}

test('confirm a standalone split-based pacing proposal for a named future race', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, info.project.name === 'mobile' ? 'dark' : 'light');
  const sourceRaceId = randomUUID(),
    targetRaceId = randomUUID();
  const source = 'Past river ' + sourceRaceId.slice(0, 6),
    target = 'Upcoming river ' + targetRaceId.slice(0, 6);
  for (const values of [
    { id: sourceRaceId, title: source, date },
    { id: targetRaceId, title: target, date: addDays(demoProfileDate(), 3) },
  ])
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { ...values, kind: 'race', raceType: 'road' },
    });
  await upload(page, sourceRaceId, true);
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke('connect', '--no-open', '--label', 'Pacing for ' + target);
  let connected = false;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Shared data', { exact: true }).click();
    const history = page.getByRole('group', { name: 'Race history', exact: true });
    await history.getByLabel('First race date').fill(date);
    await expect(history.getByRole('checkbox', { name: /Read recorded splits/ })).toBeChecked();
    await expect(page.getByRole('region', { name: 'Access summary' })).toContainText(target);
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    connected = true;
    const {
      splitAccess: { stamp },
    } = JSON.parse(await agent.success('race-recording', sourceRaceId));
    await writeFile(
      join(agent.home, 'splits.json'),
      JSON.stringify({ raceId: sourceRaceId, stamp, preset: '5km' }),
    );
    const result = JSON.parse(await agent.success('race-splits', '--file', 'splits.json'));
    const { id: splitId, interval, ownerPath } = result.rows[0];
    const { contextDigest } = JSON.parse(await agent.success('context'));
    const draft = {
      summary: 'Hold the opening pace for ' + target,
      contextDigest,
      idempotencyKey: randomUUID(),
      splitEvidence: {
        stamp,
        sourceRaceId,
        targetRaceId,
        sections: [
          { interval, split: { id: splitId, version: result.version, preset: result.preset } },
        ],
      },
      commands: [
        {
          action: 'racePlan.create',
          values: {
            eventId: targetRaceId,
            courseId: null,
            briefing: 'Stay controlled for the first 5 km.',
            pacing: [{ fromMeters: 0, toMeters: 5000, effort: 'Steady at the start' }],
          },
        },
      ],
    };
    await writeFile(join(agent.home, 'pacing.json'), JSON.stringify(draft));
    await agent.success('propose', '--check', '--file', 'pacing.json');
    const { id } = JSON.parse(await agent.success('propose', '--file', 'pacing.json'));
    await page.goto('/agent');
    await page
      .locator('[data-proposal="' + id + '"]')
      .getByRole('button', { name: /^Review / })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
    const evidence = dialog.getByRole('region', { name: 'Pacing evidence' });
    await expect(evidence).toContainText(source);
    await expect(evidence).toContainText(target);
    await expect(evidence.getByRole('link', { name: /5km-1/ })).toHaveAttribute('href', ownerPath);
    await expect(evidence).toContainText('No pacing instructions');
    await expect(evidence).toContainText('Steady at the start');
    await expect(evidence).toContainText('Stay controlled for the first 5 km.');
    await expect
      .poll(() => dialog.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await evidence.screenshot({
      path: '.runtime/browser/split-proposal-' + info.project.name + '.png',
      scale: 'css',
    });
    const apply = dialog.getByRole('button', { name: /^Apply / });
    await expect(apply).toBeDisabled();
    await dialog
      .getByRole('checkbox', {
        name: /reviewed the recorded splits and approve the pacing and new briefing/,
      })
      .check();
    await apply.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    if (connected) await agent.success('disconnect');
    else pairing.child.kill();
    await agent.dispose();
  }
});
