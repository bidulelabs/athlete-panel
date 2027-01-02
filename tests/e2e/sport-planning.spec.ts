import {
  openMeasurements,
  saveLink,
  openRecordActions,
  editWorkout,
  expandExercise,
  done,
} from './record-details';
import { goToCalendarDate } from './calendar-picker';
import { test, expect } from '@playwright/test';
import { emptyWorkspace, workoutSchema, activitySchema } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { calendarFixture, calendarId } from '../fixtures/calendar';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

for (const theme of ['dark', 'light'] as const) {
  test(`sport planning, strength, rest and linking in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let data = emptyWorkspace();
    data.profile = calendarFixture().profile;
    data.profile!.units = theme === 'light' ? 'imperial' : 'metric';
    data.workouts = [
      workoutSchema.parse({
        id: calendarId(501),
        revision: 1,
        title: 'Alpine ascent',
        sport: 'other',
        sportSubgroup: 'mountaineering',
        plannedElevationGainMeters: 1000,
        notes: 'Route description\nCheck conditions.',
        schedule: { kind: 'independent', date: '2030-01-07' },
        exercises: [
          {
            name: 'Step-up',
            sets: 3,
            repetitions: '8–10',
            weightKg: 10,
            loadDescription: 'per hand',
            restSeconds: 60,
            instructions: 'Slow descent.\nKeep balance.',
          },
        ],
        completion: {
          source: 'manual',
          activityId: null,
          status: 'partial',
          performedDate: '2030-01-07',
          reason: 'Weather',
          notes: 'Turned around safely.',
          rpe: 7,
        },
      }),
      workoutSchema.parse({
        id: calendarId(502),
        revision: 1,
        title: 'Recovery day',
        kind: 'rest',
        sport: null,
        schedule: { kind: 'independent', date: '2030-01-08' },
      }),
    ];
    const activity = {
      revision: 1,
      provider: 'garmin',
      title: 'Mountain record',
      sport: 'other',
      sportSubgroup: 'mountaineering',
      sportResolution: 'resolved',
      startedAt: '2030-01-07T09:00:00Z',
      localDate: '2030-01-07',
      dateSource: 'provider',
      durationSeconds: 3600,
      distanceMeters: 6000,
      elevationMeters: 800,
      averageHeartRateBpm: null,
      trainingStressScore: 0,
      intensityFactor: 1.1,
      normalizedPowerWatts: 230,
    };
    data.activities = [
      activitySchema.parse({ ...activity, id: calendarId(503), externalId: '555:503' }),
      activitySchema.parse({
        ...activity,
        id: calendarId(504),
        externalId: '555:504',
        title: 'Hiking record',
        sport: 'hiking',
        sportSubgroup: null,
      }),
    ];
    await page.clock.setFixedTime(new Date('2030-01-09T12:00:00Z'));
    await page.route('**/api/workspace?**', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'x-athlete-session-expires': '2030-01-16T12:00:00Z' },
        json: { ...(await response.json()), state: data },
      });
    });
    await page.route('**/api/plugins/training/mutate', async (route) => {
      const result = applyCommands(data, route.request().postDataJSON().commands, {
        actor: 'owner',
      });
      data = result.state;
      await route.fulfill({ json: { id: calendarId(599), changes: result.changes } });
    });
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await goToCalendarDate(page, '2030-01-07');
    await page.getByRole('button', { name: 'Alpine ascent' }).click();
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    await expect(inspector.locator('.record-id')).toContainText('Mountaineering');
    await expandExercise(inspector, /Step-up/);
    await expect(inspector.getByRole('region', { name: 'Strength prescription' })).toContainText(
      theme === 'light' ? '22.05 lb' : '10 kg',
    );
    await expect(inspector).toContainText('Turned around safely.');
    const actions = await openRecordActions(page);
    const trigger = actions.getByRole('button', { name: 'Link an activity', exact: true });
    await trigger.click();
    const link = page.getByRole('dialog', { name: 'Link an activity', exact: true });
    await link.getByRole('button', { name: 'Cancel' }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(link.getByRole('combobox')).toContainText('Mountain record');
    await expect(link.getByRole('combobox')).not.toContainText('Hiking record');
    await link.getByRole('combobox').selectOption(calendarId(503));
    await saveLink(page, link, 'Link an activity');
    await expect(actions).toBeHidden();
    await expect(inspector.getByRole('button', { name: 'More actions' })).toBeFocused();
    await expect(inspector.getByText('Partial', { exact: true })).toBeVisible();
    await expect(inspector.getByRole('heading', { name: 'Course analysis' })).toHaveCount(0);
    await expect(inspector).toContainText('Turned around safely.');
    await expect(
      inspector
        .getByRole('definition')
        .filter({ hasText: theme === 'light' ? '2,625 ft' : '800 m' }),
    ).toBeVisible();
    await inspector.getByRole('button', { name: /Garmin Linked/ }).click();
    const metrics = await openMeasurements(page);
    await expect(metrics).toContainText('230 W');
    await done(metrics);
    await page.getByRole('button', { name: 'Back to workout' }).click();
    await expandExercise(inspector, /Step-up/);
    await expect(inspector).toContainText('Unlogged');
    await openRecordActions(page);
    await expect(actions.getByRole('heading', { name: 'Course analysis' })).toHaveCount(0);
    const unlink = actions.getByRole('button', { name: 'Unlink activity', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: 'Unlink Garmin activity?' });
    await unlink.click();
    await expect(confirmation).toBeVisible();
    await expect(confirmation).not.toContainText('recorded weights');
    await confirmation.getByRole('button', { name: 'Keep linked' }).click();
    await done(actions);
    await inspector.getByRole('button', { name: 'Edit log', exact: true }).click();
    const log = page.getByRole('dialog', { name: 'Log completion' });
    await log.getByRole('button', { name: 'Review log' }).click();
    await expect(
      log.getByLabel('Completion status').getByRole('option', { name: 'Skipped' }),
    ).toHaveCount(0);
    await log.locator('.completion-measurements summary').click();
    for (const label of [
      /Performed date/,
      /Actual duration/,
      /Actual distance/,
      /Actual elevation/,
    ])
      await expect(log.getByLabel(label)).not.toBeEditable();
    await log.getByRole('button', { name: 'Back to sets' }).click();
    await expandExercise(log, /Step-up/);
    const step = log.getByRole('group', { name: 'Step-up' });
    const weight = step.getByLabel(theme === 'light' ? 'Weight used · lb' : 'Weight used · kg');
    await weight.fill('16');
    await step.getByLabel('Equipment used').fill('Two kettlebells');
    await step.scrollIntoViewIfNeeded();

    const saveCompletion = log.getByRole('button', { name: 'Save completion' });
    const context = page.context();
    await context.setOffline(true);
    await log.getByRole('button', { name: 'Review log' }).click();
    await expect(saveCompletion).toBeDisabled();
    await log.getByRole('button', { name: 'Back to sets' }).click();
    await expect(weight).toHaveValue('16');
    await expect(step.getByLabel('Equipment used')).toHaveValue('Two kettlebells');
    await context.setOffline(false);
    await log.getByRole('button', { name: 'Review log' }).click();
    await saveCompletion.click();
    await expect(log).not.toBeVisible();
    await expect(inspector).toContainText('Two kettlebells');
    expect(data.workouts[0]!.completion!.strengthLoads!['slot-1']!.weightKg).toBeCloseTo(
      theme === 'light' ? 16 * 0.45359237 : 16,
    );
    expect(data.workouts[0]!.exercises![0]!.weightKg).toBe(10);
    await inspector.evaluate((element) => {
      element.scrollTop = 0;
    });

    await editWorkout(page);
    const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
    await expect(editor.getByRole('combobox', { name: 'Sport group', exact: true })).toHaveValue(
      'other',
    );
    await expect(editor.getByRole('combobox', { name: 'Sport subgroup', exact: true })).toHaveValue(
      'mountaineering',
    );
    await editor.getByLabel('Workout description').fill('Updated\nMultiline description');
    await editor.getByLabel('Exercise name').scrollIntoViewIfNeeded();
    await editor
      .getByLabel(theme === 'light' ? 'Weight · lb' : 'Weight · kg', { exact: true })
      .fill(theme === 'light' ? '22' : '10');

    await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(editor).not.toBeVisible();
    await expect(actions).toBeHidden();
    await inspector.getByRole('button', { name: 'Full plan' }).click();
    const plan = page.getByRole('dialog', { name: 'Full plan' });
    await expect(plan).toContainText('Updated');
    await done(plan);
    expect(data.workouts[0]!.exercises![0]!.weightKg).toBeCloseTo(
      theme === 'light' ? 9.97903214 : 10,
      5,
    );
    await openRecordActions(page);
    await unlink.click();
    await expect(confirmation).toHaveAccessibleDescription(/recorded weights.*will be cleared/);
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Unlink activity', exact: true }).click();
    await expect(inspector.getByRole('button', { name: 'Log workout', exact: true })).toBeVisible();
    expect(data.workouts[0]!.completion).toBeNull();
    await inspector.getByRole('button', { name: 'Close workout details' }).click();
    await page.getByRole('button', { name: 'Recovery day' }).click();
    await expect(inspector).toContainText('Rest day');
    await expect(inspector.getByRole('button', { name: 'Log workout', exact: true })).toHaveCount(
      0,
    );
    await inspector.getByRole('button', { name: 'Close workout details' }).click();
    const week = page.locator('.calendar-week').first();
    await week.locator('.week-summary-toggle').click();
    await week.getByRole('button', { name: 'Show details', exact: true }).click();
    const breakdown = week.getByRole('region', { name: 'Sport group and subgroup summary' });
    await expect(breakdown).toContainText('Hiking');
    await expect(breakdown).toContainText('Other · Mountaineering');
    await expect(breakdown).toBeVisible();
    await page.getByRole('button', { name: 'Add workout', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'Add workout', exact: true });
    await create.getByRole('combobox', { name: 'Sport group', exact: true }).selectOption('hiking');
    await expect(
      create.getByRole('combobox', { name: 'Sport subgroup', exact: true }),
    ).not.toContainText('Mountaineering');

    await create.getByRole('combobox', { name: 'Planning kind', exact: true }).selectOption('rest');
    await expect(create.getByRole('combobox', { name: 'Sport group', exact: true })).toHaveCount(0);
    await expect(create.getByLabel('Duration · minutes', { exact: true })).toHaveCount(0);
    await create.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page
      .getByRole('navigation', { name: 'Calendar pages' })
      .getByRole('link', { name: 'Activities', exact: true })
      .click();
    await page.getByLabel('Filter activities by sport', { exact: true }).selectOption('other');
    await page
      .getByLabel('Filter activities by subgroup', { exact: true })
      .selectOption('mountaineering');
    await expect(page.getByText('Mountain record', { exact: true })).toBeVisible();
    await expect(page.getByText('Hiking record', { exact: true })).toHaveCount(0);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
