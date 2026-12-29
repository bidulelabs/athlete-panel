import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { AppError } from '../../packages/host/src/errors';
import { failure } from '../../packages/host/src/http';
import { isolatedDatabaseUrl } from '../support/test-database';
import { pairBrowser } from './pair-agent';
import { switchTheme } from './theme';

const evidence = process.env.INBOX_EVIDENCE_DIR;
const review = (page: Page) =>
  page.locator('.agent-pending-proposals').getByRole('button', { name: /^Review / });
const archive = (page: Page, title: string) =>
  page.locator('.agent-archive').filter({ hasText: title });
function decisionReads(page: Page) {
  const reads: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/agent-bridge/details')) reads.push(request.postDataJSON());
  });
  return reads;
}
async function setup(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Training calendar', exact: true }).waitFor();
  const origin = new URL(page.url()).origin;
  const owner = async (operation: string, data: unknown) => {
    const r = await page.request.post('/api/plugins/agent-bridge/' + operation, {
      data,
      headers: { Origin: origin },
    });
    expect(r.ok(), operation + ' ' + r.status()).toBe(true);
    return r.json();
  };
  const { token, grant } = await pairBrowser(page, {
    label: 'Inbox verification',
    workoutDates: { from: '2026-12-01', to: '2026-12-31' },
  });
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
  const headers = { Authorization: 'Bearer ' + token };
  const submit = async (title: string, previous?: string, days = [13, 20]) => {
    const { contextDigest } = await (
      await page.request.get('/api/agent/context', { headers })
    ).json();
    const submitted = await page.request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest,
        idempotencyKey: randomUUID(),
        title,
        summary:
          title +
          '. This draft adjusts the two sessions around the weekend and keeps the rest of the schedule unchanged.',
        ...(previous && { replaces: [previous] }),
        commands: days.map((day, i) => ({
          action: 'workout.create',
          values: {
            id: randomUUID(),
            title: i ? 'Riverside loop' : title,
            sport: 'running',
            durationSeconds: 2100,
            schedule: { kind: 'independent', date: '2026-12-' + String(day).padStart(2, '0') },
          },
        })),
      },
    });
    expect(submitted.ok(), await submitted.text()).toBe(true);
    return (await submitted.json()).id as string;
  };
  // Only fixture dates and volume use the isolated test connection. Actions
  // under test go through the same authenticated operations as the app.
  async function volume(source: string, n: number, label: string, status = 'pending', age = 0) {
    await sql`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,created_at)
 select gen_random_uuid(),grant_id,${status},${label} || ' ' || i,commands,changes,context,digest,now()-${age} * interval '24 hours' from host.proposals cross join generate_series(1,${n}::int)i where id=${source}`;
  }
  return {
    sql,
    submit,
    owner,
    volume,
    dispose: async () => {
      try {
        await sql`delete from host.proposals where grant_id=${grant.id}`;
        await owner('revoke', { id: grant.id });
      } finally {
        await sql.end();
      }
    },
  };
}
// Another test can disconnect a coach with work still waiting. These drafts
// now remain in the expired archive, so measure additions to that archive.
async function expiredBefore(page: Page): Promise<number> {
  const snapshot = await page.request.get('/api/workspace?from=2026-12-01&to=2026-12-07');
  expect(snapshot.ok()).toBe(true);
  return (await snapshot.json()).proposalInbox.expired;
}
async function visit(page: Page) {
  await page.reload();
  await page.getByRole('heading', { name: 'Training calendar', exact: true }).waitFor();
  const link = page.getByRole('link', { name: 'Assistant' });
  await link.click();
  await page.getByRole('heading', { name: 'Agent workspace', exact: true }).waitFor();
}
test('12 waiting, 7 expired, 5 active across two groups, comparison and persisted supersession', async ({
  page,
}, info) => {
  const f = await setup(page);
  try {
    const expired = (await expiredBefore(page)) + 7;
    const expiredArchive = archive(page, `Expired · ${expired}`);
    const first = await f.submit('Midweek sessions', undefined, [8, 12]);
    await f.volume(first, 7, 'Expired block', 'pending', 8);
    await f.volume(first, 16, 'Prior decision', 'rejected', 10);
    await f.submit('Move the short session to Friday', first, [8, 12]);
    const v1 = await f.submit('Solo loop on Tuesday');
    const v2 = await f.submit('Tuesday by the canal', v1);
    const v3 = await f.submit('Meet the group in the park', v2);
    await visit(page);
    const mobile = info.project.name === 'mobile';
    const rows = review(page);
    await expect(rows).toHaveCount(2);
    await expect(page.getByRole('tab', { name: 'Proposals · 5' })).toBeVisible();
    await expect(expiredArchive.locator('summary')).toBeVisible();
    await expect(expiredArchive).not.toHaveAttribute('open', '');
    await expect(archive(page, 'Past proposals').locator('summary')).toBeVisible();
    const past = await archive(page, 'Past proposals').locator('summary').innerText();
    expect(Number(past.split('·')[1])).toBeGreaterThanOrEqual(16);
    for (const width of mobile ? [390, 320] : [1440]) {
      await page.setViewportSize({ width, height: mobile ? 844 : 900 });
      for (const theme of ['dark', 'light'] as const) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme)
          await switchTheme(page, info.project.name, theme);
        await expect(rows.first()).toBeInViewport();
        await expect(page.getByText('Meet the group in the park', { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (mobile) expect((await rows.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
        if (evidence)
          await page.screenshot({
            path: evidence + '/inbox-' + width + '-' + theme + '.png',
            animations: 'disabled',
          });
      }
    }
    const expand = page.getByRole('button', { name: 'Show 2 earlier revisions' });
    if (mobile) await expand.tap();
    else {
      await expand.focus();
      await page.keyboard.press('Enter');
    }
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(1)).toHaveAccessibleName(/Tuesday by the canal/);
    const compare = page.getByRole('button', { name: /^Compare with previous .*Meet the group/ });
    await compare.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Tuesday by the canal');
    await expect(dialog).toContainText('New in revision');
    await expect(dialog).toContainText('Omitted from revision');
    if (evidence)
      await page.screenshot({
        animations: 'disabled',
        path: evidence + '/comparison-' + info.project.name + '.png',
      });
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    const search = page.getByRole('searchbox', { name: 'Search proposals' });
    await search.fill('no such park');
    await expect(page.getByText('No matching proposals.')).toBeVisible();
    await search.fill('canal');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAccessibleName(/canal/);
    await page.getByRole('button', { name: 'Clear search and filters' }).click();
    await page.getByLabel('Filter proposals').selectOption('originals');
    await expect(page.getByText('2 matching proposals')).toBeVisible();
    await expect(rows.first()).toHaveAccessibleName(/Solo loop/);
    await page.getByRole('button', { name: 'Clear search and filters' }).click();
    await expiredArchive.locator('summary').click();
    await expect(expiredArchive.getByRole('button', { name: 'View details' })).toHaveCount(expired);
    await expiredArchive.getByRole('button', { name: 'View details' }).first().click();
    await expect(dialog.getByText('expired', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('checkbox', { name: /Select .*Solo loop/ }).check();
    await page.locator('[data-review="' + v3 + '"]').click();
    await expect(dialog).toContainText('Superseded');
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    await dialog.getByRole('button', { name: /Apply all/ }).click();
    await expect(page.getByText('Proposal applied', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Proposals · 2' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reject selected' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo proposal' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Proposal undone')).toBeVisible();
    await page.reload();
    await archive(page, 'Superseded · 2').locator('summary').click();
    await expect(
      archive(page, 'Superseded · 2').getByRole('button', { name: 'View details' }),
    ).toHaveCount(2);
    expect(await f.owner('details', { id: v1 })).toMatchObject({
      status: 'superseded',
      supersededBy: v3,
    });
    expect((await f.owner('details', { id: v3 })).undoneAt).toBeTruthy();
  } finally {
    await f.dispose();
  }
});

test('undo from Change history updates an already loaded second page of Past proposals', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const title = 'Earlier weekend runs ' + randomUUID().slice(0, 8);
    const id = await f.submit(title);
    await f.volume(id, 50, 'More recent decision', 'rejected');
    const { digest } = await f.owner('details', { id });
    await f.owner('apply', { id, digest, idempotencyKey: randomUUID() });
    await visit(page);
    const past = archive(page, 'Past proposals');
    await past.locator('summary').click();
    const row = past.locator('[data-proposal="' + id + '"]');
    await expect(row).toHaveCount(0);
    await past.getByRole('button', { name: 'Load older' }).click();
    await expect(row.getByText('applied', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Change history', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Change history' });
    const change = sheet.locator('.agent-history-row').filter({ hasText: title });
    await change.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
    await expect(change.getByText('Undone')).toBeVisible();
    await sheet.getByRole('button', { name: 'Close change history' }).click();
    await expect(row.getByText('Undone', { exact: true })).toBeVisible();
    expect((await f.owner('details', { id })).undoneAt).toBeTruthy();
  } finally {
    await f.dispose();
  }
});

for (const discovery of ['search', 'filter']) {
  test(`reviews a fresh proposal found by ${discovery} before the workspace polls`, async ({
    page,
  }) => {
    const f = await setup(page);
    try {
      const original = await f.submit('Original draft');
      await page.clock.install();
      await visit(page);
      await expect(review(page)).toHaveCount(1);
      const id = await f.submit('Fresh revision', original);
      if (discovery === 'search') {
        await page.getByRole('searchbox', { name: 'Search proposals' }).fill('Fresh');
        await page.clock.fastForward(400);
      } else {
        await page.getByRole('combobox', { name: 'Filter proposals' }).selectOption('revisions');
      }
      await expect(review(page)).toHaveAccessibleName(/Fresh revision/);
      await expect(page.getByRole('tab', { name: 'Proposals · 1' })).toBeVisible();
      await review(page).click();
      const dialog = page.getByRole('dialog');
      const apply = dialog.getByRole('button', { name: /Apply all/ });
      const reject = dialog.getByRole('button', { name: 'Reject proposal' });
      await expect(reject).toBeEnabled();
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await expect(apply).toBeEnabled();
      await page.clock.fastForward(31000);
      await expect(page.locator('.inbox-notice')).toContainText('1 new proposal');
      await expect(apply).toBeEnabled();

      await f.owner('reject-proposals', { ids: [id], idempotencyKey: randomUUID() });
      await page.clock.fastForward(31000);
      await expect(dialog).toContainText('no longer pending');
      await expect(apply).toBeDisabled();
      await expect(reject).toBeDisabled();
    } finally {
      await f.dispose();
    }
  });
}

test('live arrivals retain a selected row, search and open review, including refresh failure', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const keep = await f.submit('Keep this draft');
    await page.clock.install();
    await visit(page);
    await page.getByRole('searchbox', { name: 'Search proposals' }).fill('Keep');
    await page.clock.fastForward(400);
    await expect(page.getByText('1 matching proposals')).toBeVisible();
    await page.getByRole('checkbox', { name: /Select .*Keep this draft/ }).check();
    await review(page).first().click();
    const apply = page.getByRole('dialog').getByRole('button', { name: /Apply all/ });
    await expect(apply).toBeEnabled();
    await f.submit('First arrival');
    const second = await f.submit('Second arrival');
    await page.clock.fastForward(31000);
    await expect(page.locator('.inbox-notice')).toContainText('2 new proposals');
    await expect(apply).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('searchbox', { name: 'Search proposals' })).toHaveValue('Keep');
    await expect(page.getByText('1 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Show latest' }).click();
    await expect(review(page)).toHaveCount(3);
    await page.route(
      '**/api/workspace?*',
      (route) => route.fulfill({ status: 503, json: { error: 'Test failure' } }),
      { times: 1 },
    );
    await page.clock.fastForward(31000);
    await expect(page.getByText('Could not refresh proposals.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Retry refresh' }).click();
    await expect(page.getByRole('button', { name: 'Retry refresh' })).toHaveCount(0);
    await expect(page.locator('[data-proposal="' + keep + '"] [role=checkbox]')).toBeChecked();
    await f.owner('reject-proposals', { ids: [keep, second], idempotencyKey: randomUUID() });
    await f.submit('New draft A');
    await f.submit('New draft B');
    await page.clock.fastForward(31000);
    await expect(page.locator('.inbox-notice')).toContainText('2 new proposals');
    await expect(page.getByRole('button', { name: 'Reject selected' })).toHaveCount(0);
  } finally {
    await f.dispose();
  }
});

