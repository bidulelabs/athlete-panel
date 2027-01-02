import { expandExercise } from './record-details';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Workout } from '@athlete-panel/contracts';
import { buildDemoStrengthExercises } from '../../scripts/lib/demo-plan';
import { ownerCommand, signIn } from './race-helpers';

async function createStrengthWorkout(page: Page, baseURL: string) {
  const id = randomUUID();
  const date = '2022-04-13';
  const exercises = buildDemoStrengthExercises();
  const read = async () => {
    const result = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    const { state } = await result.json();
    return (state.workouts as Workout[]).find((w) => w.id === id)!;
  };
  await ownerCommand(page, baseURL, {
    action: 'workout.create',
    values: {
      id,
      title: 'Trail strength & stability',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      schedule: { kind: 'independent', date },
      durationSeconds: 2700,
      exercises,
      notes: 'Single-leg stability and eccentric quad strength for steep alpine descents.',
    },
  });
  return {
    id,
    date,
    address: `/calendar?date=${date}&workout=${id}`,
    read,
    async cleanup() {
      const saved = await read();
      if (saved.completion)
        await ownerCommand(page, baseURL, {
          action: 'workout.clearCompletion',
          id,
          expectedRevision: saved.revision,
        });
      await ownerCommand(page, baseURL, {
        action: 'workout.delete',
        id,
        expectedRevision: saved.revision + Number(Boolean(saved.completion)),
      });
    },
  };
}

function loggingControls(page: Page) {
  const sheet = page.getByRole('complementary', { name: 'Workout details' });
  const steps = sheet.getByRole('region', { name: 'Strength prescription' });
  const log = sheet.getByRole('button', { name: 'Log workout', exact: true });
  const edit = sheet.getByRole('button', { name: /^Edit (log|completion)$/ });
  const receipt = sheet.getByRole('status');
  const dialog = page.getByRole('dialog', { name: 'Log completion' });
  const save = dialog.getByRole('button', { name: 'Save completion' });
  const status = (name: string) =>
    dialog.getByLabel('Completion status').selectOption({ label: name });
  const review = () => dialog.getByRole('button', { name: 'Review log' }).click();
  const back = () => dialog.getByRole('button', { name: 'Back to sets' }).click();
  const squat = dialog.getByRole('group', { name: 'Bulgarian split squat' });
  const perSide = squat.getByRole('checkbox');
  const duration = dialog.getByLabel('Actual duration · minutes');
  const reps = squat.getByLabel('Reps per set');
  const weight = squat.getByLabel('Weight used · kg');
  const reason = dialog.getByRole('textbox', { name: /reason/i });
  return {
    squat,
    sheet,
    steps,
    log,
    edit,
    receipt,
    dialog,
    save,
    status,
    review,
    back,
    perSide,
    duration,
    reps,
    weight,
    reason,
  };
}

