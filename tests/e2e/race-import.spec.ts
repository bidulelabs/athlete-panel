import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';
import { test, expect, type Page } from '@playwright/test';
import { signIn } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

for (const theme of ['light', 'dark', 'restricted'] as const) {
  test(
    'season import through standalone CLI and owner review · ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme === 'dark' ? 'dark' : 'light');
      await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
      const agent = await standaloneAgent(baseURL!);
      const pairing = agent.invoke('connect', '--no-open', '--label', 'Season audit');
      const btn = (name: string) => page.getByRole('button', { name, exact: true });
      const box = (name: string) => page.getByRole('checkbox', { name, exact: true });
      const shot = (view: string) =>
        page.screenshot({
          path:
            '.runtime/browser/race-import-' + info.project.name + '-' + theme + '-' + view + '.png',
          animations: 'disabled',
        });
      let connected = false;
      try {
        await expect.poll(pairing.output).toContain('Approval code:');
        await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]!);
        await page.getByText('Customize permissions', { exact: true }).click();
        await page.getByText('Shared data', { exact: true }).click();
        await page.getByLabel('First race date', { exact: true }).fill('2004-01-01');
        const manage = box('Manage past races');
        await manage.uncheck();
        const status = page.getByRole('checkbox', { name: /Share race proposal status/ });
        await expect(status).toBeChecked();
        if (theme === 'restricted') await status.uncheck();
        else {
          await manage.check();
          await page
            .getByLabel('First date for new past races', { exact: true })
            .fill('2005-01-01');
        }
        await btn('Connect assistant').click();
        expect(await pairing.done, pairing.output()).toBe(0);
        connected = true;
        const yr = 2006 + Number(theme === 'dark') + 2 * Number(info.project.name === 'mobile');
        const totals = { starters: 100, finishers: 90, dnfs: 20 };
        const rows = Array.from({ length: 11 }, (_, i) => {
          const ref = randomUUID();
          const date = yr + '-' + String(i + 1).padStart(2, '0') + '-07';
          return {
            ref,
            create: { draftRef: ref, title: 'River series ' + (i + 1), date, raceType: 'road' },
            evidence: 'Owner verified this start.',
            ...(i === 0 && {
              result: {
                source: 'owner',
                values: { ...totals, outcome: 'finished', officialSeconds: 3590, overallRank: 12 },
              },
            }),
          };
        });
        const file = async (data: unknown) =>
          writeFile(join(agent.home, 'import.json'), JSON.stringify(data));
        const invoke = async (action: string, data: unknown) => {
          await file(data);
          return JSON.parse(await agent.success(action, '--file', 'import.json'));
        };
        if (theme === 'restricted') {
          for (const [operation, data] of [
            ['race-import-check', { rows }],
            [
              'race-import',
              {
                rows,
                contextDigest: '0'.repeat(64),
                summary: 'Review these races',
                idempotencyKey: randomUUID(),
              },
            ],
            ['race-import-status', { proposalId: randomUUID() }],
          ] as const) {
            await file(data);
            const denied = agent.invoke(operation, '--file', 'import.json');
            expect(await denied.done).not.toBe(0);
            expect(denied.output()).toMatch(/forbidden|creation|proposal status/);
          }
          return;
        }
        const check = await invoke('race-import-check', { rows });
        expect(check.counts.creations).toBe(11);
        const message =
          'Finishers plus DNFs differ from starters. Verify the reported populations.';
        expect(check.rows[0].discrepancies).toEqual([message]);
        const earlier = rows.slice(0, 10).map((r, i) =>
          i === 0
            ? {
                ...r,
                result: {
                  source: 'owner',
                  values: {
                    ...totals,
                    outcome: 'finished',
                    officialSeconds: 3650,
                    overallRank: 14,
                  },
                },
              }
            : r,
        );
        const firstCheck = await invoke('race-import-check', { rows: earlier });
        const prior = await invoke('race-import', {
          rows: earlier,
          contextDigest: firstCheck.contextDigest,
          summary: 'Check the first ten races.',
          title: 'River draft',
          idempotencyKey: randomUUID(),
        });
        const input = {
          replaces: [prior.id],
          rows,
          contextDigest: check.contextDigest,
          summary: 'Review the recorded starts and the opening result.',
          title: 'River series',
          idempotencyKey: randomUUID(),
        };
        const draft = await invoke('race-import', input);
        expect(await invoke('race-import', input)).toEqual(draft);
        const read = async (page = 1) =>
          invoke('race-import-status', { proposalId: draft.id, page });
        expect(await read()).toMatchObject({ status: 'pending', nextPage: 2 });
        await page.goto('/agent');
        await page
          .getByRole('button', { name: /Compare with previous.*River series/ })
          .first()
          .click();
        const comparison = page.getByRole('dialog', { name: 'Compare with previous' });
        await expect(comparison).toContainText('Differences · 2');
        await expect(comparison).toContainText('Added · River series 11');
        await comparison
          .locator('summary')
          .filter({ hasText: 'Changed · River series 1' })
          .press('Enter');
        await expect(comparison.getByText('1:00:50 → 0:59:50')).toBeVisible();
        await expect(comparison.getByText('14 → 12')).toBeVisible();
        expect(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await shot('comparison');
        await page.keyboard.press('Escape');
        await expect(comparison).toHaveCount(0);
        const modal = page.getByRole('dialog', { name: 'Review race import' });
        let unlock!: () => void;
        const hold = new Promise<void>((resolve) => {
          unlock = resolve;
        });
        await page.route(
          '**/api/plugins/agent-bridge/import-inspect',
          async (route) => {
            await hold;
            await route.continue();
          },
          { times: 1 },
        );
        await page.goto(draft.ownerPath);
        await expect(modal).toContainText('Checking race evidence');
        await shot('loading');
        unlock();
        await expect(modal).toContainText('11 of 11 selected');
        await btn('Clear selection').press('Enter');
        await expect(modal).toContainText('No races selected');
        await shot('empty');
        await btn('Select ready races on all pages').press('Enter');
        const preview = btn('Preview selected changes');
        await expect(preview).toBeDisabled();
        const consent = box('Confirm official facts for River series 1');
        await expect(consent).not.toBeChecked();
        await btn('Check 1 selected race').press('Enter');
        await expect(consent).toBeFocused();
        const warning = modal.getByText(message);
        await expect(warning).toBeVisible();
        await consent.press('Space');
        await btn('Next').press('Enter');
        await box('Include River series 11').press('Space');
        await expect(modal).toContainText('10 of 11 selected');
        await btn('Previous').press('Enter');
        await expect(modal).toContainText('Page 1 of 2');
        await expect(preview).toBeEnabled();
        await modal.locator('summary').first().press('Enter');
        await expect(consent).toBeChecked();
        await page.route(
          '**/api/plugins/agent-bridge/import-preview',
          (route) =>
            route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                error: { code: 'stale_context', message: 'Evidence changed. Refresh and preview.' },
              }),
            }),
          { times: 1 },
        );
        await preview.press('Enter');
        await expect(btn('Refresh evidence')).toBeVisible();
        await shot('retry');
        let resume!: () => void;
        const refreshing = new Promise<void>((resolve) => {
          resume = resolve;
        });
        await page.route(
          '**/api/plugins/agent-bridge/import-inspect',
          async (route) => {
            await refreshing;
            await route.continue();
          },
          { times: 1 },
        );
        await btn('Refresh evidence').click();
        await expect(btn('Checking races…')).toBeDisabled();
        resume();
        await expect(modal).toContainText('Evidence refreshed.');
        await expect(preview).toBeEnabled();
        await modal.locator('summary').first().press('Enter');
        await expect(consent).toBeChecked();
        await preview.click();
        await expect(modal).toContainText('Confirm 10 selected races');
        await btn('Edit selection').click();
        await expect(btn('Approve selected changes')).toHaveCount(0);
        await preview.click();
        await expect(modal).toContainText('Confirm 10 selected races');
        await expect(modal.getByRole('checkbox')).toHaveCount(0);
        expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(await modal.locator('.import-review').evaluate((el) => el.scrollTop)).toBe(0);
        await shot('preview');
        await expect(warning).toBeVisible();
        await btn('Approve selected changes').press('Enter');
        await expect(btn('Undo proposal')).toBeVisible();
        await expect(btn('View race decisions')).toBeVisible();
        await btn('View race decisions').click();
        await expect(modal).toContainText('Race import · applied');
        await shot('receipt');
        await modal.locator('summary').first().press('Enter');
        await expect(warning).toBeVisible();
        await expect.poll(async () => (await read()).status).toBe('applied');
        expect((await read(2)).rows).toEqual([{ ref: rows[10]!.ref, decision: 'skipped' }]);

        // Keep one genuine duplicate as an unresolved row in a new receipt.
        const corrected = [
          {
            ref: randomUUID(),
            raceId: (await read()).rows[0].raceId,
            evidence: 'Corrected totals',
            result: { source: 'owner', values: { dnfs: 10 } },
          },
          rows[1],
        ];
        const next = await invoke('race-import-check', { rows: corrected });
        expect(next.rows[1].identity).toBe('blocked');
        const correction = await invoke('race-import', {
          rows: corrected,
          contextDigest: next.contextDigest,
          summary: 'Check corrected finish totals.',
          title: 'Corrections',
          idempotencyKey: randomUUID(),
        });
        await page.goto(correction.ownerPath);
        await box('Include River series 1').press('Space');
        const resolve = modal.getByLabel('Resolve DNFs for River series 1');
        await resolve.selectOption('keep');
        await expect(warning).toBeVisible();
        await resolve.selectOption('use');
        await expect(warning).toHaveCount(0);
        await box('Confirm identity for River series 1').press('Space');
        await consent.press('Space');
        await preview.click();
        await expect(modal).toContainText('Confirm 1 selected race');
        await expect(warning).toHaveCount(0);
        let attempts = 0;
        if (theme === 'dark')
          await page.route('**/agent-bridge/import-apply', async (route) => {
            attempts++;
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            await route.fulfill(
              info.project.name === 'desktop'
                ? { status: 504, json: { error: 'Gateway timeout' } }
                : { status: 502, body: 'Bad gateway' },
            );
          });
        await btn('Approve selected changes').click();
        if (theme !== 'dark') await btn('View race decisions').click();
        await expect(modal).toContainText('Race import · applied');
        if (theme === 'dark') expect(attempts).toBe(1);
        await expect(warning).toHaveCount(0);
        const blocked = modal.locator('summary').filter({ hasText: 'River series 2' });
        await blocked.press('Enter');
        const recovery = modal.getByRole('link', { name: /Check River series 2 in Races/ });
        await expect(recovery).toBeVisible();
        await page.route('**/api/workspace?*', async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          body.plugins = body.plugins.map((p: { id: string }) =>
            p.id === 'race-analysis' ? { ...p, enabled: false } : p,
          );
          await route.fulfill({ response, json: body });
        });
        await page.goto(correction.ownerPath);
        await expect(modal).toContainText('Race import · applied');
        await blocked.press('Enter');
        await expect(modal.getByText(/Correct this source or use the existing race/)).toBeVisible();
        await expect(recovery).toHaveCount(0);
      } finally {
        if (connected) await agent.success('disconnect');
        else pairing.child.kill();
        await agent.dispose();
      }
    },
  );
}