test('expires the last waiting proposal in an open workspace and keeps it readable', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const expiredArchive = archive(page, `Expired · ${(await expiredBefore(page)) + 1}`);
    const id = await f.submit('Short deadline');
    await f.sql`update host.proposals set created_at=now()-interval '168 hours'+interval '4 seconds' where id=${id}`;
    await visit(page);
    await review(page).first().click();
    await expect(page.getByRole('dialog').getByRole('button', { name: /Apply all/ })).toBeEnabled();
    await expect(page.locator('.proposal-review-footer')).toContainText('This proposal expired.');
    await page.keyboard.press('Escape');
    await expect(page.getByText('No proposals awaiting review')).toBeVisible();
    await expect(page.locator('.nav-link[href="/agent"] .nav-dot')).toHaveCount(0);
    await expiredArchive.locator('summary').click();
    await expect(expiredArchive).toContainText('Short deadline');
  } finally {
    await f.dispose();
  }
});

test('scope ten selected rejections, retry, keyboard focus, and page through a larger queue', async ({
  page,
}, info) => {
  const f = await setup(page);
  try {
    const keep = await f.submit('Keep independent');
    const ids = [];
    for (let i = 1; i <= 10; i++) ids.push(await f.submit('Discard draft ' + i));
    await visit(page);
    await page.getByRole('searchbox', { name: 'Search proposals' }).fill('Discard');
    await page.getByRole('checkbox', { name: 'Select all 10 visible' }).check();
    await page.getByRole('button', { name: 'Reject selected' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByRole('listitem')).toHaveCount(10);
    await expect(confirm).not.toContainText('Keep independent');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Reject selected' })).toBeFocused();
    await expect(page.getByText('10 selected')).toBeVisible();
    await page.route(
      '**/agent-bridge/reject-proposals',
      (r) => r.fulfill({ status: 503, json: { error: 'Try later' } }),
      { times: 1 },
    );
    await page.getByRole('button', { name: 'Reject selected' }).click();
    await confirm.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(confirm).toContainText('Try later');
    await confirm.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(page.getByText(/10 proposals rejected/)).toBeVisible();
    await page.reload();
    await expect(review(page)).toHaveCount(1);
    for (const id of ids) expect((await f.owner('details', { id })).status).toBe('rejected');
    expect((await f.owner('details', { id: keep })).status).toBe('pending');
    const remove = await f.submit('Remove one');
    await page.reload();
    await review(page).first().focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Reject proposal' }).click();
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Reject proposal' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirm).toContainText('Remove one');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Reject proposal' })).toBeFocused();
    await page.keyboard.press('Enter');
    await confirm.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(page.locator('[data-review="' + keep + '"]')).toBeFocused();
    expect((await f.owner('details', { id: remove })).status).toBe('rejected');
    await f.volume(keep, 124, 'Additional draft');
    await page.reload();
    await expect(page.getByText('Showing 50 of 125')).toBeVisible();
    const more = page.getByRole('button', { name: 'Load older pending proposals' });
    await more.click();
    await expect(page.getByText('Showing 100 of 125')).toBeVisible();
    await more.click();
    await expect(review(page)).toHaveCount(125);
    const capped = page.getByRole('checkbox', { name: 'Select first 100 of 125 visible' });
    await capped.check();
    await expect(page.getByText('100 selected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await expect(page.locator('[data-review="' + keep + '"]')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search proposals' }).fill('Keep independent');
    await expect(review(page)).toHaveCount(1);
    await expect(review(page)).toHaveAccessibleName(/Keep independent/);
    await page.getByRole('button', { name: 'Clear search and filters' }).click();
    await expect(page.getByText('Showing 50 of 125')).toBeVisible();
    if (evidence)
      await page.screenshot({
        animations: 'disabled',
        path: evidence + '/large-' + info.project.name + '.png',
      });
  } finally {
    await f.dispose();
  }
});