test('a saved race report only expands easy workout feedback while Race analysis is enabled', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const date = '2021-10-17',
    raceId = randomUUID(),
    id = randomUUID();
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: { id, title: 'Sunday run', sport: 'running', schedule: { kind: 'independent', date } },
  });
  await ownerCommand(page, baseURL!, {
    action: 'workout.complete',
    id,
    expectedRevision: 1,
    values: {
      performedDate: date,
      status: 'completed',
      durationSeconds: 2400,
      feedback: { feeling: 'easy' },
    },
  });
  await ownerCommand(page, baseURL!, {
    action: 'event.create',
    values: { id: raceId, date, title: 'River race', kind: 'race' },
  });
  const post = async (name: string, data: object) => {
    const response = await page.request.post('/api/plugins/race-analysis/' + name, {
      headers: { Origin: baseURL! },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const [match] = await post('match-candidates', { raceIds: [raceId] });
  await post('save-matches', {
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'raceLink.set',
        operation: 'link',
        route: 'none',
        raceId,
        activityId: id,
        expectedRaceRevision: match.expectedRaceRevision,
        expectedLinkRevision: match.expectedLinkRevision,
        expectedActivityRevision: 2,
        matchDigest: match.matchDigest,
      },
    ],
  });
  await ownerCommand(page, baseURL!, {
    action: 'raceReview.create',
    values: {
      eventId: raceId,
      raceDate: date,
      planned: null,
      limiters: ['heat'],
      limiterNote: 'Private lap',
    },
  });

  const { edit, dialog } = loggingControls(page);
  const question = dialog.getByRole('group', { name: 'What limited you?' });
  const hint = 'Linked race review · Heat';
  await page.goto(`/calendar?date=${date}&workout=${id}`);
  await edit.click();
  await expect(question).toContainText(hint);
  await expect(dialog).not.toContainText('Private lap');

  // Change only runtime activation. The saved race, review and manual link remain in the workspace.
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.plugins = body.plugins.map((plugin: { id: string }) =>
      plugin.id === 'race-analysis' ? { ...plugin, enabled: false } : plugin,
    );
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText(hint);
  await expect(question).toHaveCount(0);
  await dialog.getByRole('button', { name: 'More feedback' }).click();
  await expect(question).toBeVisible();
  await expect(question).not.toContainText('Linked race review');
  await expect(question.getByRole('button', { name: 'Heat' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.unrouteAll({ behavior: 'wait' });
});

test('WD-06: sub-minute saves show seconds in the receipt and recorded results', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const { address, read, cleanup } = await createStrengthWorkout(page, baseURL!);
  try {
    await page.goto(address);
    const { log, duration, save, receipt, sheet } = loggingControls(page);
    await log.click();
    await loggingControls(page).review();
    await duration.fill('0.25');
    await save.click();
    await expect(receipt).toHaveText('Saved · Completed · 15s · Manual');
    expect((await read()).completion?.durationSeconds).toBe(15);
    await page.reload();
    await expect(sheet.getByRole('definition').filter({ hasText: /^0:15$/ })).toBeVisible();
    await expect(receipt).toBeEmpty();
  } finally {
    await cleanup();
  }
});

test('strength feedback survives a closed dialog offline and stays open while saving', async ({
  page,
  context,
  baseURL,
}, info) => {
  await signIn(page, info.project.name === 'desktop' ? 'dark' : 'light');
  const { address, id, date, read, cleanup } = await createStrengthWorkout(page, baseURL!);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await ownerCommand(page, baseURL!, {
      action: 'workout.complete',
      id,
      expectedRevision: 1,
      values: { status: 'completed', performedDate: date, durationSeconds: 2400 },
    });
    await page.goto(address);
    const { sheet } = loggingControls(page);
    const feedback = page.getByRole('dialog', { name: 'Feedback', exact: true });
    const note = feedback.getByLabel(/Personal note/);
    const effort = feedback.getByRole('button', { name: 'Effort 6 of 10' });
    const back = feedback.getByRole('button', { name: 'Back to workout' });
    const save = feedback.getByRole('button', { name: 'Save feedback' });
    await sheet.getByRole('button', { name: 'Feedback', exact: true }).click();
    await effort.click();
    await note.fill('Steady last set');
    await back.click();
    const resume = sheet.getByRole('button', { name: 'Resume feedback' });
    await expect(resume).toBeVisible();
    await context.setOffline(true);
    await resume.click();
    await expect(feedback.getByRole('status')).toContainText('Reconnect to save this draft.');
    await expect(save).toBeDisabled();
    await back.click();
    await context.setOffline(false);
    await resume.click();
    await expect(note).toHaveValue('Steady last set');
    await expect(effort).toHaveAttribute('aria-pressed', 'true');
    const route = '**/api/plugins/training/mutate';
    await page.route(route, async (intercept) => {
      await hold;
      await intercept.continue();
    });
    const sent = page.waitForRequest(route);
    await save.click();
    await sent;
    await page.keyboard.press('Escape');
    await expect(back).toBeDisabled();
    await expect(feedback.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
    await expect(feedback.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    release();
    await expect(feedback).toBeHidden();
    await expect(resume).toBeHidden();
    await expect(sheet).toContainText('Steady last set');
    expect((await read()).completion).toMatchObject({ notes: 'Steady last set', rpe: 6 });
  } finally {
    release();
    await context.setOffline(false);
    await cleanup();
  }
});

async function checkDraft(page: Page) {
  const { status, duration, dialog, weight, squat, reps, reason, perSide } = loggingControls(page);
  const { review, back } = loggingControls(page);
  await expandExercise(dialog, /Bulgarian split squat/);
  const together = squat.getByText('Enter multiple sets together');
  if (!(await reps.isVisible())) await together.click();
  const sets = [
    [weight, '16'],
    [squat.getByLabel('Equipment used'), 'Dumbbells'],
    [reps, '8, 8, 6'],
  ] as const;
  for (const [field, text] of sets) await field.fill(text);
  await perSide.check();
  await review();
  await status('Partial');
  await dialog.getByText('Distance & elevation', { exact: true }).click();
  const draft = [
    [duration, '31'],
    [dialog.getByLabel('Actual distance · km'), '0'],
    [dialog.getByLabel('Actual elevation gain · m'), '10'],
    [reason, 'Left before the last exercise.'],
    [dialog.getByLabel('Completion notes'), 'Keep this note.'],
  ] as const;
  for (const [field, text] of draft) await field.fill(text);
  const effort = dialog.getByRole('button', { name: 'Effort 6 of 10' });
  await effort.click();
  await status('Skipped');
  await expect(duration).toBeHidden();
  await status('Partial');
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  for (const [field, text] of draft) await expect(field).toHaveValue(text);
  await expect(effort).toHaveAttribute('aria-pressed', 'true');
  await back();
  for (const [field, text] of sets) await expect(field).toHaveValue(text);
  await expect(perSide).toBeChecked();
}

test('WD-02/03/05/06: log a strength draft from the last exercise, edit it, then skip it', async ({
  page,
  baseURL,
}, info) => {
  const mobile = info.project.name === 'mobile';
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
  await signIn(page, mobile ? 'dark' : 'light');
  const { address, read, cleanup } = await createStrengthWorkout(page, baseURL!);
  try {
    await page.goto(address);
    const {
      sheet,
      steps,
      log,
      edit,
      receipt,
      dialog,
      save,
      status,
      perSide,
      duration,
      reps,
      weight,
    } = loggingControls(page);
    await expect(steps).toContainText('3 × 8 each side');
    await expect(steps).toContainText('Rest 75 s');
    await expect(steps).toContainText('3 × 30 s each side');
    await expect(steps).toContainText('0 kg added');
    await expect(steps).not.toContainText('Weight used');

    const { review, back } = loggingControls(page);
    await steps.locator('.movement-button').last().scrollIntoViewIfNeeded();
    const position = await page.evaluate(() => scrollY);
    await expect(log).toBeInViewport({ ratio: 1 });
    if (mobile) await log.tap();
    else await log.click();
    await checkDraft(page);
    await reps.fill('8, bad');
    await review();
    await expect(dialog.getByRole('alert')).toContainText('Enter one rep count');

    await expect(page.locator('.completion-receipt')).toBeEmpty();
    let writes = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/plugins/training/mutate')) writes++;
    });
    await reps.fill('8, 8, 6');
    await reps.press('Enter');
    await expect(reps).toBeEditable();
    expect((await read()).completion).toBeFalsy();
    expect(writes).toBe(0);
    await review();
    await expect(duration).toHaveValue('31');
    expect(writes).toBe(0);
    await save.click();
    await expect(receipt).toContainText('Saved · Partial · 31m · Manual');
    expect(writes).toBe(1);
    await expect(receipt).toBeInViewport({ ratio: 1 });
    await expect(edit).toBeFocused();
    await expect(steps).toContainText('8, 8, 6 reps per side');
    await expect(steps).toContainText('Unlogged');

    expect(await page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
    await page.reload();
    await expandExercise(sheet, /Bulgarian split squat/);
    await expect(steps).toContainText('16 kg · Dumbbells');
    await expect(receipt).toBeEmpty();
    await edit.click();
    await expect(perSide).toBeChecked();
    await perSide.uncheck();
    await page.keyboard.press('Escape');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(perSide).not.toBeChecked();
    await perSide.check();
    await page.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    await edit.click();
    await review();
    await duration.fill('34');
    await back();
    await weight.fill('18');
    await reps.fill('9, 8, ?');
    await review();
    await status('Skipped');
    await status('Completed');
    await expect(duration).toHaveValue('34');
    await back();
    await expect(weight).toHaveValue('18');
    await expect(reps).toHaveValue('9, 8, ?');
    await review();
    await save.click();
    await expect(receipt).toContainText('Saved · Completed · 34m');
    await expect(steps).toContainText('9, 8, ? reps per side');
    await edit.click();
    await review();
    await duration.fill('-5');
    await status('Skipped');
    await save.click();
    await expect(receipt).toHaveText('Saved · Skipped · Manual');
    const saved = await read();
    expect(saved.completion).toMatchObject({
      status: 'skipped',
      durationSeconds: null,
      distanceMeters: null,
      rpe: null,
      notes: 'Keep this note.',
    });
    expect(saved.completion?.strengthLoads).toBeUndefined();
    expect(saved.completion?.strengthSets).toBeUndefined();
    await expect(steps).toContainText('3 × 8 each side');
  } finally {
    await cleanup();
  }
});

for (const theme of ['light', 'dark'])
  test('Coaching progress and optional feedback in ' + theme, async ({ page, baseURL }) => {
    await signIn(page, theme);
    const id = randomUUID(),
      bodyPart = 'Knee ' + id.slice(0, 6);
    const workout = await createStrengthWorkout(page, baseURL!);
    await ownerCommand(page, baseURL!, {
      action: 'injury.create',
      values: { id, bodyPart, startDate: '2022-04-10' },
    });
    try {
      await page.goto('/settings?tab=injuries');
      const record = page.locator('.context-record').filter({ hasText: bodyPart });
      await record.getByText('Add progress update').click();
      await record.getByLabel('Update date').fill('2022-04-12');
      await record.getByLabel('Reported status').selectOption('improving');
      await record.getByLabel('Remaining limitations').fill('Steep descents');
      await page.getByRole('link', { name: 'Back to Settings' }).click();
      const discard = page.getByRole('alertdialog');
      await expect(discard).toContainText('Discard your changes?');
      await discard.getByRole('button', { name: 'Cancel' }).click();
      await expect(record.getByLabel('Remaining limitations')).toHaveValue('Steep descents');
      await record.getByText('Save progress').click();
      await expect(record).toContainText('Improving');
      await expect(record.getByText('Current limitations · Steep descents')).toBeVisible();
      await page.goto(workout.address);
      const { log, dialog, save, sheet, edit } = loggingControls(page);
      await log.click();
      await loggingControls(page).review();
      await dialog.getByText('Feeling, discomfort & limitations').click();
      await expect(dialog.getByRole('group', { name: 'What limited you?' })).toHaveCount(0);
      await dialog.getByRole('button', { name: 'As expected', exact: true }).click();
      await dialog.getByRole('button', { name: 'Mild', exact: true }).click();
      await dialog.getByLabel('Affected area').selectOption(id);
      await save.click();
      await expect(sheet).toContainText('Discomfort · mild');
      await expect(sheet).toContainText(bodyPart);
      expect((await workout.read()).completion?.feedback).toMatchObject({
        feeling: 'as expected',
        injuryId: id,
      });
      await edit.click();
      await loggingControls(page).review();
      await dialog.getByRole('button', { name: 'Hard', exact: true }).click();
      const factors = dialog.getByRole('group', { name: 'What limited you?' });
      const choice = (name: string) => factors.getByRole('button', { name, exact: true });
      await choice('Unknown').press('Enter');
      await choice('None').press('Space');
      await expect(choice('Unknown')).toHaveAttribute('aria-pressed', 'false');
      await choice('Legs').press('Enter');
      await choice('Heat').press('Space');
      await expect(choice('None')).toHaveAttribute('aria-pressed', 'false');
      await factors.getByText('Add a private note').click();
      await factors.getByLabel('Private feedback note').fill('Second interval');
      const current = await workout.read();
      await ownerCommand(page, baseURL!, {
        action: 'workout.complete',
        id: current.id,
        expectedRevision: current.revision,
        values: {
          status: 'completed',
          performedDate: current.completion!.performedDate,
          feedback: { feeling: 'easy', discomfort: 'limiting', area: 'Ankle' },
        },
      });
      await save.click();
      await dialog.getByRole('button', { name: 'Reload saved data' }).click();
      const compare = page.getByRole('region', { name: 'Compare changes' });
      await expect(compare).toContainText('Saved · Feeling · easy / Discomfort · limiting / Ankle');
      await expect(compare).toContainText(
        'Your draft · Feeling · hard / Discomfort · mild / ' + bodyPart,
      );
      await expect(compare).toContainText('Legs, Heat');
      await expect(compare).toContainText('Second interval');
      await compare.getByLabel('Keep for Feedback').selectOption('draft');
      await compare.getByRole('button', { name: 'Save reviewed changes' }).click();
      await expect(compare).toBeHidden();
      expect((await workout.read()).completion?.feedback).toMatchObject({
        feeling: 'hard',
        limiters: ['legs', 'heat'],
        limiterNote: 'Second interval',
        injuryId: id,
      });
    } finally {
      await workout.cleanup();
      const { state } = await (
        await page.request.get('/api/workspace?from=2022-04-13&to=2022-04-13')
      ).json();
      const injury = state.injuries.find((i: { id: string }) => i.id === id);
      if (injury)
        await ownerCommand(page, baseURL!, {
          action: 'injury.delete',
          id,
          expectedRevision: injury.revision,
        });
    }
  });

for (const theme of ['light', 'dark'])
  test('Coaching preferences persist in ' + theme, async ({ page, baseURL }) => {
    await signIn(page, theme);
    const readProfile = async () => {
      const response = await page.request.get('/api/workspace?from=2022-04-13&to=2022-04-13');
      expect(response.ok()).toBe(true);
      return (await response.json()).state.profile;
    };
    const original = await readProfile();
    const originalAmbition = original.coachingPreferences?.ambition ?? 'ask';
    await page.goto('/settings?tab=coaching');
    const ambitious = page.getByRole('radio', { name: 'Ambitious' });
    const balanced = page.getByRole('radio', { name: 'Balanced', exact: true });
    const choice = originalAmbition === 'ambitious' ? balanced : ambitious;
    const remote = originalAmbition === 'cautious' ? 'ask' : 'cautious';
    const save = page.getByRole('button', { name: 'Save preferences' });
    try {
      await choice.check();
      await page.getByRole('tab', { name: 'Profile & zones' }).click();
      await expect(save).toBeHidden();
      await page.getByRole('tab', { name: 'Coaching', exact: true }).click();
      await expect(choice).toBeChecked();
      await expect(save).toBeEnabled();
      await ownerCommand(page, baseURL!, {
        action: 'coachingPreferences.update',
        expectedRevision: original.revision,
        values: { ambition: remote },
      });
      await save.click();
      await page.getByRole('button', { name: 'Reload saved data' }).click();
      const load = page.getByRole('button', { name: 'Load saved preferences' });
      await expect(load).toBeVisible();
      await expect(choice).toBeChecked();
      await expect(save).toBeDisabled();
      await load.click();
      await expect(
        page.getByRole('radio', { name: remote === 'ask' ? 'Ask me when needed' : 'Cautious' }),
      ).toBeChecked();
      await expect(save).toBeDisabled();
      await choice.check();
      await save.click();
      await expect(page.getByText('Preferences saved.')).toBeVisible();
      await page.reload();
      await expect(choice).toBeChecked();
    } finally {
      const current = await readProfile();
      if (current.coachingPreferences && current.coachingPreferences.ambition !== originalAmbition)
        await ownerCommand(page, baseURL!, {
          action: 'coachingPreferences.update',
          expectedRevision: current.revision,
          values: { ambition: originalAmbition },
        });
    }
  });
