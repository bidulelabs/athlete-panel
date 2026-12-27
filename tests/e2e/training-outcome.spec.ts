import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { block } from '../fixtures/training-outcome';
import { signIn } from '../support/browser-login';
import { cli } from '../support/agent-cli';

for (const theme of ['light', 'dark']) {
  test(
    'review objective evidence and log a follow-up by keyboard · ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 350, height: 800 });
      const year = 2010 + (theme === 'dark' ? 1 : 0) + (info.project.name === 'mobile' ? 2 : 0);
      const { setup, plan, create, query, answer, workouts, values } = block(year);
      const { phaseId } = query;
      const owner = async (path: string, data: unknown) => {
        const response = await page.request.post('/api/plugins/' + path, {
          headers: { Origin: baseURL! },
          data,
        });
        expect(response.ok(), await response.text()).toBe(true);
        return response.json();
      };
      const mutate = (...commands: unknown[]) =>
        owner('training/mutate', { commands, idempotencyKey: randomUUID() });
      const initial = await mutate(...setup);
      const linked = theme === 'dark';
      const pageData = await owner('training/objectives', {
        phaseId,
        ...(linked && { candidate: { workoutId: workouts.get(21), feedback: false } }),
      });
      const source = pageData.candidate ?? null;
      const objective = await mutate(create(pageData, { ...values, source }));
      const skipped = await mutate(answer(24, { kind: 'excluded', reason: 'Skipped' }));
      const { token, grant } = await owner('agent-bridge/grant', {
        label: 'Outcome check',
        version: 2,
        history: {
          from: year + '-11-01',
          to: year + '-11-30',
          categories: ['training'],
          weekStartsOn: 1,
        },
        planning: {
          from: '2031-04-01',
          to: '2031-04-07',
          objectives: { read: true, propose: false, outcomes: true },
        },
      });
      const dir = await mkdtemp(join(tmpdir(), 'outcome-'));
      let audit: string | undefined;
      try {
        await page.goto('/plans?focus=' + plan + '&tab=phases&phase=' + phaseId);
        const summary = page.locator('.phase-objective > summary').first();
        await expect(summary).toContainText('Insufficient evidence');
        await summary.press('Enter');
        const review = page.getByRole('region', { name: 'Objective outcome' });
        await expect(review).toContainText('16 of 16 workouts complete');
        await review.locator('summary').press('Enter');
        await review.getByRole('button', { name: 'Record follow-up' }).press('Enter');
        const form = page.getByRole('dialog', { name: 'Record follow-up' });
        const select = form.getByLabel('Completed workout');
        for (const day of [19, 21]) {
          const option = select.locator(`option[value="${workouts.get(day)}"]`);
          await expect(option).toHaveCount(linked ? 0 : 1);
        }
        await select.selectOption({ label: year + '-11-28 · Pine Hill repeats' });
        await form.getByLabel('Result (%)').fill('9');
        await form.getByRole('checkbox').press('Space');
        const save = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
        await form.getByRole('button', { name: 'Save follow-up' }).press('Enter');
        const response = await save;
        expect(response.ok(), await response.text()).toBe(true);
        audit = (await response.json()).id;
        await expect(summary).toContainText('Progressing');
        await expect(review).toContainText('−3 percentage points');
        await expect(review).toContainText('1 percentage point above target');
        if (!(await review.locator('.outcome-entry').first().isVisible()))
          await review.locator('summary').press('Space');
        await expect(review.locator('.outcome-entry')).toHaveCount(linked ? 3 : 2);
        expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        const config = join(dir, 'agent.json'),
          file = join(dir, 'query.json'),
          out = join(dir, 'result.json');
        await writeFile(config, JSON.stringify({ token, url: baseURL }), { mode: 0o600 });
        await writeFile(file, JSON.stringify(query));
        const op = await cli(baseURL!, config, ['training-outcome', '--file', file, '--out', out]);
        expect(await op.done, op.output()).toBe(0);
        const result = JSON.parse(await readFile(out, 'utf8'));
        expect(result).toMatchObject({
          status: 'progressing',
          actualChange: { value: -3 },
          eligible: 1,
          excluded: 1,
        });
        await review.getByRole('button', { name: 'Review retest' }).press('Enter');
        const add = page.getByRole('dialog', { name: 'Add workout' });
        await expect(add.locator('input[name=title]')).toHaveValue(
          'Narrow the gap between hill repeats',
        );
        await page.keyboard.press('Escape');
        await expect(add).toBeHidden();
      } finally {
        await rm(dir, { recursive: true, force: true });
        await owner('agent-bridge/revoke', { id: grant.id });
        for (const id of [audit, skipped.id, objective.id, initial.id])
          if (id) await owner('training/undo', { id, idempotencyKey: randomUUID() });
      }
    },
  );
}