test('keeps a boundary trigger, follows a new linked revision and blocks a concurrent decision', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const first = await f.submit('Keep this boundary');
    await f.volume(first, 49, 'Boundary draft');
    await page.clock.install();
    await visit(page);
    const trigger = page.locator('[data-review="' + first + '"]');
    await expect(review(page).last()).toHaveAccessibleName(/Keep this boundary/);
    await trigger.focus();
    await f.submit('Independent draft');
    await page.clock.fastForward(31000);
    await expect(page.getByText('Showing 51 of 51')).toBeVisible();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
    const linked = await f.submit('Updated boundary', first);
    await page.clock.fastForward(31000);
    const latest = page.locator('[data-review="' + linked + '"]');
    await expect(latest).toBeAttached();
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(latest).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
    await f.owner('reject-proposals', { ids: [linked], idempotencyKey: randomUUID() });
    await page.clock.fastForward(31000);
    await expect(dialog).toContainText('no longer pending');
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Reject proposal' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.reload();
    expect((await f.owner('details', { id: linked })).status).toBe('rejected');
    expect((await f.owner('details', { id: first })).status).toBe('pending');
  } finally {
    await f.dispose();
  }
});

test('preserves the reading position when a filtered second page refreshes', async ({ page }) => {
  const f = await setup(page);
  try {
    const source = await f.submit('Source');
    await f.volume(source, 110, 'Matching draft');
    await page.clock.install();
    await visit(page);
    await page.getByRole('searchbox').fill('Matching');
    await page.clock.fastForward(400);
    await expect(page.getByText('110 matching proposals')).toBeVisible();
    await page.getByRole('button', { name: 'Load older pending proposals' }).click();
    await expect(page.getByText('Showing 100 of 110')).toBeVisible();
    const id = await review(page).nth(70).getAttribute('data-review');
    const target = page.locator('[data-review="' + id + '"]');
    await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const y = async () => target.evaluate((el) => el.getBoundingClientRect().top);
    const before = await y();
    await f.submit('Matching latest');
    await page.clock.fastForward(31000);
    await expect(page.getByText('Showing 100 of 111')).toBeVisible();
    await expect.poll(async () => Math.abs((await y()) - before)).toBeLessThan(2);
  } finally {
    await f.dispose();
  }
});

