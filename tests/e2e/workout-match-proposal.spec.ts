import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { standaloneAgent } from '../support/agent-cli';
import { signIn } from '../support/browser-login';
import { garminMatchFixture } from '../fixtures/garmin-matches';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import {
  captureRoot,
  screenshot,
  viewports,
  themes,
  type Device,
} from '../../scripts/lib/ui-review';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

// Move the synthetic example to another Monday outside the seeded training calendar.
async function setupMatches(page: Page) {
  const origin = new URL(page.url()).origin;
  const { state, linked } = garminMatchFixture();
  const ids = new Map([...state.workouts, ...state.activities].map((r) => [r.id, randomUUID()]));
  const copy = <T>(row: T): T =>
    JSON.parse(JSON.stringify(row).replaceAll('2026-10-', '2020-10-'), (_, v) => ids.get(v) ?? v);
  const sessions = state.workouts.map((w) => copy({ ...w, sportSubgroup: null }));
  const workoutIds = sessions.map((w) => w.id);
  const recordings = state.activities.map((a) => copy({ ...a, externalId: randomUUID() }));
  const owner = async (operation: string, data: unknown) => {
    const response = await page.request.post('/api/plugins/agent-bridge/' + operation, {
      headers: { Origin: origin },
      data,
    });
    await expect(response).toBeOK();
    return response.json();
  };
  const day = demoProfileDate();
  const { grant, token } = await owner('grant', {
    label: 'Run matching',
    version: 2,
    planning: {
      from: day,
      to: null,
      workoutDates: { from: null, to: null },
      allowWorkoutActivityLinks: true,
      includeNotes: true,
    },
    history: {
      from: null,
      to: day,
      weekStartsOn: 1,
      includeNotes: true,
      categories: ['training', 'activities'],
    },
  });
  for (const a of recordings)
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},${a.revision},${sql.json(a)})`;
  for (const w of sessions)
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},${w.revision},${sql.json(w)})`;
  const headers = { Authorization: 'Bearer ' + token };
  const propose = async () => {
    const read = await page.request.get('/api/agent/context?from=2020-10-05&to=2020-10-11', {
      headers,
    });
    await expect(read).toBeOK();
    const { contextDigest } = await read.json();
    const data = {
      contextDigest,
      idempotencyKey: randomUUID(),
      title: 'Match my runs',
      summary: 'Check the recordings against the runs I logged this week.',
      commands: [],
      workoutMatches: sessions
        .filter((w) => w.id !== ids.get(linked.id))
        .map((w) => ({
          workoutId: w.id,
          expectedRevision: w.revision,
          expectedActivityRevision: null,
        })),
    };
    const check = await page.request.post('/api/agent/propose-check', { headers, data });
    await expect(check).toBeOK();
    const response = await page.request.post('/api/agent/propose', { headers, data });
    await expect(response).toBeOK();
    const { ownerPath } = await response.json();
    await page.goto(ownerPath);
  };
  return {
    propose,
    async current() {
      return (
        await sql`select data->'completion' as result from training.records where id=any(${workoutIds}::text[]) order by id`
      ).map((r) => r.result);
    },
    async dispose() {
      await owner('revoke', { id: grant.id });
      await sql`delete from training.records where id=any(${workoutIds}::text[])`;
      await sql`delete from activity_records.records where id=any(${recordings.map((r) => r.id)}::text[])`;
    },
  };
}

