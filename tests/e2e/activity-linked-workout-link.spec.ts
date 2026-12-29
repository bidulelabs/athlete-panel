import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { ownerCommand, signIn } from './race-helpers';
import { chooseHistoryDate } from './history-picker';

test(
  'a linked activity names its workout as a link that opens it in the calendar',
  { tag: '@smoke' },
  async ({ page, baseURL }) => {
    const date = '2024-05-21';
    const workoutId = randomUUID();
    const watch = appleWorkout(1, {
      uuid: randomUUID(),
      attivita: 'hiking',
      inizio: `${date}T08:00:00Z`,
      fine: `${date}T10:00:00Z`,
      durata_s: 7200,
    });
    await signIn(page, 'light');
    const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
      headers: { Origin: baseURL! },
      data: {},
    });
    expect(pair.ok()).toBe(true);
    const { token } = await pair.json();
    const upload = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/apple-health/workouts', {
        headers: { Authorization: `Bearer ${token}` },
        data: appleBatch(data),
      });
      expect(response.status(), await response.text()).toBe(204);
    };
    try {
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Ridge hike',
          sport: 'hiking',
          schedule: { kind: 'independent', date },
        },
      });
      await upload({ allenamenti: [watch] });

      await page.goto('/activities');
      await chooseHistoryDate(page, date);
      const row = page.getByRole('row').filter({ has: page.locator(`time[datetime="${date}"]`) });
      await row.getByRole('button', { name: 'View Hiking', exact: true }).click();
      const link = page
        .getByRole('dialog', { name: 'Hiking', exact: true })
        .getByRole('link', { name: 'Linked to Ridge hike' });
      await expect(link).toHaveAttribute('href', `/calendar?date=${date}&workout=${workoutId}`);
      await link.click();

      await expect(page).toHaveURL(`/calendar?date=${date}&workout=${workoutId}`);
      await expect(
        page.getByRole('dialog', { name: 'Workout details', exact: true }).getByRole('heading', {
          name: 'Ridge hike',
        }),
      ).toBeVisible();
    } finally {
      await upload({ eliminati: [watch.uuid] });
      const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      const { state } = await workspace.json();
      const created = state.workouts.find((workout: { id: string }) => workout.id === workoutId);
      if (created)
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id: workoutId,
          expectedRevision: created.revision,
        });
    }
  },
);
