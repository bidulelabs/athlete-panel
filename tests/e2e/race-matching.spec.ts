import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { standaloneAgent } from '../support/agent-cli';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import postgres from 'postgres';
import { syntheticGpx } from '../fixtures/race-analysis';
import { isolatedDatabaseUrl } from '../support/test-database';
import { signIn, ownerCommand, uploadCourse } from './race-helpers';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());

for (const theme of ['light', 'dark']) {
  test('match GPX and approve an agent unlink in ' + theme, async ({ page, baseURL }, info) => {
    await signIn(page, theme);
    const id = randomUUID(),
      title = 'Recorded race ' + id.slice(0, 8);
    const date = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, date, title, kind: 'race' },
    });
    await page.goto('/races?race=' + id);
    await uploadCourse(page, syntheticGpx({ km: 15 }));
    await page.getByRole('button', { name: 'Find matching activities' }).click();
    const modal = page.getByRole('dialog');
    await page.route(
      '**/api/plugins/race-analysis/match-candidates',
      (route) => route.fulfill({ status: 503, json: { message: 'Try again' } }),
      { times: 1 },
    );
    const find = modal.getByRole('button', { name: 'Find recordings' });
    await find.click();
    await expect(modal.getByRole('alert')).toBeVisible();
    await find.click();
    await modal.getByRole('radio', { name: 'GPX without a watch activity' }).focus();
    await page.keyboard.press('Space');
    await modal.getByLabel('Recorded GPX file').setInputFiles({
      name: 'synthetic.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from(syntheticGpx({ km: 12, count: 125 })),
    });
    await expect
      .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await modal.getByRole('button', { name: 'Review changes (1)' }).click();
    await page.screenshot({
      path: '.runtime/browser/race-matching-' + info.project.name + '-' + theme + '.png',
    });
    await modal.getByRole('button', { name: 'Confirm changes' }).click();
    await expect(modal).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: 'View recorded route' }).click();
    await expect(page.getByRole('button', { name: 'Hide recorded route' })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.body.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);

    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
    const agent = await standaloneAgent(baseURL!);
    const pairing = agent.invoke(
      'connect',
      '--no-open',
      '--label',
      'Synthetic recording assistant',
    );
    let connected = false;
    try {
      await expect.poll(pairing.output).toContain('Approval code:');
      await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
      await page.getByRole('radio', { name: /^Analyse/ }).check();
      await page.getByText('Customize permissions', { exact: true }).click();
      await page.getByText('Shared data', { exact: true }).click();
      const access = page.getByRole('group', { name: 'Match past races' });
      await access.getByRole('checkbox', { name: title }).check();
      await access.getByRole('checkbox', { name: /Allow link/ }).check();
      await expect(
        access.getByRole('checkbox', { name: /Allow recorded route/ }),
      ).not.toBeChecked();
      await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
      expect(await pairing.done).toBe(0);
      connected = true;
      expect(pairing.output()).toContain('race-matches');
      await expect(page.locator('.permission-receipt')).toContainText(title);
      const matches = JSON.parse(await agent.success('race-matches'));
      expect(matches.capabilities).toMatchObject({ propose: true, importRoutes: false });
      expect(matches.races).toHaveLength(1);
      const { expectedRaceRevision, expectedLinkRevision, matchDigest } = matches.races[0];
      const { contextDigest } = matches;
      const summary = 'Unlink GPX for ' + title;
      await writeFile(
        join(agent.home, 'links.json'),
        JSON.stringify({
          contextDigest,
          summary,
          idempotencyKey: randomUUID(),
          commands: [
            {
              action: 'raceLink.set',
              operation: 'unlink',
              raceId: id,
              matchDigest,
              expectedRaceRevision,
              expectedLinkRevision,
              expectedActivityRevision: null,
              activityId: null,
              route: 'none',
            },
          ],
        }),
      );
      await agent.success('propose', '--check', '--file', 'links.json');
      const proposal = JSON.parse(await agent.success('propose', '--file', 'links.json'));
      await page.goto('/agent');
      await page
        .locator('.proposal-row')
        .filter({ hasText: summary })
        .getByRole('button', { name: /^Review / })
        .click();
      const changes = modal.getByRole('region', { name: 'Race recording changes' });
      await expect(changes).toContainText('Uploaded GPX');
      await expect(changes).toContainText('Unlinked');
      await expect
        .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: '.runtime/browser/race-agent-' + info.project.name + '-' + theme + '.png',
      });
      const apply = modal.getByRole('button', { name: 'Apply change' });
      await expect(apply).toBeDisabled();
      await modal.getByRole('checkbox').check();
      const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
      await apply.click();
      const applied = await application;
      expect(applied.ok(), await applied.text()).toBe(true);
      expect(JSON.parse(await agent.success('race-matches')).decisions).toContainEqual({
        id: proposal.id,
        status: 'applied',
      });
      await page.goto('/races?race=' + id);
      await page.getByRole('tab', { name: 'Course', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Replace GPX', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'View recorded route' })).toHaveCount(0);
    } finally {
      if (connected) await agent.success('disconnect');
      else pairing.child.kill();
      await agent.dispose();
    }
  });
}
