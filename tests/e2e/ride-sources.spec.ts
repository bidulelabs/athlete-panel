import { openRecordActions } from './record-details';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { ownerCommand, signIn } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test('review and correct two ride recordings in ' + theme, async ({ page, baseURL }) => {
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
      await (
        await openRecordActions(page)
      )
        .getByRole('button', { name: 'Ride recordings' })
        .click();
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
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Link both recordings' }).click();
    await expect(dialog).toBeHidden();
    await page.goto('/plans?plan=' + planId);
    await page.getByRole('button', { name: 'Open ' + title, exact: true }).click();
    await (await openRecordActions(page)).getByRole('button', { name: 'Ride recordings' }).click();
    await expect(dialog.getByText('Counted once')).toBeVisible();
    await dialog.getByRole('button', { name: 'Unlink Trainer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'More actions' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'More actions' })).toBeFocused();
    await expect(page.getByRole('button', { name: /Garmin Linked/ })).toBeVisible();
  });
}

async function seedWatch(watch: string) {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
  try {
    // Keep this pair isolated from other browser cases, including reruns.
    const [day] = await sql<{ day: string }[]>`select ('1960-01-01'::date+n)::text as day
        from generate_series(0,6000) n
        where not exists (select 1 from activity_records.records where kind='activity'
        and data->>'localDate'=('1960-01-01'::date+n)::text) order by n limit 1`;
    const date = day!.day;
    const startedAt = date + 'T12:15:00Z';
    const activity = {
      id: watch,
      provider: 'garmin',
      revision: 1,
      externalId: watch,
      title: 'Garmin',
      sport: 'cycling',
      startedAt,
      localDate: date,
      dateSource: 'provider',
      durationSeconds: 2400,
      distanceMeters: 15000,
      elevationMeters: null,
      averagePowerWatts: null,
      averageHeartRateBpm: 145,
    };
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${watch},1,${sql.json(activity)})`;
    return { date, startedAt };
  } finally {
    await sql.end();
  }
}

test.describe('automatic linking after Garmin', () => {
  test.skip(
    process.env.TRAINER_CONTROL_OMITTED === 'true',
    'Trainer saving requires Smart trainer control.',
  );
  for (const theme of ['light', 'dark']) {
    test('undo a late Trainer save in ' + theme, async ({ page, baseURL }) => {
      await signIn(page, theme);
      const id = randomUUID(),
        watch = randomUUID();
      const { date, startedAt } = await seedWatch(watch);
      const title = 'Endurance ' + id.slice(0, 6);
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: { id, title, sport: 'cycling', schedule: { kind: 'independent', date } },
      });
      await ownerCommand(page, baseURL!, {
        action: 'workout.link',
        id,
        expectedRevision: 1,
        activityId: watch,
      });
      const post = (path: string, data: unknown) =>
        page.request.post('/api/plugins/' + path, { headers: { Origin: baseURL! }, data });
      const enable = (enabled: boolean) => post('host/plugins', { id: 'trainer-control', enabled });
      await expect(await enable(true)).toBeOK();
      try {
        const saved = await post('activity-records/save-ride', {
          workout: { id, expectedRevision: 1 },
          startedAt,
          title,
          durationSeconds: 2400,
          averagePowerWatts: 190,
          partial: false,
          heartSamples: [],
          idempotencyKey: randomUUID(),
        });
        expect(saved.ok(), await saved.text()).toBe(true);
        expect(await saved.json()).toMatchObject({ link: 'linked' });
        await page.goto('/calendar?date=' + date);
        const notice = page.getByRole('region', { name: 'Automatic ride link' });
        await expect(notice).toContainText(title);
        await expect(notice).toContainText('Undo keeps Garmin');
        await expect(notice.getByRole('button', { name: 'Undo' })).toBeInViewport();
        expect(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await expect(notice).toBeVisible();
        if (theme === 'light') {
          await notice.getByRole('button', { name: 'Undo' }).click();
        } else {
          await notice.getByRole('button', { name: 'Dismiss ride notification' }).click();
          await expect(notice).toBeHidden();
          await page.goto('/calendar?date=' + date + '&workout=' + id);
          await (
            await openRecordActions(page)
          )
            .getByRole('button', { name: 'Ride recordings' })
            .click();
          const dialog = page.getByRole('dialog', { name: 'Ride recordings' });
          await expect(dialog).toContainText('Linked automatically');
          await dialog.getByRole('button', { name: 'Undo automatic link' }).click();
          await expect(dialog).toBeHidden();
        }
        await expect(notice).toBeHidden();
        await page.goto('/calendar?date=' + date + '&workout=' + id);
        await expect(page.getByRole('button', { name: /Garmin Linked/ })).toBeVisible();
        await (
          await openRecordActions(page)
        )
          .getByRole('button', { name: 'Ride recordings' })
          .click();
        await expect(
          page
            .getByRole('dialog', { name: 'Ride recordings' })
            .getByLabel('Second recording')
            .locator('option:checked'),
        ).toContainText('Kept separate');
      } finally {
        await expect(await enable(false)).toBeOK();
      }
    });
  }
});
