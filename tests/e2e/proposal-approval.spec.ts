import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/browser-login';
import { recoveryWeek } from '../support/ordinary-proposal';

async function checkFooter(page: Page, device: string) {
  const review = page.getByRole('dialog', { name: 'Review proposed changes' });
  const apply = review.getByRole('button', { name: 'Apply all 3 changes' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
      document.documentElement.classList.toggle('dark', value === 'dark');
    }, theme);
    await review.locator('.proposal-diff').scrollIntoViewIfNeeded();
    await expect(apply).toBeInViewport({ ratio: 1 });
    if (device === 'mobile') expect((await apply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(review.locator('.proposal-filter-scope')).toBeInViewport({ ratio: 1 });
    expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
}

test('one owner decision covers three reviewed edits even when two are hidden', async ({
  page,
}, info) => {
  await signIn(page, 'light');
  const week = await recoveryWeek(page);
  const review = page.getByRole('dialog', { name: 'Review proposed changes' });
  const apply = review.getByRole('button', { name: 'Apply all 3 changes' });
  const row = review.locator('.proposal-diff');
  const assertTimes = async (side: 'before' | 'after') => {
    const saved = await week.current();
    expect(saved.map((workout) => workout.durationSeconds)).toEqual(
      week.workouts.map((workout) => workout[side] * 60),
    );
  };
  const filter = async () => {
    await review.getByRole('button', { name: 'Find changes' }).click();
    await review.getByLabel('Search changes').fill('Recovery run');
    await expect(row).toHaveCount(1);
    await expect(review.locator('.proposal-filter-scope')).toContainText(
      '2 hidden by filters. Apply includes all 3 changes.',
    );
  };
  const requests: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/agent-bridge/apply')) requests.push(request.postDataJSON());
  });
  try {
    const first = await week.propose();
    await page.goto('/agent?proposal=' + first.id);
    await expect(apply).toBeEnabled();
    await filter();
    await review.getByRole('button', { name: 'Reject proposal' }).click();
    const rejection = page.getByRole('alertdialog');
    await expect(rejection).toContainText('3 changes');
    await rejection.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(review).toHaveCount(0);
    await assertTimes('before');

    const second = await week.propose();
    await page.goto('/agent');
    await page.locator('[data-review="' + second.id + '"]').click();
    await expect(apply).toBeEnabled();
    await expect(review.getByRole('checkbox')).toHaveCount(0);
    await expect(row).toHaveCount(3);
    await expect(review.locator('.proposal-meta')).toContainText('Recovery week');
    await expect(review.locator('.proposal-edits-heading')).toContainText('3 changes');
    const expand = review.getByRole('button', { name: 'Expand all' });
    await expand.press('Enter');
    await expect(review.locator('details.proposal-diff[open]')).toHaveCount(3);
    await expect(apply).toBeInViewport({ ratio: 1 });
    await review.getByRole('button', { name: 'Collapse all' }).click();
    await expect(review.locator('details.proposal-diff[open]')).toHaveCount(0);
    const chart = review.getByRole('figure', { name: 'Planned minutes by day' });
    const toggle = review.getByRole('button', { name: 'Daily chart' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(chart).toBeHidden();
    if (info.project.name === 'mobile') await toggle.tap();
    else await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(chart).toBeVisible();
    await expect(chart.getByRole('button')).toHaveCount(7);
    const tuesday = chart.getByRole('button', {
      name: /Tue 14 Oct .*Current 45 → Proposed 30 min/,
    });
    if (info.project.name === 'mobile') await tuesday.tap();
    else await tuesday.press('Enter');
    await expect(chart.locator('figcaption')).toContainText('Current 45 → Proposed 30 min');
    await toggle.click();
    await expect(chart).toBeHidden();
    for (const [title, before, after] of [
      ['Recovery run', '45 min', '30 min'],
      ['Steady run', '50 min', '40 min'],
      ['Long run', '1 h 30 min', '1 h 15 min'],
    ] as const) {
      const field = row.filter({ hasText: title }).locator('.proposal-field-preview');
      await expect(field).toContainText('Duration');
      await expect(field).toContainText('Before ' + before);
      await expect(field).toContainText('After ' + after);
    }
    await filter();
    await expect(toggle).toBeVisible();
    await expect(review.locator('.proposal-week-load')).toContainText(/3h 5m →\s+to 2h 25m/);
    await review.getByRole('button', { name: 'Show all', exact: true }).click();
    await expect(row).toHaveCount(3);
    await review.getByLabel('Search changes').fill('Steady run');
    await expect(row).toHaveCount(1);
    await row.locator('summary').first().click();
    if (info.project.name === 'mobile') {
      await expect(row.locator('.review-mobile-label:visible')).toHaveText(['Before:', 'After:']);
    } else await expect(row.getByRole('columnheader')).toHaveText(['Field', 'Before', 'After']);
    await expect(row.getByRole('cell')).toHaveText([/50 min$/, /40 min$/]);
    await assertTimes('before');
    expect(requests).toHaveLength(0);
    await checkFooter(page, info.project.name);
    // Activate twice in the same event turn, before a second paint can disable Apply.
    const response = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await apply.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    const saved = await response;
    expect(saved.ok(), await saved.text()).toBe(true);
    expect((await saved.json()).changes).toHaveLength(3);
    expect(requests).toEqual([
      {
        id: second.id,
        digest: second.digest,
        idempotencyKey: expect.any(String),
        reviewedContextDigest: expect.any(String),
      },
    ]);
    const receipt = page.getByRole('region', { name: 'Proposal result' });
    await expect(receipt).toContainText('Saved 3 changes: 3 workouts.');
    await assertTimes('after');
    await receipt.getByRole('button', { name: 'View changes' }).click();
    await expect(row).toHaveCount(3);
    await expect(apply).toHaveCount(0);
    await review.getByRole('button', { name: 'Close', exact: true }).click();
    await receipt.getByRole('button', { name: 'Undo proposal' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(receipt).toContainText('Proposal undone');
    await expect(receipt.getByRole('button', { name: 'Undo proposal' })).toHaveCount(0);
    await assertTimes('before');
    expect(requests).toHaveLength(1);
  } finally {
    await week.dispose();
  }
});

test('a concurrent edit to a hidden workout blocks the whole proposal', async ({ page }) => {
  await signIn(page, 'light');
  const week = await recoveryWeek(page);
  try {
    const proposal = await week.propose();
    await page.goto('/agent?proposal=' + proposal.id);
    const review = page.getByRole('dialog', { name: 'Review proposed changes' });
    const apply = review.getByRole('button', { name: 'Apply all 3 changes' });
    await expect(apply).toBeEnabled();
    await review.getByRole('button', { name: 'Find changes' }).click();
    await review.getByLabel('Search changes').fill('Recovery run');
    await expect(review.locator('.proposal-diff')).toHaveCount(1);

    const longRun = (await week.current())[2];
    await week.mutate([
      {
        action: 'workout.update',
        id: longRun.id,
        expectedRevision: longRun.revision,
        values: { durationSeconds: 80 * 60 },
      },
    ]);
    const before = await week.current();
    const conflict = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    const refreshed = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/review'));
    await apply.click();
    expect((await conflict).status()).toBe(409);
    expect(await (await refreshed).json()).toMatchObject({
      id: proposal.id,
      applicability: 'conflict',
    });
    await expect(review.locator('.proposal-review-state')).toContainText(
      'Request a replacement proposal.',
    );
    await expect(apply).toBeDisabled();
    await expect(page.getByRole('region', { name: 'Proposal result' })).toHaveCount(0);
    expect(await week.current()).toEqual(before);
    await review.getByRole('button', { name: 'Reject proposal' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(review).toHaveCount(0);
  } finally {
    await week.dispose();
  }
});
