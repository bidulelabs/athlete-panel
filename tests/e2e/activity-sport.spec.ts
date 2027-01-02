import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { WorkspaceState } from '@athlete-panel/contracts';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { goToCalendarDate } from './calendar-picker';
import { ownerCommand, signIn } from './race-helpers';
import { chooseHistoryDate } from './history-picker';

for (const theme of ['light', 'dark'] as const) {
  test(`corrects a linked hike in Activities and restores its sport from Calendar in ${theme}`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    page.setDefaultTimeout(8_000);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 650 });
    const month = (info.project.name === 'mobile' ? 3 : 1) + Number(theme === 'dark');
    const date = `2024-0${month}-18`;
    const hikeId = randomUUID(),
      tourId = randomUUID();
    const watch = appleWorkout(1, {
      uuid: randomUUID(),
      attivita: 'hiking',
      inizio: `${date}T08:00:00Z`,
      fine: `${date}T10:00:00Z`,
      durata_s: 7200,
    });
    await signIn(page, theme);
    const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
      headers: { Origin: baseURL! },
      data: {},
    });
    expect(pair.ok()).toBe(true);
    const token = (await pair.json()).token;
    const upload = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/apple-health/workouts', {
        headers: { Authorization: `Bearer ${token}` },
        data: appleBatch(data),
      });
      expect(response.status(), await response.text()).toBe(204);
    };
    const readWorkouts = async () => {
      const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      await expect(response).toBeOK();
      return ((await response.json()) as { state: WorkspaceState }).state.workouts;
    };
    try {
      for (const values of [
        { id: hikeId, title: 'Approach hike', sport: 'hiking', exercises: [{ name: 'Step-up' }] },
        {
          id: tourId,
          title: 'Planned ski tour',
          sport: 'winter_sports',
          sportSubgroup: 'backcountry_skiing',
        },
      ])
        await ownerCommand(page, baseURL!, {
          action: 'workout.create',
          values: { ...values, schedule: { kind: 'independent', date } },
        });
      await upload({ allenamenti: [watch] });
      const linkedHike = (await readWorkouts()).find((workout) => workout.id === hikeId)!;
      await ownerCommand(page, baseURL!, {
        action: 'workout.logStrengthLoads',
        id: hikeId,
        expectedRevision: linkedHike.revision,
        loads: [{ exerciseId: 'slot-1', exerciseName: 'Step-up', load: { weightKg: 0 } }],
      });
      await page.goto('/activities');
      await chooseHistoryDate(page, date);
      const row = page.getByRole('row').filter({ has: page.locator(`time[datetime="${date}"]`) });
      await row.getByRole('button', { name: 'View Hiking', exact: true }).click();
      const hike = page.getByRole('dialog', { name: 'Hiking', exact: true });
      await expect(hike.getByRole('link', { name: 'Linked to Approach hike' })).toBeVisible();
      const more = page.getByRole('dialog', { name: 'More actions' });
      await hike.getByRole('button', { name: 'More actions' }).click();
      await more.getByRole('button', { name: 'Correct sport' }).click();
      const editor = page.getByRole('dialog', { name: 'Edit sport' });
      const group = editor.getByRole('combobox', { name: 'Sport group', exact: true });
      await group.selectOption('winter_sports');
      const subgroup = editor.getByRole('combobox', { name: 'Sport subgroup', exact: true });
      await subgroup.selectOption('backcountry_skiing');
      await expect(editor).toBeVisible();
      expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      if (info.project.name === 'mobile') {
        const groupBox = (await group.boundingBox())!;
        expect((await subgroup.boundingBox())!.y).toBeGreaterThanOrEqual(
          groupBox.y + groupBox.height,
        );
      }
      await expect(editor).toBeVisible();
      const confirmation = page.getByRole('alertdialog');
      await editor.getByRole('button', { name: 'Save sport' }).click();
      await expect(confirmation).toContainText('“Approach hike” will return to Planned');
      await expect(confirmation).toContainText('recorded weights');
      await confirmation.getByRole('button', { name: 'Cancel' }).click();
      await expect(subgroup).toHaveValue('backcountry_skiing');
      if (theme === 'light') {
        await upload({ allenamenti: [{ ...watch, distanza_m: 8000 }] });
        await editor.getByRole('button', { name: 'Save sport' }).click();
        await confirmation.getByRole('button', { name: 'Unlink and save' }).click();
        await editor.getByRole('button', { name: 'Reload saved data' }).click();
        await editor.getByRole('button', { name: 'Keep editing with this version' }).click();
        await expect(subgroup).toHaveValue('backcountry_skiing');
      }
      await editor.getByRole('button', { name: 'Save sport' }).click();
      await confirmation.getByRole('button', { name: 'Unlink and save' }).click();
      const tour = page.getByRole('dialog', { name: 'Ski touring', exact: true });
      await expect(more).toBeHidden();
      await expect(tour.getByRole('button', { name: 'More actions' })).toBeFocused();
      await tour.getByRole('button', { name: 'More actions' }).click();
      await expect(more.getByText('Recorded as Hiking by Apple Health')).toBeVisible();
      await more.getByRole('button', { name: 'Done' }).click();
      await expect(tour.getByText('Unlinked', { exact: true })).toBeVisible();
      await expect(tour).toBeVisible();
      await page.goto('/calendar');
      await goToCalendarDate(page, date);
      await page.getByRole('button', { name: 'Open activity Ski touring', exact: true }).click();
      await tour.getByRole('button', { name: 'More actions' }).click();
      await more.getByRole('button', { name: 'Link a workout', exact: true }).click();
      const link = page.getByRole('dialog', { name: 'Link workout', exact: true });
      await link.getByRole('combobox', { name: 'Workout', exact: true }).selectOption(tourId);
      await link.getByRole('button', { name: 'Link workout' }).click();
      await expect(link).toBeHidden();
      await expect(more).toBeHidden();
      await expect(tour.getByRole('button', { name: 'Planned ski tour' })).toBeVisible();
      await tour.getByRole('button', { name: 'More actions' }).click();
      await more.getByRole('button', { name: 'Correct sport' }).click();
      expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      if (theme === 'light') await group.selectOption('hiking');
      const save = editor.getByRole('button', { name: 'Save sport' });
      const reset = editor.getByRole('button', { name: 'Use imported sport' });
      await context.setOffline(true);
      await expect(editor.getByRole('status')).toContainText('Reconnect to save this draft.');
      await expect(group).toHaveValue(theme === 'light' ? 'hiking' : 'winter_sports');
      await expect(save).toBeDisabled();
      await expect(reset).toBeDisabled();
      await context.setOffline(false);
      await (theme === 'light' ? save : reset).click();
      await expect(confirmation).toContainText('“Planned ski tour” will return to Planned');
      await expect(confirmation).not.toContainText('recorded weights');
      await confirmation.getByRole('button', { name: 'Unlink and save' }).click();
      await expect(editor).toHaveCount(0);
      await expect(more).toBeHidden();
      await hike.getByRole('button', { name: 'More actions' }).click();
      await expect(more.getByRole('button', { name: 'Correct sport' })).toBeVisible();
      await expect(more.getByText('Recorded as Hiking by Apple Health')).toHaveCount(0);
      await more.getByRole('button', { name: 'Done' }).click();
      await expect(hike.getByText('Unlinked', { exact: true })).toBeVisible();
    } finally {
      await upload({ eliminati: [watch.uuid] });
      const commands = (await readWorkouts())
        .filter((row) => row.id === hikeId || row.id === tourId)
        .map(({ id, revision }) => ({ action: 'workout.delete', id, expectedRevision: revision }));
      if (commands.length) {
        const cleanup = await page.request.post('/api/plugins/training/mutate', {
          headers: { Origin: baseURL! },
          data: { commands, idempotencyKey: randomUUID() },
        });
        expect(cleanup.ok(), await cleanup.text()).toBe(true);
      }
    }
  });
}
