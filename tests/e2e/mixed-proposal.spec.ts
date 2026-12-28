import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { type ProposalReview } from '@athlete-panel/contracts';
import { addDays } from '../../plugins/training/dates';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { mixedProposal } from '../support/mixed-proposal';
import { signIn } from '../support/browser-login';
import {
  captureRoot,
  screenshot,
  viewports,
  themes,
  type Device,
} from '../../scripts/lib/ui-review';

function controls(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const apply = dialog.locator('.proposal-review-footer .primary');
  const river = dialog.getByRole('radio', { name: /River path/ });
  const town = dialog.getByRole('radio', { name: /Town loop/ });
  const receipt = page.getByRole('region', { name: 'Proposal result' });
  const checkCount = async (count: number) => {
    await expect(apply).toHaveText('Apply all ' + count + ' changes');
    await expect(apply).toBeEnabled();
  };
  return { dialog, button, apply, river, town, receipt, checkCount };
}

const reviewPath = '**/api/plugins/agent-bridge/review';
const applyPath = '**/api/plugins/agent-bridge/apply';

async function chooseRecording(page: Page) {
  const { river, town, apply, dialog, checkCount } = controls(page);
  await town.press('Space');
  await expect(town).toBeChecked();
  await checkCount(3);
  await expect(dialog).toContainText('40m → 41m');
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Delay the real preview so the previous choices and totals cannot linger.
  await page.route(
    reviewPath,
    async (route) => {
      await wait;
      await route.continue();
    },
    { times: 1 },
  );
  const response = page.waitForResponse(reviewPath);
  try {
    await river.press('Space');
    await expect(dialog).toContainText('Checking matches');
    await expect(town).not.toBeChecked();
    await expect(dialog.locator('.garmin-replacement')).toHaveCount(0);
    await expect(dialog.locator('.workout-match-times')).toHaveCount(0);
    await expect(apply).toBeDisabled();
  } finally {
    release();
  }
  const review = (await (await response).json()) as ProposalReview;
  await checkCount(3);
  await expect(river).toBeChecked();
  await expect(river).toBeFocused();
  await expect(dialog).toContainText('40m → 42m');
  return review;
}

async function filterRecovery(page: Page) {
  const { dialog, button, apply } = controls(page);
  await button('Find changes').click();
  await dialog.getByLabel('Search changes').fill('Recovery run');
  await expect(dialog.locator('.proposal-diff')).toHaveCount(1);
  await expect(dialog.locator('.garmin-match')).toHaveCount(0);
  await expect(dialog).toContainText('Showing 1 of 3 changes.');
  await expect(dialog.locator('.proposal-filter-scope')).toContainText(
    '2 hidden by filters. Apply includes all 3 changes.',
  );
  await expect(dialog.locator('.proposal-review-footer')).toContainText('River path · 42m');
  await expect(apply).toBeInViewport({ ratio: 1 });
  await expect(apply).toBeEnabled();
}