for (const deliveryMode of [
  'delayed',
  'lost',
  'missing a valid receipt',
  502,
  503,
  504,
  'lost with failed status read',
  'lost with pending status',
] as const) {
  test(
    'the review reflects the saved decision when the apply response is ' +
      (typeof deliveryMode === 'number' ? 'replaced by a JSON ' + deliveryMode : deliveryMode),
    deliveryMode === 'lost' ? { tag: '@smoke' } : {},
    async ({ page }) => {
      const f = await setup(page);
      let release!: () => void;
      const delivery = new Promise<void>((resolve) => {
        release = resolve;
      });
      let changeId: string | undefined;
      let attempts = 0;
      try {
        const id = await f.submit('Weekend runs');
        const pending = await f.owner('details', { id });
        await page.clock.install();
        await page.goto('/agent?proposal=' + id);
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
        await page.route('**/agent-bridge/apply', async (route) => {
          attempts++;
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          changeId = (await response.json()).id;
          await delivery;
          if (deliveryMode === 'delayed') await route.fulfill({ response });
          else if (deliveryMode === 'missing a valid receipt')
            await route.fulfill({ status: 200, json: {} });
          else if (typeof deliveryMode === 'number')
            await route.fulfill({
              status: deliveryMode,
              json: { error: { code: 'gateway_failure', message: 'Upstream unavailable' } },
            });
          else await route.abort();
        });
        await dialog.getByRole('button', { name: /Apply all/ }).click();
        await expect.poll(() => changeId).toBeTruthy();
        // Let the live inbox see the decision before the response reaches the review.
        await page.clock.fastForward(31000);
        await expect(page.locator('[data-review="' + id + '"]')).toHaveCount(0);
        await expect(dialog.getByRole('status')).toContainText('Applying changes');
        await expect(dialog.getByRole('button', { name: 'Applying…' })).toBeDisabled();
        await expect(dialog).not.toContainText('no longer pending');
        if (deliveryMode === 'lost with failed status read')
          await page.route('**/agent-bridge/details', (route) => route.abort(), { times: 1 });
        if (deliveryMode === 'lost with pending status')
          await page.route('**/agent-bridge/details', (route) => route.fulfill({ json: pending }), {
            times: 1,
          });
        const reads = decisionReads(page);
        release();
        if (deliveryMode === 'delayed') {
          const result = page.getByRole('region', { name: 'Proposal result' });
          await expect(result).toContainText('Proposal applied');
          await expect(result.getByRole('button', { name: 'Undo proposal' })).toBeVisible();
          await expect(dialog).toHaveCount(0);
          expect(attempts).toBe(1);
          return;
        }
        if (deliveryMode === 'lost with pending status') {
          await expect(dialog).toContainText('still pending');
          await page.clock.fastForward(31000);
        }
        if (deliveryMode === 'lost with failed status read') {
          await expect(dialog).toContainText('Could not confirm');
          await dialog.getByRole('button', { name: 'Reload saved data' }).click();
        }
        await expect(dialog.getByText('applied', { exact: true })).toBeVisible();
        expect(reads[0]).toEqual({ id });
        await expect(page.getByRole('region', { name: 'Proposal result' })).toHaveCount(0);
        await expect(dialog).not.toContainText(
          /Blocked|no longer pending|may have been saved|Could not confirm/,
        );
        await expect(dialog.getByRole('button', { name: /Apply|Reload|Reject/ })).toHaveCount(0);
        expect(attempts).toBe(1);
      } finally {
        release();
        await page.unrouteAll({ behavior: 'wait' });
        if (changeId) await f.owner('undo', { id: changeId, idempotencyKey: randomUUID() });
        await f.dispose();
      }
    },
  );
}

