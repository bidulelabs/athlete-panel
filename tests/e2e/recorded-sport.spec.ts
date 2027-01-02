import { openRecordActions } from './record-details';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { recordedRuns } from '../fixtures/recorded-sport';
import { signIn } from '../support/browser-login';
import { isolatedDatabaseUrl } from '../support/test-database';
import { ownerCommand } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test(
    'correct a recorded sport in Calendar and Training plans in ' + theme,
    async ({ page, baseURL }) => {
      await signIn(page, theme);
      const {
        activity,
        commands,
        link,
        manual,
        week: performedDate,
        partial,
        pending,
        planId,
        reason,
      } = recordedRuns(() => randomUUID());
      const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
      try {
        await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${activity.id},1,${sql.json(activity)})`;
      } finally {
        await sql.end();
      }
      const created = await page.request.post('/api/plugins/training/mutate', {
        headers: { Origin: baseURL! },
        data: { idempotencyKey: randomUUID(), commands: [...commands, link] },
      });
      expect(created.ok(), await created.text()).toBe(true);

      const inspector = page.locator('.inspector');
      const correct = page.getByRole('button', { name: 'Correct sport' });
      const editor = page.getByRole('dialog', { name: 'Correct workout sport' });
      const group = editor.getByRole('combobox', { name: 'Sport group', exact: true });
      const subgroup = editor.getByRole('combobox', { name: 'Sport subgroup', exact: true });
      const save = editor.getByRole('button', { name: 'Save sport' });
      const receipt = inspector.locator('.completion-receipt');
      await page.goto('/calendar?date=2026-10-08&workout=' + partial);
      const actions = await openRecordActions(page);
      await correct.press('Enter');
      await expect(group).toHaveValue('running');
      await expect(subgroup).toHaveValue('trail_running');
      await expect(save).toBeDisabled();
      await expect(editor).toContainText(reason);
      await expect(editor).toContainText('42m');
      await expect(editor).toContainText('Repeat 4 times');
      await group.selectOption('cycling');
      await expect(editor.getByRole('alert')).toContainText('does not match the recording');
      await expect(save).toBeDisabled();
      await expect(save).toBeInViewport({ ratio: 1 });

      await editor.getByRole('button', { name: 'Cancel' }).click();
      await expect(editor).toBeHidden();
      await expect(inspector).toContainText('Trail running');
      await correct.click();
      await subgroup.selectOption('track_running');
      await expect(save).toBeEnabled();
      await expect(editor.getByRole('alert')).toHaveCount(0);
      await expect(editor).toContainText(
        'Garmin recording still counts as Running · Trail running',
      );
      await expect(save).toBeInViewport({ ratio: 1 });
      expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await save.click();
      await expect(receipt).toHaveText('Sport saved · Running · Track running');
      await expect(actions).toBeHidden();
      await expect(inspector.locator('.record-id')).toContainText('Track running');
      for (const text of ['Partial', 'Linked manually', reason, '42 min'])
        await expect(inspector).toContainText(text);
      await expect(inspector.getByRole('button', { name: /Garmin Linked manually/ })).toBeVisible();
      await expect(inspector.getByText('Back before lunch.', { exact: true })).toBeVisible();
      await inspector.getByRole('button', { name: 'Undo', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
      await expect(receipt).toHaveText('Change undone');
      await expect(inspector).toContainText('Trail running');
      await expect(inspector).toContainText(reason);

      await page.goto('/plans?plan=' + planId);
      const week = page.getByRole('button', { name: 'Week 1', exact: true });
      await expect(week).toBeVisible();
      if ((await week.getAttribute('aria-expanded')) === 'false') await week.click();
      await page.getByRole('button', { name: 'Open Riverside easy run' }).click();
      await openRecordActions(page);
      await correct.click();
      await expect(editor).toContainText('Planned and recorded totals both follow the new sport');
      await subgroup.selectOption('');
      // Another owner session logs a different effort while this correction is open.
      await ownerCommand(page, baseURL!, {
        action: 'workout.complete',
        id: manual,
        expectedRevision: 1,
        values: { status: 'completed', performedDate, rpe: 6 },
      });
      await save.click();
      await editor.getByRole('button', { name: 'Reload saved data' }).click();
      await expect(editor).toContainText('RPE 6/10');
      await expect(save).toBeDisabled();
      await editor.getByRole('button', { name: 'Keep editing with this version' }).click();
      await expect(subgroup).toHaveValue('');
      await save.click();
      await expect(receipt).toHaveText('Sport saved · Running');
      await expect(actions).toBeHidden();
      await expect(inspector.getByText('Felt relaxed.', { exact: true })).toBeVisible();
      for (const text of ['Completed', 'Logged manually', '45 min'])
        await expect(inspector).toContainText(text);

      await page.goto('/calendar?date=2026-10-14&workout=' + pending);
      await expect(inspector.getByRole('button', { name: 'Log workout' })).toBeEnabled();
      await openRecordActions(page);
      await expect(correct).toHaveCount(0);
    },
  );
}
