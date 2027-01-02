import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { signIn } from '../support/browser-login';
import { cli } from '../support/agent-cli';
import { pairBrowser } from './pair-agent';

for (const theme of ['light', 'dark']) {
  test(
    'track, inspect and repeat a benchmark by keyboard · ' + theme,
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      const id = randomUUID(),
        date = '2025-08-05';
      const owner = async (path: string, data: unknown) => {
        const response = await page.request.post('/api/plugins/' + path, {
          headers: { Origin: baseURL! },
          data,
        });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
      };
      await owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.create',
            values: {
              id,
              title: 'Repeat a steady power test',
              sport: 'cycling',
              schedule: { kind: 'independent', date },
            },
          },
        ],
      });
      await page.goto('/calendar?date=' + date + '&workout=' + id);
      const dialog = page.getByRole('dialog', { name: 'Edit workout' });
      const inspector = page.locator('.inspector');
      const more = inspector.getByRole('button', { name: 'More actions' });
      await more.press('Enter');
      const actions = page.getByRole('dialog', { name: 'More actions' });
      await expect(actions.locator('.benchmark-history')).toHaveCount(0);
      await actions.getByRole('button', { name: 'Edit workout', exact: true }).press('Enter');
      const toggle = dialog.getByRole('switch', { name: 'Track as benchmark', exact: true });
      await expect(toggle).not.toBeChecked();
      await toggle.press('Space');
      await expect(toggle).toBeChecked();
      await dialog
        .getByRole('combobox', { name: 'Benchmark', exact: true })
        .selectOption('averagePower');
      await dialog.getByLabel('Benchmark name').fill('Cycling ' + id.slice(0, 8));
      await expect(dialog.getByRole('combobox', { name: 'Effort duration' })).toHaveValue('1200');
      await dialog.getByRole('button', { name: 'Save workout' }).press('Enter');
      await expect(dialog).toBeHidden();
      await expect(actions).toBeHidden();
      await expect(more).toBeFocused();
      await page.keyboard.press('Enter');
      const history = actions.locator('.benchmark-history');
      await expect(history).toContainText('No eligible result yet');
      await history.locator('summary').press('Enter');
      await expect(history.locator('.benchmark-row')).toContainText('Awaiting completion');
      await history.getByRole('button', { name: 'Repeat benchmark' }).press('Enter');
      await history.getByLabel('Repeat on').fill('2096-08-06');
      const saved = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
      await history.getByRole('button', { name: 'Schedule test' }).press('Enter');
      const audit = await (await saved).json();
      expect(audit.changes.map((c: { entity: string }) => c.entity).sort()).toEqual([
        'benchmark',
        'workout',
      ]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await owner('training/undo', { id: audit.id, idempotencyKey: randomUUID() });
      const { token, grant } = await pairBrowser(page, { label: 'Test comparison' });
      const dir = await mkdtemp(join(tmpdir(), 'benchmark-cli-'));
      try {
        const config = join(dir, 'agent.json'),
          file = join(dir, 'read.json');
        await writeFile(config, JSON.stringify({ token, url: baseURL }), { mode: 0o600 });
        await writeFile(
          file,
          JSON.stringify({
            benchmarkId: audit.changes.find((c: { entity: string }) => c.entity === 'benchmark').id,
          }),
        );
        const out = join(dir, 'results.json');
        const read = await cli(baseURL!, config, ['benchmarks', '--file', file, '--out', out]);
        expect(await read.done, read.output()).toBe(0);
        const { results, contextDigest, definitions } = JSON.parse(await readFile(out, 'utf8'));
        expect(results.attempts).toEqual([]);
        const proposal = {
          contextDigest,
          idempotencyKey: randomUUID(),
          summary: 'Repeat the 20-minute test on 7 August.',
          commands: [
            {
              action: 'benchmark.schedule',
              id: definitions[0].id,
              expectedRevision: definitions[0].revision,
              tests: [{ date: '2096-08-07', attemptId: randomUUID(), workoutId: randomUUID() }],
            },
          ],
        };
        await writeFile(file, JSON.stringify(proposal));
        for (const flags of [['--check'], []]) {
          const submit = await cli(baseURL!, config, [
            'propose',
            ...flags,
            '--file',
            file,
            '--out',
            out,
          ]);
          expect(await submit.done, submit.output()).toBe(0);
        }
        const { ownerPath } = JSON.parse(await readFile(out, 'utf8'));
        await page.goto(ownerPath);
        const review = page.getByRole('dialog', { name: 'Review proposed changes' });
        await expect(review.locator('[aria-label="Benchmark evidence"]')).toContainText(
          'Schedule tests on 2096-08-07',
        );
        await review.getByRole('checkbox', { name: /I have reviewed all/ }).press('Space');
        const applying = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
        await review.getByRole('button', { name: /Apply all/ }).press('Enter');
        const result = await applying;
        expect(result.ok(), await result.text()).toBe(true);
        await owner('training/undo', {
          id: (await result.json()).id,
          idempotencyKey: randomUUID(),
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
        await owner('agent-bridge/revoke', { id: grant.id });
      }
    },
  );
}