async function seasonConnection(page: Page, origin: string) {
  const post =
    (path: string, headers: Record<string, string>) => async (operation: string, data: unknown) => {
      const response = await page.request.post(path + operation, { headers, data });
      expect(response.ok(), operation).toBe(true);
      return response.json();
    };
  const owner = post('/api/plugins/agent-bridge/', { Origin: origin });
  const period = { from: '2010-01-01', to: '2011-12-31' };
  const { grant, token } = await owner('grant', {
    version: 2,
    label: 'Season receipt',
    planning: null,
    raceProposalStatus: true,
    history: {
      ...period,
      weekStartsOn: 1,
      includeNotes: false,
      categories: ['activities'],
      raceMatching: { raceIds: 'all', propose: true, importRoutes: false },
      raceHistory: { ...period, read: true, raceIds: 'all', managePastRaces: period },
    },
  });
  const agent = post('/api/agent/', { Authorization: 'Bearer ' + token });
  return { owner, agent, grant };
}

for (const reply of ['missing receipt', 'wrong proposal', 'wrong selection'] as const) {
  test(
    'season import checks the saved decision after a 200 with ' + reply,
    async ({ page, baseURL }, info) => {
      await signIn(page, 'dark');
      const { owner, agent, grant } = await seasonConnection(page, baseURL!);
      let changeId: string | undefined;
      try {
        const year = info.project.name === 'desktop' ? '2010' : '2011';
        const rows = ['Hillside', 'Riverbank'].map((title, i) => {
          const ref = randomUUID();
          const date = year + '-06-0' + (i + 1);
          return {
            ref,
            create: { draftRef: ref, title, date, raceType: 'road' },
            evidence: 'Owner verified this start.',
          };
        });
        const { contextDigest } = await agent('race-import-check', { rows });
        const draft = await agent('race-import', {
          rows,
          contextDigest,
          title: 'Selected races',
          summary: 'Two confirmed starts for the season',
          idempotencyKey: randomUUID(),
        });
        await page.goto(draft.ownerPath);
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('checkbox', { name: 'Include Riverbank' }).uncheck();
        const preview = page.waitForResponse('**/agent-bridge/import-preview');
        await dialog.getByRole('button', { name: 'Preview selected changes' }).press('Enter');
        const receipt = await (await preview).json();
        await expect(dialog).toContainText('Confirm 1 selected race');
        let attempts = 0;
        const reads: unknown[] = [];
        await page.route('**/agent-bridge/details', (route) => {
          reads.push(route.request().postDataJSON());
          return route.continue();
        });
        await page.route('**/agent-bridge/import-apply', async (route) => {
          attempts++;
          if (reply === 'missing receipt') {
            const saved = await route.fetch();
            expect(saved.ok()).toBe(true);
            changeId = (await saved.json()).id;
            return route.fulfill({ status: 200, json: {} });
          }
          const proposalId = reply === 'wrong proposal' ? randomUUID() : draft.id;
          if (reply === 'wrong selection') receipt.version = '0'.repeat(64);
          return route.fulfill({ status: 200, json: { id: randomUUID(), proposalId, receipt } });
        });
        await dialog.getByRole('button', { name: 'Approve selected changes' }).press('Enter');
        if (reply === 'missing receipt') {
          await expect(dialog).toContainText('Race import · applied');
          await expect(dialog.locator('summary').filter({ hasText: 'Hillside' })).toContainText(
            'Saved',
          );
          await expect(dialog.locator('summary').filter({ hasText: 'Riverbank' })).toContainText(
            'Skipped',
          );
          await expect(dialog).not.toContainText(/Blocked|Could not confirm|Refresh evidence/);
        } else {
          await expect(dialog).toContainText('still pending');
          await expect(dialog.getByRole('button', { name: 'Reload saved data' })).toBeEnabled();
        }
        expect(reads).toEqual([{ id: draft.id }]);
        expect(attempts).toBe(1);
        await expect(dialog.getByRole('button', { name: 'Approve selected changes' })).toHaveCount(
          0,
        );
        await expect(page.getByRole('region', { name: 'Proposal result' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Undo proposal' })).toHaveCount(0);
      } finally {
        if (changeId) await owner('undo', { id: changeId, idempotencyKey: randomUUID() });
        await owner('revoke', { id: grant.id });
      }
    },
  );
}
