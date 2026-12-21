import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { ownerCommand, signIn } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test('review and correct two ride recordings in ' + theme, async ({ page, baseURL }, info) => {
    await signIn(page, theme);
    const id = randomUUID(),
      trainer = randomUUID(),
      watch = randomUUID();
    const planId = randomUUID();
    const date = new Date(
      Date.UTC(
        1980 + Math.floor(Math.random() * 15),
        Math.floor(Math.random() * 12),
        1 + Math.floor(Math.random() * 27),
      ),
    )
      .toISOString()
      .slice(0, 10);
    await ownerCommand(page, baseURL!, {
      action: 'plan.create',
      values: { id: planId, title: 'Plan ' + id.slice(0, 8), startDate: date },
    });
    const title = 'Synthetic cycling ' + id.slice(0, 6);
    await ownerCommand(page, baseURL!, {
      action: 'workout.create',
      values: { id, title, sport: 'cycling', schedule: { kind: 'plan', planId, day: 1 } },
    });
    const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
    try {
      for (const [key, provider] of [
        [trainer, 'trainer'],
        [watch, 'garmin'],
      ] as const) {
        const metrics = {
          durationSeconds: 2400,
          distanceMeters: provider === 'trainer' ? null : 15000,
          averagePowerWatts: provider === 'trainer' ? 190 : null,
          averageHeartRateBpm: provider === 'garmin' ? 152 : null,
          elevationMeters: null,
        };
        const a = {
          id: key,
          revision: 1,
          externalId: key,
          provider,
          title: provider === 'trainer' ? 'Indoor intervals' : 'Garmin ' + watch.slice(0, 6),
          sport: 'cycling',
          startedAt: date + 'T12:15:00Z',
          localDate: date,
          dateSource: 'provider',
          ...metrics,
        };
        await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${key},1,${sql.json(a)})`;
        if (provider === 'trainer')
          await sql`insert into activity_records.trainer_rides(activity_id,heart_samples,metrics) values(${key},'[]',${sql.json(metrics)})`;
      }
    } finally {
      await sql.end();
    }
    await ownerCommand(page, baseURL!, {
      action: 'workout.link',
      id,
      expectedRevision: 1,
      activityId: theme === 'light' ? trainer : watch,
    });
    const open = async () => {
      await page.goto('/calendar?date=' + date + '&workout=' + id);
      await page.getByRole('button', { name: 'Ride recordings' }).click();
    };
    await open();
    const dialog = page.getByRole('dialog', { name: 'Ride recordings' });
    const picker = dialog.getByLabel('Second recording');
    await picker.selectOption(theme === 'light' ? watch : trainer);
    await expect(dialog.getByText('190 W avg')).toBeVisible();
    await expect(dialog.getByText('152 bpm avg')).toBeVisible();
    await dialog.getByText('View Garmin recording').click();
    await expect(dialog.getByText('15.0 km', { exact: true }).last()).toBeVisible();
    await dialog.getByText('View Garmin recording').click();
    await dialog.screenshot({ path: '.runtime/ride-' + info.project.name + '-' + theme + '.png' });
    await dialog.getByRole('button', { name: 'Link both recordings' }).click();
    await expect(dialog).toBeHidden();
    await page.goto('/plans?plan=' + planId);
    await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
    await page.getByRole('button', { name: 'Ride recordings' }).click();
    await expect(dialog.getByText('Counted once')).toBeVisible();
    await dialog.getByRole('button', { name: 'Unlink Trainer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Garmin linked', exact: true })).toBeVisible();
  });
}
