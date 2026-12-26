import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import { signIn } from '../support/browser-login';
import { cli } from '../support/agent-cli';
import { hillGap } from '../fixtures/phase-objectives';

for (const theme of ['light', 'dark']) {
  test('set and review an objective by keyboard · ' + theme, async ({ page, baseURL }, info) => {
    await signIn(page, theme);
    const year = 2083 + (theme === 'dark' ? 1 : 0) + (info.project.name === 'mobile' ? 2 : 0);
    const startDate = year + '-01-04',
      endDate = year + '-01-31',
      plan = randomUUID(),
      phaseId = randomUUID();
    const owner = async (path: string, data: unknown) => {
      const r = await page.request.post('/api/plugins/' + path, {
        headers: { Origin: baseURL! },
        data,
      });
      expect(r.ok(), await r.text()).toBe(true);
      return r.json();
    };
    const mutate = (...commands: unknown[]) =>
      owner('training/mutate', { commands, idempotencyKey: randomUUID() });
    const setup = await mutate(
      { action: 'plan.create', values: { id: plan, title: 'Winter trail preparation', startDate } },
      {
        action: 'period.create',
        values: { id: phaseId, startDate, endDate, name: 'Hill endurance', role: 'build' },
      },
    );
    const { token, grant } = await owner('agent-bridge/grant', {
      label: 'Trail coaching',
      version: 2,
      history:
        theme === 'dark'
          ? { from: '2025-12-15', to: '2025-12-21', categories: ['training'], weekStartsOn: 1 }
          : null,
      planning: { from: startDate, to: endDate, objectives: { read: true, propose: true } },
    });
    const dir = await mkdtemp(join(tmpdir(), 'phase-objective-'));
    const path = '/plans?focus=' + plan + '&tab=phases&phase=' + phaseId;
    try {
      await page.goto(path);
      const add = page.getByRole('button', { name: 'Add objective' });
      await add.press('Enter');
      const form = page.getByRole('dialog', { name: 'Add objective' });
      await form.getByLabel('Objective', { exact: true }).fill(hillGap.title);
      await form.getByLabel('Baseline').fill('12');
      await form.getByRole('spinbutton', { name: 'Target' }).fill('10');
      await form.getByLabel('Test protocol').fill(hillGap.method);
      await form.getByLabel('Why this objective').fill(hillGap.rationale);
      await form.getByRole('button', { name: 'Save objective' }).press('Enter');
      await expect(form).toBeHidden();
      const summary = page.locator('.phase-objective > summary').first();
      await summary.press('Enter');
      await expect(page.locator('.objective-values')).toContainText('≤10%');
      const config = join(dir, 'agent.json'),
        file = join(dir, 'request.json'),
        out = join(dir, 'response.json');
      await writeFile(config, JSON.stringify({ token, url: baseURL }), { mode: 0o600 });
      async function run(body: unknown, ...args: string[]) {
        await writeFile(file, JSON.stringify(body));
        const op = await cli(baseURL!, config, [...args, '--file', file, '--out', out]);
        expect(await op.done, op.output()).toBe(0);
        return JSON.parse(await readFile(out, 'utf8'));
      }
      const { objectives, phaseRevision, contextDigest } = await run({ phaseId }, 'objectives');
      const { id, revision } = objectives[0].objective;
      // Preserve the planning-only path in light mode. With history, bind the same
      // read to weekly advice without replacing the objective proposal digest.
      if (theme === 'dark') {
        const objective = {
          phaseId,
          phaseRevision,
          objectiveId: id,
          objectiveRevision: revision,
          sourceRevision: null,
          contextDigest,
        };
        const week = await run(
          { week: '2025-12-16', planningWeek: endDate, objective },
          'weekly-review',
        );
        expect(week.basis.objective).toMatchObject({
          title: hillGap.title,
          reviewDate: endDate,
          ownerPath: path,
        });
        expect(week.weeklyEvidence.query.objective).toEqual(objective);
      }
      const proposal = {
        summary: 'Tighten the hill repeat target from 10% to 8%. Repeat the test on 31 Jan.',
        contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'objective.revise',
            phaseId,
            id,
            expectedPhaseRevision: phaseRevision,
            contextDigest,
            expectedRevision: revision,
            values: { ...hillGap, startDate, reviewFrom: endDate, reviewDate: endDate },
          },
        ],
      };
      await run(proposal, 'propose', '--check');
      const { ownerPath } = await run(proposal, 'propose');
      await page.goto(ownerPath);
      const review = page.getByRole('dialog', { name: 'Review proposed changes' });
      const diff = review.locator('.proposal-objective');
      await expect(diff).toContainText('−4 percentage points');
      await expect(diff).toContainText('Before · ≤10%');
      await expect(diff).toContainText('After · ≤8%');
      await review.getByRole('checkbox', { name: /I have reviewed this objective/ }).press('Space');
      const applying = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
      await review.getByRole('button', { name: /Apply 1 change/ }).press('Enter');
      const result = await applying;
      expect(result.ok(), await result.text()).toBe(true);
      await page.goto(path);
      await summary.press('Space');
      await expect(page.locator('.objective-values')).toContainText('≤8%');
      await expect(page.locator('.phase-objective')).toContainText('−4 percentage points');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.getByRole('button', { name: 'Revise', exact: true }).press('Enter');
      const edit = page.getByRole('dialog', { name: 'Revise objective' });
      await edit.getByLabel('Review method').selectOption('qualitative');
      await edit.getByLabel('What to look for').fill('Even effort through the last climb');
      await edit.getByRole('button', { name: 'Save objective' }).press('Enter');
      await expect(edit).toBeHidden();
      await expect(page.locator('.objective-values')).toContainText('Even effort');
      await page.getByRole('button', { name: 'Retire', exact: true }).press('Enter');
      await page.getByRole('alertdialog').getByRole('button', { name: 'Retire' }).click();
      await expect(add).toBeVisible();
    } finally {
      await rm(dir, { recursive: true, force: true });
      await owner('agent-bridge/revoke', { id: grant.id });
      const current = await owner('training/objectives', { phaseId });
      const active = current.objectives.find(
        (r: { objective: { status: string } }) => r.objective.status === 'active',
      )?.objective;
      if (active)
        await mutate({
          action: 'objective.retire',
          phaseId,
          id: active.id,
          expectedRevision: active.revision,
          expectedPhaseRevision: current.phaseRevision,
          contextDigest: current.contextDigest,
        });
      await owner('training/undo', { id: setup.id, idempotencyKey: randomUUID() });
    }
  });
}