async function undo(page: Page) {
  const { receipt } = controls(page);
  await receipt.getByRole('button', { name: 'Undo proposal' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(receipt).toContainText('Proposal undone');
}

async function rejectFirstDraft(page: Page, runs: Awaited<ReturnType<typeof mixedProposal>>) {
  const { dialog, button, apply, river, checkCount } = controls(page);
  const first = await runs.propose();
  await page.goto(first.ownerPath);
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.locator('.proposal-correction')).toContainText('Trail running');
  await expect(dialog.locator('.proposal-correction')).toContainText('After Running');
  await expect(dialog.locator('.proposal-field-preview')).toContainText('Before 45 min');
  await expect(dialog.locator('.proposal-field-preview')).toContainText('After 30 min');
  await expect(dialog).toContainText('Shortened for a meeting');
  await river.click();
  await checkCount(3);
  await button('Skip match').click();
  await checkCount(2);
  await expect(dialog).toContainText('No links selected.');
  await button('Revisit').click();
  await expect(apply).toBeDisabled();
  await expect(river).not.toBeChecked();
  await river.click();
  await checkCount(3);
  await filterRecovery(page);
  await button('Reject proposal').click();
  const reject = page.getByRole('alertdialog');
  await expect(reject).toContainText('3 changes');
  await reject.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(dialog).toHaveCount(0);
}

async function reviewReceipt(page: Page) {
  const { receipt, dialog, button, apply } = controls(page);
  await expect(receipt).toContainText('Saved 3 changes');
  await expect(receipt).toContainText('1 sport correction');
  await expect(receipt).toContainText('1 Garmin activity linked');
  await receipt.getByRole('button', { name: 'View changes' }).click();
  await expect(dialog.locator('.proposal-diff')).toHaveCount(3);
  await expect(dialog.locator('.proposal-correction')).toHaveCount(1);
  await expect(dialog.locator('.saved-recording')).toContainText('Manual log · 40m');
  await expect(dialog.locator('.saved-recording')).toContainText('Garmin · 42m');
  await expect(dialog.locator('.saved-recording')).toContainText('read-only');
  await button('Find changes').click();
  await dialog.getByRole('combobox', { name: 'Action' }).selectOption('activityLink');
  await expect(dialog).toContainText('Showing 1 of 3 changes.');
  await expect(dialog.locator('.saved-recording')).toHaveCount(1);
  await expect(dialog.locator('.proposal-correction')).toHaveCount(0);
  await expect(apply).toHaveCount(0);
  await button('Close').click();
}

function captureReview(page: Page, device: Device, theme: (typeof themes)[number]) {
  return async (state: 'after' | 'interaction' | 'empty') => {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    await page.screenshot({
      path: captureRoot(head) + '/docs/images/560-mixed-review/' + screenshot(state, device, theme),
      animations: 'disabled',
      scale: 'css',
      caret: 'hide',
    });
  };
}

for (const theme of themes) {
  test(
    'review three actions, reject, then save and undo two workouts in ' + theme,
    async ({ page }, info) => {
      const device = info.project.name as Device;
      await page.setViewportSize(viewports[device]);
      await signIn(page, theme);
      const runs = await mixedProposal(page);
      const { dialog, button, apply, river, checkCount } = controls(page);
      const capture = captureReview(page, device, theme);
      const requests: unknown[] = [];
      let reviews = 0;
      page.on('request', (request) => {
        if (request.url().endsWith('/agent-bridge/apply')) requests.push(request.postDataJSON());
        if (request.url().endsWith('/agent-bridge/review')) reviews++;
      });
      try {
        const before = await runs.current();
        await rejectFirstDraft(page, runs);
        expect(await runs.current()).toEqual(before);

        const next = await runs.propose();
        await page.goto('/agent');
        await page.locator('[data-review="' + next.id + '"]').click();
        const review = await chooseRecording(page);
        const checked = reviews;
        expect(await runs.current()).toEqual(before);
        const body = dialog.locator('.proposal-review-body');
        await body.evaluate((node) => (node.scrollTop = 0));
        await expect(dialog.locator('.match-edits .proposal-diff').first()).toContainText(
          'Steady run',
        );
        await expect(dialog.locator('.proposal-overview-dates')).toContainText('14 Oct 2020');
        await capture('after');
        await filterRecovery(page);
        await body.evaluate((node) => (node.scrollTop = 0));
        await capture('interaction');
        await dialog.getByLabel('Search changes').fill('Mountain bike');
        await expect(dialog.locator('.proposal-no-results')).toBeVisible();
        await capture('empty');
        await button('Show all').press('Enter');
        await expect(dialog.getByRole('heading', { name: 'Proposed edits' })).toBeFocused();
        await expect(river).toBeChecked();
        await dialog.getByRole('combobox', { name: 'Action' }).selectOption('activityLink');
        await expect(dialog.locator('.proposal-diff')).toHaveCount(0);
        await expect(river).toBeChecked();
        await dialog.getByRole('combobox', { name: 'Action' }).selectOption('change');
        await checkCount(3);
        await expect(dialog.locator('.proposal-filter-scope')).toContainText('2 hidden');
        expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(reviews).toBe(checked);
        expect(requests).toEqual([]);
        await apply.evaluate((el: HTMLButtonElement) => {
          el.click();
          el.click();
        });
        await reviewReceipt(page);
        expect(requests).toEqual([
          {
            id: next.id,
            digest: next.digest,
            idempotencyKey: expect.any(String),
            workoutChoices: [
              {
                kind: 'link',
                workoutId: runs.steady.id,
                expectedRevision: runs.steady.revision,
                activityId: runs.river.id,
                activityRevision: runs.river.revision,
                finalSport: { sport: 'running', sportSubgroup: null },
              },
            ],
            workoutReviewProof: review.workoutMatches!.proof,
            reviewedContextDigest: review.currentContextDigest,
          },
        ]);
        const saved = await runs.current();
        expect(saved.steady).toMatchObject({
          revision: runs.steady.revision + 1,
          sport: 'running',
          sportSubgroup: null,
          completion: {
            status: 'partial',
            reason: 'Shortened for a meeting',
            source: 'garmin',
            activityId: runs.river.id,
            durationSeconds: 2520,
          },
        });
        expect(saved.recovery.durationSeconds).toBe(1800);
        expect(saved.recordings).toEqual(before.recordings);
        await undo(page);
        const restored = await runs.current();
        expect(restored.steady.completion).toEqual(before.steady.completion);
        expect(restored.steady.sportSubgroup).toBe('trail_running');
        expect(restored.recovery.durationSeconds).toBe(2700);
        expect(restored.recordings).toEqual(before.recordings);
      } finally {
        await runs.dispose();
      }
    },
  );
}

test('interrupted Apply reads the saved decision and never repeats the write', async ({ page }) => {
  await signIn(page, 'light');
  // Exercise an actual future edit as well as a past correction on a lost response.
  const runs = await mixedProposal(page, { day: addDays(demoProfileDate(), -4) });
  const { dialog, button, apply, checkCount } = controls(page);
  // The seeded calendar may contain another River path run on this same day.
  const river = dialog
    .getByRole('radio', { name: /River path/ })
    .and(page.locator(`[value="${runs.river.id}"]`));
  const sent: unknown[] = [];
  try {
    const before = await runs.current();
    const proposal = await runs.propose();
    await page.goto(proposal.ownerPath);
    await river.click();
    await checkCount(3);
    await page.route(applyPath, async (route) => {
      sent.push(route.request().postDataJSON());
      // First interrupt before delivery. On the explicit retry, lose only the response.
      if (sent.length === 2) await expect(await route.fetch()).toBeOK();
      await route.abort();
    });
    await apply.click();
    await expect(dialog).toContainText('still pending');
    await expect(apply).toHaveCount(0);
    expect(await runs.current()).toEqual(before);
    await button('Review again').click();
    await expect(river).not.toBeChecked();
    await expect(apply).toBeDisabled();
    await river.click();
    await checkCount(3);
    expect(sent).toHaveLength(1);
    await apply.click();
    await expect(dialog).toContainText('Saved 3 changes.');
    await expect(dialog.locator('.saved-recording')).toContainText('42m');
    await expect(apply).toHaveCount(0);
    expect(sent).toHaveLength(2);
    const saved = await runs.current();
    expect(saved.steady.revision).toBe(before.steady.revision + 1);
    expect(saved.recovery.revision).toBe(before.recovery.revision + 1);
    expect(saved.otherWorkouts).toEqual(before.otherWorkouts);
    expect(saved.recovery.durationSeconds).toBe(1800);
    expect(saved.steady.completion?.activityId).toBe(runs.river.id);
    await button('Close').click();
    await page.getByRole('button', { name: 'Change history', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Change history' });
    const entry = sheet
      .locator('.agent-history-row')
      .filter({ hasText: 'Correct the sport, check the recording and shorten the recovery run.' })
      .first();
    await entry.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
    await expect(entry).toContainText('Undone');
    const restored = await runs.current();
    expect(restored.steady.completion).toEqual(before.steady.completion);
    expect(restored.recovery.durationSeconds).toBe(2700);
    expect(restored.otherWorkouts).toEqual(before.otherWorkouts);
  } finally {
    await runs.dispose();
  }
});

test('a stale hidden edit blocks the entire proposal and clears the old recording', async ({
  page,
}) => {
  await signIn(page, 'dark');
  const runs = await mixedProposal(page);
  const { dialog, river, checkCount, button, apply, receipt } = controls(page);
  try {
    const proposal = await runs.propose();
    await page.goto(proposal.ownerPath);
    await river.click();
    await checkCount(3);
    await button('Find changes').click();
    await dialog.getByRole('combobox', { name: 'Action' }).selectOption('activityLink');
    await runs.changeRecovery();
    const current = await runs.current();
    const response = page.waitForResponse(applyPath);
    await apply.click();
    expect((await response).status()).toBe(409);
    await expect(dialog).toContainText('Review unavailable');
    await expect(apply).toBeDisabled();
    await expect(river).toHaveCount(0);
    await expect(receipt).toHaveCount(0);
    expect(await runs.current()).toEqual(current);
    await button('Refresh matches').click();
    await expect(dialog).toContainText('Review unavailable');
    await expect(apply).toBeDisabled();
    await button('Reject proposal').click();
    await page.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await runs.dispose();
  }
});

test('explicit skip saves the correction and recovery edit without a link', async ({ page }) => {
  await signIn(page, 'light');
  const runs = await mixedProposal(page);
  const { river, checkCount, button, apply, receipt } = controls(page);
  try {
    const before = await runs.current();
    const proposal = await runs.propose();
    await page.goto(proposal.ownerPath);
    await river.click();
    await checkCount(3);
    await button('Skip match').click();
    await checkCount(2);
    await apply.click();
    await expect(receipt).toContainText('Saved 2 changes');
    await expect(receipt).not.toContainText('Garmin');
    const saved = await runs.current();
    expect(saved.steady.sportSubgroup).toBeNull();
    expect(saved.steady.completion).toEqual(before.steady.completion);
    expect(saved.recovery.durationSeconds).toBe(1800);
    expect(saved.recordings).toEqual(before.recordings);
    await undo(page);
  } finally {
    await runs.dispose();
  }
});

test('a later owner edit blocks whole-proposal Undo while preserving the shared completion reason', async ({
  page,
}) => {
  await signIn(page, 'dark');
  const runs = await mixedProposal(page);
  const { dialog, river, checkCount, button, apply, receipt } = controls(page);
  try {
    await page.goto((await runs.propose()).ownerPath);
    await river.click();
    await checkCount(3);
    await expect(dialog).toContainText('Shortened for a meeting');
    await apply.click();
    await receipt.getByRole('button', { name: 'View changes' }).click();
    await expect(dialog.locator('.saved-recording')).toContainText('42m');
    await expect(dialog).toContainText('Shortened for a meeting');
    await button('Close').click();
    await runs.changeRecovery((await runs.current()).recovery.revision);
    const changed = await runs.current();
    expect(changed.steady.completion?.reason).toBe('Shortened for a meeting');
    await receipt.getByRole('button', { name: 'Undo proposal' }).click();
    const response = page.waitForResponse('**/api/plugins/agent-bridge/undo');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
    expect((await response).status()).toBe(409);
    await expect(receipt).not.toContainText('Proposal undone');
    expect(await runs.current()).toEqual(changed);
  } finally {
    await runs.dispose();
  }
});

test('revocation after selection blocks the whole proposal', async ({ page }) => {
  await signIn(page, 'light');
  const runs = await mixedProposal(page);
  const { dialog, river, apply, button, checkCount } = controls(page);
  try {
    const before = await runs.current();
    const proposal = await runs.propose();
    await page.goto(proposal.ownerPath);
    await river.click();
    await checkCount(3);
    await runs.revoke();
    const response = page.waitForResponse(applyPath);
    await apply.click();
    const denied = await response;
    expect(denied.status()).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'invalid_grant' } });
    await expect(dialog).toContainText('This connection ended.');
    await expect(dialog).toContainText('This proposal expired.');
    await expect(apply).toBeDisabled();
    await expect(button('Reject proposal')).toBeDisabled();
    await expect(river).toHaveCount(0);
    expect(await runs.current()).toEqual(before);

    await button('Review later').click();
    await page.goto('/agent');
    const expired = page.locator('.agent-archive').filter({ hasText: /^Expired/ });
    await expired.locator('summary').click();
    const archived = expired.locator(`[data-proposal="${proposal.id}"]`);
    await archived.getByRole('button', { name: 'View details' }).click();
    await expect(dialog).toContainText(
      'This connection ended. Reconnect and request a fresh proposal.',
    );
    await expect(button('Reject proposal')).toHaveCount(0);
    await expect(apply).toHaveCount(0);
  } finally {
    await runs.dispose();
  }
});
