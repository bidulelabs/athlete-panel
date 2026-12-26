import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { signIn, ownerCommand } from './race-helpers';

for (const theme of ['light', 'dark'])
  test(
    'Review a decision and manage visibility in ' + theme,
    async ({ page, request, baseURL }) => {
      await signIn(page, theme);
      const owner = (operation: string, data: unknown) =>
        page.request.post('/api/plugins/agent-bridge/' + operation, {
          headers: { Origin: baseURL! },
          data,
        });
      const id = randomUUID(),
        objective = 'Build endurance ' + id.slice(0, 6);
      const start = await request.post('/api/agent/connect', { data: { label: objective } });
      await expect(start).toBeOK();
      const pending = await start.json();
      await page.goto('/agent?connect=' + pending.id);
      await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
      const approving = page.waitForResponse((r) => r.url().endsWith('/approve-connection'));
      await page.getByRole('button', { name: 'Connect assistant' }).click();
      const grant = (await (await approving).json()).grant;
      const headers = { Authorization: 'Bearer ' + pending.token };
      const read = async () => await (await request.get('/api/agent/context', { headers })).json();
      const readDecisions = async () => {
        const response = await request.get('/api/agent/coaching-history', { headers });
        await expect(response).toBeOK();
        return response.json();
      };
      const injuryId = randomUUID();
      let appliedId: string | undefined;
      try {
        await ownerCommand(page, baseURL!, {
          action: 'injury.create',
          values: { id: injuryId, bodyPart: 'Knee ' + id.slice(0, 6), startDate: grant.history.to },
        });
        const context = await read();
        const result = await request.post('/api/agent/propose', {
          headers,
          data: {
            contextDigest: context.contextDigest,
            summary: objective,
            idempotencyKey: randomUUID(),
            coachingDecision: {
              objective,
              decision: 'Retain one long run',
              rationale: 'Regular easy running',
            },
            commands: [
              {
                action: 'workout.create',
                values: {
                  id,
                  title: objective,
                  sport: 'running',
                  schedule: { kind: 'independent', date: grant.planning.from },
                },
              },
              { action: 'injury.delete', id: injuryId, expectedRevision: 1 },
            ],
          },
        });
        await expect(result).toBeOK();
        const proposal = await result.json();
        await page.goto('/agent');
        await page
          .locator('.proposal-row')
          .filter({ hasText: objective })
          .getByRole('button', { name: /^Review / })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
        await expect(dialog.getByRole('region', { name: 'Coaching decision' })).toContainText(
          'Retain one long run',
        );
        const deletion = dialog.getByRole('checkbox', { name: 'Confirm this injury deletion' });
        await expect(deletion).not.toBeChecked();
        await dialog.getByRole('checkbox', { name: /I have reviewed all/ }).check();
        const apply = dialog.getByRole('button', { name: /Apply all \d+ changes/ });
        await expect(apply).toBeDisabled();
        await deletion.check();
        await expect(apply).toBeEnabled();
        const applying = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
        await apply.click();
        const applied = await applying;
        expect(applied.ok(), await applied.text()).toBe(true);
        appliedId = (await applied.json()).id;
        expect((await read()).context.coachingHistory[0].proposalId).toBe(proposal.id);
        expect(await readDecisions()).toEqual((await read()).context.coachingHistory);
        await page.goto('/settings?tab=coaching');
        const row = page.locator('.coaching-history details').filter({ hasText: objective });
        await row.locator('summary').click();
        await row.getByRole('button', { name: 'Hide from assistants' }).click();
        await expect(row.locator('summary')).toContainText('Hidden');
        expect(JSON.stringify((await read()).context.coachingHistory)).not.toContain(objective);
        expect(JSON.stringify(await readDecisions())).not.toContain(objective);
        await row.getByRole('link', { name: 'View proposal' }).click();
        await expect(dialog).toContainText('Retain one long run');
      } finally {
        if (appliedId) await owner('undo', { id: appliedId, idempotencyKey: randomUUID() });
        await owner('revoke', { id: grant.id });
      }
    },
  );
