import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import postgres from 'postgres';
import { recordedRuns } from '../fixtures/recorded-sport';
import { signIn } from '../support/browser-login';
import { isolatedDatabaseUrl } from '../support/test-database';

async function connect(page: Page, request: APIRequestContext) {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Recorded sport review' },
  });
  await expect(started).toBeOK();
  const pending = await started.json();
  await page.goto('/agent?connect=' + pending.id);
  const check = page.getByLabel('Propose sport corrections for recorded workouts');
  const summary = page.getByRole('region', { name: 'Access summary' });
  await expect(check).toBeChecked();
  await page.getByText('Customize permissions', { exact: true }).click();
  await page.getByText('Training and workout permissions', { exact: true }).click();
  await check.uncheck();
  await expect(summary).not.toContainText('Includes proposed sport corrections');
  await page.getByRole('button', { name: 'Reset to recommended permissions' }).click();
  await expect(check).toBeChecked();
  await page.getByRole('radio', { name: /^Plan\b/ }).check();
  await expect(check).not.toBeChecked();
  await page.getByRole('radio', { name: /^Full coaching/ }).check();
  await expect(check).toBeChecked();
  await expect(summary).toContainText('Includes proposed sport corrections');
  await page.getByText('Private notes', { exact: true }).click();
  await page.getByLabel('Include private notes in planning').uncheck();
  await page.getByLabel('Include private notes in history').uncheck();
  await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
  const approval = page.waitForResponse((r) =>
    r.url().endsWith('/agent-bridge/approve-connection'),
  );
  await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
  expect((await approval).ok()).toBe(true);
  await page.getByText('Shared data details', { exact: true }).click();
  await expect(
    page.getByText(/Propose sport and subgroup corrections for completed and partial workouts/),
  ).toBeVisible();
  return pending.token as string;
}
for (const theme of ['light', 'dark']) {
  test(
    'review two recorded sport corrections without sharing private text in ' + theme,
    async ({ page, request, baseURL }, info) => {
      await signIn(page, theme);
      const runs = recordedRuns(() => randomUUID());
      const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
      try {
        await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
        const a = runs.activity;
        await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},1,${sql.json(a)})`;
      } finally {
        await sql.end();
      }
      const created = await page.request.post('/api/plugins/training/mutate', {
        headers: { Origin: baseURL! },
        data: { idempotencyKey: randomUUID(), commands: [...runs.commands, runs.link] },
      });
      await expect(created).toBeOK();
      const token = await connect(page, request);
      const headers = { Authorization: 'Bearer ' + token };
      const read = await request.get('/api/agent/context?from=2026-10-05&to=2026-10-18', {
        headers,
      });
      await expect(read).toBeOK();
      const { contextDigest } = await read.json();
      const review = page.getByRole('dialog', { name: 'Review proposed changes' });
      const apply = review.getByRole('button', { name: 'Apply all 2 changes' });
      const open = async () => {
        const proposal = await request.post('/api/agent/propose', {
          headers,
          data: {
            idempotencyKey: randomUUID(),
            contextDigest,
            title: 'Correct two recorded runs',
            summary: 'Both runs were on flat paths. Keep the second run partial.',
            commands: [runs.completedCorrection, runs.partialCorrection],
          },
        });
        await expect(proposal).toBeOK();
        const { ownerPath } = await proposal.json();
        await page.goto(ownerPath);
        await expect(apply).toBeEnabled();
        await expect(review.getByRole('checkbox')).toHaveCount(0);
        await expect(review.locator('.proposal-correction')).toHaveCount(2);
        await expect(review).not.toContainText(runs.reason);
      };
      await open();
      await review.getByRole('button', { name: 'Reject proposal' }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Confirm rejection' })
        .click();
      await expect(review).toHaveCount(0);
      await open();
      const linked = review
        .locator('.proposal-correction')
        .filter({ hasText: 'Canal path intervals' });
      await expect(linked).toContainText('Private, unchanged');
      await expect(linked).toContainText('Garmin linked');
      await expect(linked).toContainText('42m');
      await linked.locator('summary').first().press('Enter');
      await expect(linked).toContainText('Repeat 4 times');
      await expect(review.locator('.correction-totals')).toContainText('1h 27m');
      await expect(review.locator('.correction-totals')).toContainText('42m');
      await linked.scrollIntoViewIfNeeded();
      await expect(apply).toBeInViewport({ ratio: 1 });
      expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath('sport-correction.png') });
      await review.getByRole('button', { name: 'Find changes' }).click();
      await review.getByLabel('Search changes').fill('Canal path');
      await expect(review.locator('.proposal-filter-scope')).toContainText(
        'Apply includes all 2 changes',
      );
      await apply.click();
      const receipt = page.getByRole('region', { name: 'Proposal result' });
      await expect(receipt).toContainText('Saved 2 changes');
      await receipt.getByRole('button', { name: 'Undo proposal' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
      await expect(receipt).toContainText('Proposal undone');
      await page.goto('/calendar?date=2026-10-08&workout=' + runs.partial);
      const inspector = page.locator('.inspector');
      for (const text of ['Trail running', 'Garmin linked', runs.reason, '42m', 'Partial'])
        await expect(inspector).toContainText(text);
    },
  );
}
