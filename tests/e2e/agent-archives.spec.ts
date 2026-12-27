import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';

async function seedArchive(sql: postgres.Sql, label: string, grantId: string, proposalId: string) {
  await sql`with inactive as (
    insert into host.grants(id, token_hash, label, scope, expires_at, revoked)
    select gen_random_uuid(), gen_random_uuid()::text, ${label} || ' #' || n, g.scope,
      case when n % 2 = 0 then now() else now() + interval '1 day' end, n % 2 = 1
    from host.grants g cross join generate_series(1,50) n where g.id = ${grantId}
    returning id, label, revoked
  ) insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest)
    select gen_random_uuid(), i.id, case when i.revoked then 'applied' else 'rejected' end,
      i.label, p.commands, p.changes, p.context, p.digest
    from inactive i cross join host.proposals p where p.id = ${proposalId}`;
  await sql`insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest)
    select gen_random_uuid(), p.grant_id, 'pending', ${label} || ' later ' || n,
      p.commands, p.changes, p.context, p.digest
    from host.proposals p cross join generate_series(1,50) n where p.id = ${proposalId}`;
  const [concurrent] = await sql<
    { id: string }[]
  >`insert into host.proposals(id, grant_id, status, summary, commands, changes, context, digest, created_at)
    select gen_random_uuid(), p.grant_id, 'pending', 'Handled in another tab',
      p.commands, p.changes, p.context, p.digest, p.created_at - interval '1 minute'
    from host.proposals p where p.id = ${proposalId} returning id`;
  const [counts] = await sql<{ inactive: number; past: number; pending: number }[]>`select
    (select count(*)::int from host.grants where revoked or expires_at <= now()) as inactive,
    (select count(*)::int from host.proposals where status = 'pending') as pending,
    (select count(*)::int from host.proposals where status <> 'pending') as past`;
  return { ...counts!, concurrentProposalId: concurrent!.id };
}

for (const theme of ['light', 'dark']) {
  test(`the owner can review and disconnect older items behind 50 newer archive entries in ${theme}`, async ({
    page,
    request,
    baseURL,
  }) => {
    const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
    const label = `Synthetic archive ${randomUUID()}`;
    const summary = `Pending proposal for ${label}`;
    const owner = (operation: string, data: unknown) =>
      page.request.post(`/api/plugins/agent-bridge/${operation}`, {
        headers: { Origin: new URL(baseURL!).origin },
        data,
      });
    try {
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await page.goto('/login');
      await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Training calendar', exact: true }),
      ).toBeVisible();
      const access = await owner('grant', { label, from: '2026-11-01', to: '2026-11-30' });
      expect(access.ok()).toBe(true);
      const { token, grant } = await access.json();
      const headers = { Authorization: `Bearer ${token}` };
      const context = await (await request.get('/api/agent/context', { headers })).json();
      const submitted = await request.post('/api/agent/propose', {
        headers,
        data: {
          summary,
          contextDigest: context.contextDigest,
          idempotencyKey: randomUUID(),
          commands: [{ action: 'plan.create', values: { title: label, startDate: '2026-11-10' } }],
        },
      });
      expect(submitted.ok(), await submitted.text()).toBe(true);
      const pending = await submitted.json();
      const counts = await seedArchive(sql, label, grant.id, pending.id);

      await page.goto('/agent');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const archive = page.locator('.agent-archive:visible');
      await expect(archive.locator('summary')).toHaveText(`Past proposals · ${counts.past}`);
      const proposal = page.locator('.proposal-row').filter({ hasText: summary });
      await expect(
        page.getByRole('tab', { name: `Proposals · ${counts.pending}`, exact: true }),
      ).toBeVisible();
      const pendingList = page.locator('.agent-pending-proposals');
      await expect(pendingList.getByRole('status')).toHaveText(`Showing 50 of ${counts.pending}`);
      await expect(proposal).toHaveCount(0);
      expect((await owner('reject', { id: counts.concurrentProposalId })).ok()).toBe(true);
      await pendingList.getByRole('button', { name: 'Load older pending proposals' }).click();
      await expect(
        page.getByRole('tab', { name: `Proposals · ${counts.pending - 1}`, exact: true }),
      ).toBeVisible();
      await expect(pendingList.getByRole('status')).toHaveText(
        `Showing ${counts.pending - 1} of ${counts.pending - 1}`,
      );
      await proposal.getByRole('button', { name: /^Review .+ · / }).click();
      const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
      await expect(dialog).toContainText(summary);
      await expect(dialog.getByRole('button', { name: 'Apply 1 change' })).toBeEnabled();
      await dialog.getByRole('button', { name: 'Reject proposal', exact: true }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Confirm rejection' })
        .click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole('tab', { name: `Proposals · ${counts.pending - 2}`, exact: true }),
      ).toBeVisible();
      await expect(archive.locator('summary')).toHaveText(`Past proposals · ${counts.past + 2}`);
      await archive.locator('summary').click();
      await expect(proposal).toHaveCount(0);
      await page.route(
        '**/api/plugins/agent-bridge/past-proposals',
        (route) =>
          route.fulfill({ status: 503, json: { error: 'Synthetic archive read failed.' } }),
        { times: 1 },
      );
      await archive.getByRole('button', { name: 'Load older' }).click();
      await expect(archive).toContainText('Synthetic archive read failed.');
      await expect(archive.locator('.proposal-row')).toHaveCount(50);
      await archive.getByRole('button', { name: 'Load older' }).click();
      await proposal.getByRole('button', { name: 'View details' }).click();
      await expect(dialog).toContainText(summary);
      await expect(dialog).toContainText('rejected');
      await page.keyboard.press('Escape');

      await page.getByRole('tab', { name: 'Connected agents' }).click();
      await expect(archive.locator('summary')).toHaveText(
        `Inactive connections · ${counts.inactive}`,
      );
      const row = page
        .locator('.agent-connection-row')
        .filter({ has: page.getByText(label, { exact: true }) });
      await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await page.getByRole('button', { name: 'Disconnect agent', exact: true }).click();
      await expect(archive.locator('summary')).toHaveText(
        `Inactive connections · ${counts.inactive + 1}`,
      );
      await expect(archive.locator('summary')).toBeFocused();
      expect((await request.get('/api/agent/context', { headers })).status()).toBe(401);
      await archive.locator('summary').click();
      await expect(row).toHaveCount(0);
      await archive.getByRole('button', { name: 'Load older' }).click();
      await expect(row).toContainText('Disconnected');
    } finally {
      try {
        await sql.begin(async (tx) => {
          await tx`delete from host.proposals where grant_id in (select id from host.grants where starts_with(label, ${label}))`;
          await tx`delete from host.grants where starts_with(label, ${label})`;
        });
      } finally {
        await sql.end();
      }
    }
  });
}