for (const theme of themes) {
  test(
    'review server-validated Garmin choices and undo the approved set in ' + theme,
    async ({ page }, info) => {
      const device = info.project.name as Device;
      await page.setViewportSize(viewports[device]);
      await signIn(page, theme);
      const matches = await setupMatches(page);
      const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
      const river = dialog.getByRole('radio', { name: /River path/ });
      const monday = dialog.getByRole('radio', { name: /Canal path/ });
      const submit = dialog.locator('.proposal-review-footer .primary');
      const capture = async (state: 'after' | 'interaction' | 'empty') => {
        const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        await page.screenshot({
          path: `${captureRoot(head)}/docs/images/559-agent-matches/${screenshot(state, device, theme)}`,
          animations: 'disabled',
          scale: 'css',
          caret: 'hide',
        });
      };
      try {
        const before = await matches.current();
        await matches.propose();
        await expect(river).not.toBeChecked();
        await expect(submit).toBeDisabled();
        await expect(dialog.getByRole('radio', { name: /Park loop/ })).toBeDisabled();
        await monday.focus();
        await monday.press('Space');
        await expect(monday).toBeChecked();
        await expect(monday).toBeFocused();
        await expect(submit).toBeDisabled();
        await dialog.getByRole('button', { name: 'Compare' }).nth(1).click();
        const compare = page.getByRole('dialog', { name: 'Compare Garmin activities' });
        await expect(compare.getByRole('table')).toContainText('0 m');
        await capture('interaction');
        await compare.getByRole('button', { name: /Choose River path/ }).click();
        await expect(river).toBeChecked();
        await expect(submit).toBeEnabled();
        await expect(submit).toBeInViewport({ ratio: 1 });
        await expect(dialog).toContainText('40m → 42m');
        await expect(dialog).toContainText('Shortened for a meeting');
        await expect(dialog).toContainText('Actual 4h 4m → 2h 39m');
        await dialog
          .locator('.garmin-match')
          .nth(1)
          .evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await capture('after');
        expect(await matches.current()).toEqual(before);
        const skip = dialog.getByRole('button', { name: 'Skip match' });
        await skip.first().click();
        await expect(submit).toHaveText('Apply 1 change');
        await skip.first().click();
        await expect(dialog).toContainText('No links selected.');
        await expect(submit).toBeDisabled();
        await dialog.locator('.proposal-review-body').evaluate((node) => (node.scrollTop = 0));
        await capture('empty');
        await dialog.getByRole('button', { name: 'Reject proposal' }).click();
        await page.getByRole('button', { name: 'Confirm rejection' }).click();
        await expect(dialog).toHaveCount(0);
        expect(await matches.current()).toEqual(before);
        await matches.propose();
        await monday.click();
        await expect(monday).toBeChecked();
        await river.click();
        await expect(submit).toHaveText('Apply all 2 changes');
        await expect(submit).toBeEnabled();
        await submit.evaluate((button: HTMLButtonElement) => {
          button.click();
          button.click();
        });
        const receipt = page.getByRole('region', { name: 'Proposal result' });
        await expect(receipt).toContainText('2 Garmin activities linked');
        expect(await matches.current()).not.toEqual(before);
        await receipt.getByRole('button', { name: 'Undo proposal' }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
        await expect(receipt).toContainText('Proposal undone');
        expect(await matches.current()).toEqual(before);
      } finally {
        await matches.dispose();
      }
    },
  );
}

test('Full coaching lets the owner opt out of Garmin match proposals and restore the recommendation', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, info.project.name === 'desktop' ? 'dark' : 'light');
  const agent = await standaloneAgent(baseURL!);
  const pairing = agent.invoke(
    'connect',
    '--no-open',
    '--label',
    'Match review ' + randomUUID().slice(0, 8),
  );
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    const summary = page.getByRole('region', { name: 'Access summary' });
    const message = 'Garmin links';
    const coverage = summary.locator('.workout-coverage');
    const links = page.getByRole('checkbox', {
      name: 'Propose links to imported Garmin activities',
    });
    await expect(coverage).toContainText(message);
    await page.getByText('Customize permissions', { exact: true }).click();
    await page.getByText('Training and workout permissions', { exact: true }).click();
    await expect(links).toBeChecked();
    await links.uncheck();
    await expect(coverage).not.toContainText(message);
    await expect(summary).toContainText('Customized');
    await page.getByRole('radio', { name: /^Plan/ }).check();
    await expect(coverage).not.toContainText(message);
    await page.getByRole('radio', { name: /^Full coaching/ }).check();
    await expect(links).toBeChecked();
    await links.uncheck();
    await page.getByRole('button', { name: 'Reset to recommended permissions' }).click();
    await expect(links).toBeChecked();
    await expect(coverage).toContainText(message);
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done, pairing.output()).toBe(0);
    await expect(page.locator('.permission-receipt-scope .workout-coverage')).toContainText(
      message,
    );
    expect(JSON.parse(await agent.success('context')).scope.allowWorkoutActivityLinks).toBe(true);
  } finally {
    if (pairing.child.exitCode === null) pairing.child.kill('SIGTERM');
    if (pairing.child.exitCode === 0) await agent.success('disconnect');
    await agent.dispose();
  }
});
