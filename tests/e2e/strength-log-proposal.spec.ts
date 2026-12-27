import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import type { Workout } from '@athlete-panel/contracts';
import { goToCalendarDate } from './calendar-picker';

for (const theme of ['light', 'dark']) {
  test(`review, apply and undo recorded weights in ${theme}`, async ({
    page,
    request,
    baseURL,
  }, info) => {
    const date = '2025-03-17';
    const id = randomUUID(),
      title = `Gym ${id.slice(0, 8)}`,
      summary = `Log weights for ${title}`;
    await page.addInitScript((theme) => localStorage.setItem('athlete-panel-theme', theme), theme);
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    const owner = async (path: string, data: unknown) => {
      const response = await page.request.post(`/api/plugins/${path}`, {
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
            title,
            sport: 'fitness_equipment',
            schedule: { kind: 'independent', date },
            exercises: [{ name: 'Carry', weightKg: 12 }, { name: 'Step-up' }],
          },
        },
        {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: { performedDate: date, status: 'completed' },
        },
      ],
    });
    const { token, grant } = await owner('agent-bridge/grant', {
      label: 'Synthetic strength logging',
      version: 2,
      history: null,
      planning: { from: date, to: date, allowStrengthLogs: true },
    });
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const context = await (await request.get('/api/agent/context', { headers })).json();
      const workout = (context.context.workouts as Workout[]).find((row) => row.id === id)!;
      const [carryExercise, stepExercise] = workout.exercises!;
      const proposed = await request.post('/api/agent/propose', {
        headers,
        data: {
          contextDigest: context.contextDigest,
          summary,
          idempotencyKey: randomUUID(),
          commands: [
            {
              action: 'workout.logStrengthLoads',
              id,
              expectedRevision: workout.revision,
              loads: [
                {
                  exerciseId: carryExercise!.id,
                  exerciseName: carryExercise!.name,
                  load: { weightKg: 16, equipment: '2 × 8 kg kettlebells' },
                },
                {
                  exerciseId: stepExercise!.id,
                  exerciseName: stepExercise!.name,
                  load: { weightKg: 0 },
                },
              ],
            },
          ],
        },
      });
      expect(proposed.ok(), await proposed.text()).toBe(true);
      await page.goto('/agent');
      await page
        .locator('.proposal-row')
        .filter({ hasText: summary })
        .getByRole('button', { name: /^Review .+ · / })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
      const diff = dialog.locator('.proposal-diff[data-type="workout"]');
      await diff.locator('summary').first().click();
      const carry = diff.getByRole('row').filter({ hasText: 'Weight used · Carry' });
      await expect(carry).toContainText('Unlogged');
      await expect(carry).toContainText('2 × 8 kg kettlebells');
      await expect(
        diff.getByRole('row').filter({ hasText: 'Weight used · Step-up' }),
      ).toContainText(/0 (kg|lb) added/);
      await carry.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `.runtime/sport-review/${info.project.name}-${theme}-weight-proposal.png`,
      });
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
      const applying = page.waitForResponse((response) =>
        response.url().endsWith('/agent-bridge/apply'),
      );
      await dialog.getByRole('button', { name: 'Apply 1 change' }).click();
      const applied = await applying;
      expect(applied.ok(), await applied.text()).toBe(true);
      const audit = await applied.json();
      await page.goto('/');
      await goToCalendarDate(page, date);
      await page.getByRole('button', { name: title, exact: false }).first().click();
      const exercises = page.getByRole('region', { name: 'Strength prescription' });
      await expect(exercises).toContainText('Planned load');
      await expect(exercises).toContainText('2 × 8 kg kettlebells');
      await expect(exercises).toContainText(/0 (kg|lb) added/);
      await owner('agent-bridge/undo', { id: audit.id, idempotencyKey: randomUUID() });
      const refreshed = await (await request.get('/api/agent/context', { headers })).json();
      expect(
        refreshed.context.workouts.find((w: { id: string }) => w.id === id).completion
          .strengthLoads,
      ).toBeUndefined();
    } finally {
      await owner('agent-bridge/revoke', { id: grant.id });
      // Undo restores values at a higher revision. Clean up this test's own workout.
      const result = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      const workout = (await result.json()).state.workouts.find((w: { id: string }) => w.id === id);
      if (workout)
        await owner('training/mutate', {
          idempotencyKey: randomUUID(),
          commands: [
            { action: 'workout.clearCompletion', id, expectedRevision: workout.revision },
            { action: 'workout.delete', id, expectedRevision: workout.revision },
          ],
        });
    }
  });
}
