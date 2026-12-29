import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { pairBrowser } from './pair-agent';

async function seedArchive(sql: postgres.Sql, label: string, grantId: string, proposalId: string) {
  await sql`with inactive as (
    insert into host.grants(id, token_hash, label, scope, expires_at, revoked)
    select gen_random_uuid(), gen_random_uuid()::text, ${label} || ' #' || n, '{"version":913}'::jsonb,
      case when n % 2 = 0 then now() else now() + interval '1 day' end, n % 2 = 1
    from generate_series(1,50) n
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
  await sql`insert into agent_bridge.proposal_access(proposal_id,revision,expires_at)
    select p.id,a.revision,a.expires_at from host.proposals p
    join agent_bridge.proposal_access a on a.proposal_id=${proposalId}
    where p.grant_id=${grantId} and p.id<>${proposalId} and p.status='pending'`;
  const [counts] = await sql<{ inactive: number; past: number; pending: number }[]>`select
    (select count(*)::int from host.grants where revoked or expires_at <= now()) as inactive,
    (select count(*)::int from host.proposals p
      join host.grants g on g.id=p.grant_id
      where p.status='pending' and not g.revoked and g.expires_at>now()
        and p.created_at>now()-interval '7 days') as pending,
    (select count(*)::int from host.proposals where status in ('applied','rejected')) as past`;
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
      const { token, grant } = await pairBrowser(page, { label, role: 'Plan' });
      const headers = { Authorization: `Bearer ${token}` };
      const context = await (await request.get('/api/agent/context', { headers })).json();
      const submitted = await request.post('/api/agent/propose', {
        headers,
        data: {
          summary,
          contextDigest: context.contextDigest,
          idempotencyKey: randomUUID(),
          commands: [{ action: 'plan.create', values: { title: label, startDate: '2054-11-10' } }],
        },
      });
      expect(submitted.ok(), await submitted.text()).toBe(true);
      const pending = await submitted.json();
      const counts = await seedArchive(sql, label, grant.id, pending.id);

      await page.goto('/agent');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const archives = page.locator('.agent-archive:visible');
      const past = archives.filter({
        has: page.locator('summary', { hasText: /^Past proposals/ }),
      });
      await expect(past.locator('summary')).toHaveText(`Past proposals · ${counts.past}`);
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
      await expect(past.locator('summary')).toHaveText(`Past proposals · ${counts.past + 2}`);
      await past.locator('summary').click();
      await expect(proposal).toHaveCount(0);
      await page.route(
        '**/api/plugins/agent-bridge/past-proposals',
        (route) =>
          route.fulfill({ status: 503, json: { error: 'Synthetic archive read failed.' } }),
        { times: 1 },
      );
      await past.getByRole('button', { name: 'Load older' }).click();
      await expect(past).toContainText('Synthetic archive read failed.');
      await expect(past.locator('.proposal-row')).toHaveCount(50);
      await past.getByRole('button', { name: 'Load older' }).click();
      await proposal.getByRole('button', { name: 'View details' }).click();
      await expect(dialog).toContainText(summary);
      await expect(dialog).toContainText('rejected');
      await page.keyboard.press('Escape');

      await page.getByRole('tab', { name: 'Connected agents' }).click();
      const inactive = archives.filter({
        has: page.locator('summary', { hasText: /^Inactive connections/ }),
      });
      await expect(inactive.locator('summary')).toHaveText(
        `Inactive connections · ${counts.inactive}`,
      );
      const row = page
        .locator('.agent-connection-row')
        .filter({ has: page.getByText(label, { exact: true }) });
      await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await page.getByRole('button', { name: 'Disconnect agent', exact: true }).click();
      await expect(inactive.locator('summary')).toHaveText(
        `Inactive connections · ${counts.inactive + 1}`,
      );
      await expect(inactive.locator('summary')).toBeFocused();
      expect((await request.get('/api/agent/context', { headers })).status()).toBe(401);
      await inactive.locator('summary').click();
      await expect(row).toHaveCount(0);
      await inactive.getByRole('button', { name: 'Load older' }).click();
      await expect(row).toContainText('Disconnected');
      await expect(row).toContainText('Use Connect an agent');
      await expect(inactive.locator('.agent-connection-row button')).toHaveCount(0);
    } finally {
      try {
        await sql.begin(async (tx) => {
          await tx`delete from agent_bridge.proposal_access where proposal_id in (
            select p.id from host.proposals p join host.grants g on g.id=p.grant_id
            where starts_with(g.label,${label}))`;
          await tx`delete from host.proposals where grant_id in (select id from host.grants where starts_with(label, ${label}))`;
          await tx`delete from host.grants where starts_with(label, ${label})`;
        });
      } finally {
        await sql.end();
      }
    }
  });
}