test('a receipt for another proposal cannot offer success or Undo', async ({ page }) => {
  const f = await setup(page);
  try {
    const id = await f.submit('Pending runs');
    await page.goto('/agent?proposal=' + id);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
    let attempts = 0;
    await page.route('**/agent-bridge/apply', (route) => {
      attempts++;
      return route.fulfill({
        status: 200,
        json: { id: randomUUID(), proposalId: randomUUID(), changes: [] },
      });
    });
    const reads = decisionReads(page);
    await dialog.getByRole('button', { name: /Apply all/ }).click();
    await expect(dialog).toContainText('still pending');
    expect(reads).toEqual([{ id }]);
    await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toBeEnabled();
    await expect(page.getByRole('region', { name: 'Proposal result' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo proposal' })).toHaveCount(0);
    expect(attempts).toBe(1);
  } finally {
    await f.dispose();
  }
});

test('explicit application rejections keep their reason even with gateway status codes', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const id = await f.submit('Pending after rejection');
    await page.goto('/agent?proposal=' + id);
    const dialog = page.getByRole('dialog');
    const apply = dialog.getByRole('button', { name: /Apply all/ });
    await expect(apply).toBeEnabled();
    const reads = decisionReads(page);
    for (const rejection of [
      new AppError('maintenance', 'The instance is in maintenance mode.', 503),
      new AppError('garmin_unavailable', 'No readable original. Nothing changed.', 502),
    ]) {
      const response = failure(rejection);
      await page.route(
        '**/agent-bridge/apply',
        async (route) =>
          route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: await response.text(),
          }),
        { times: 1 },
      );
      await apply.click();
      await expect(dialog.getByRole('alert')).toContainText(rejection.message);
      await expect(apply).toBeEnabled();
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toHaveCount(0);
    }
    expect(reads).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test('recovery requires the exact proposal and distinguishes pending from rejected', async ({
  page,
}) => {
  const f = await setup(page);
  try {
    const id = await f.submit('Pending runs');
    await page.goto('/agent?proposal=' + id);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: /Apply all/ })).toBeEnabled();
    const attempts: unknown[] = [];
    await page.route('**/agent-bridge/apply', async (route) => {
      attempts.push(route.request().postDataJSON());
      await route.abort();
    });
    await page.route(
      '**/agent-bridge/details',
      async (route) => {
        expect(route.request().postDataJSON()).toEqual({ id });
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), id: randomUUID(), status: 'applied' },
        });
      },
      { times: 1 },
    );
    const apply = dialog.getByRole('button', { name: /Apply all/ });
    await apply.click();
    await expect(dialog).toContainText('Could not confirm');
    await expect(dialog.getByText('applied', { exact: true })).toHaveCount(0);
    const reload = dialog.getByRole('button', { name: 'Reload saved data' });
    await reload.click();
    await expect(dialog).toContainText('still pending');
    await page.route(
      '**/agent-bridge/review',
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), id: randomUUID() } });
      },
      { times: 1 },
    );
    await dialog.getByRole('button', { name: 'Review again' }).click();
    await expect(dialog).toContainText('This review belongs to a different proposal');
    await expect(apply).toBeDisabled();
    expect(attempts).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Retry review' }).click();
    await expect(apply).toBeEnabled();
    await apply.click();
    await expect(dialog).toContainText('still pending');
    await f.owner('reject-proposals', { ids: [id], idempotencyKey: randomUUID() });
    await reload.click();
    await expect(dialog.getByText('rejected', { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(/applied|Blocked|still pending/);
    await expect(apply).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
  } finally {
    await f.dispose();
  }
});
