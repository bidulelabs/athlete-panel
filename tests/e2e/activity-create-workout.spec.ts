import { randomUUID } from 'node:crypto';
import type { WorkspaceState } from '@athlete-panel/contracts';
import { expect, test, type Page } from '@playwright/test';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { ownerCommand, signIn } from './race-helpers';
import { openRecordActions, saveLink } from './record-details';
import { chooseHistoryDate } from './history-picker';

const randomDate = () =>
  new Date(
    Date.UTC(
      2005 + Math.floor(Math.random() * 15),
      Math.floor(Math.random() * 12),
      1 + Math.floor(Math.random() * 27),
    ),
  )
    .toISOString()
    .slice(0, 10);

async function pairAppleHealth(page: Page, baseURL: string) {
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL },
    data: {},
  });
  expect(pair.ok()).toBe(true);
  const { token } = await pair.json();
  return async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
}

for (const theme of ['light', 'dark']) {
  test(`an activity with no compatible workout creates one and links it (${theme})`, async ({
    page,
    baseURL,
  }) => {
    const date = randomDate();
    const watch = appleWorkout(1, {
      uuid: randomUUID(),
      attivita: 'hiking',
      inizio: `${date}T08:00:00Z`,
      fine: `${date}T10:00:00Z`,
      durata_s: 7200,
      distanza_m: 9000,
    });
    await signIn(page, theme);
    const upload = await pairAppleHealth(page, baseURL!);
    const readWorkouts = async () => {
      const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      return (await workspace.json()).state.workouts as Array<Record<string, any>>;
    };
    try {
      await upload({ allenamenti: [watch] });

      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: 'Open activity Hiking', exact: true }).click();
      await linkUsingMore(page);
      const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
      await expect(linking.getByText('No compatible unlinked workouts')).toBeVisible();
      await expect(
        linking.getByText(
          /Schedule a workout with the same sport group before linking, or create one/,
        ),
      ).toBeVisible();
      await expect(linking).toBeVisible();
      await linking.getByRole('button', { name: 'Create from recording' }).click();
      await page.getByRole('button', { name: 'Create & link' }).click();
      await expect(page.getByRole('dialog', { name: 'Create from recording' })).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: 'Link workout', exact: true })).toHaveCount(0);

      const created = (await readWorkouts()).filter((workout) => workout.title === 'Hiking');
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        sport: 'hiking',
        schedule: { kind: 'independent', date },
        durationSeconds: 7200,
        distanceMeters: 9000,
        completion: { status: 'completed', durationSeconds: 7200, distanceMeters: 9000 },
      });
      expect(created[0]!.completion.activityId).toEqual(expect.any(String));
    } finally {
      await upload({ eliminati: [watch.uuid] });
      for (const workout of (await readWorkouts()).filter((item) => item.title === 'Hiking'))
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id: workout.id,
          expectedRevision: workout.revision,
        });
    }
  });
}

for (const theme of ['light', 'dark']) {
  test(`an existing generic run can link to a planned Road run in ${theme}`, async ({
    page,
    baseURL,
  }) => {
    const date = randomDate();
    const watch = appleWorkout(1, {
      uuid: randomUUID(),
      attivita: 'running',
      inizio: `${date}T08:00:00Z`,
      fine: `${date}T10:00:00Z`,
      durata_s: 7200,
    });
    await signIn(page, theme);
    const upload = await pairAppleHealth(page, baseURL!);
    const plannedId = randomUUID();
    try {
      await upload({ allenamenti: [watch] });
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: {
          id: plannedId,
          title: 'Planned road run',
          sport: 'running',
          sportSubgroup: 'street_running',
          schedule: { kind: 'independent', date },
        },
      });

      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: 'Open activity Running', exact: true }).click();
      await linkUsingMore(page);
      const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
      const picker = linking.getByRole('combobox', { name: 'Workout', exact: true });
      await expect(picker).toBeVisible();
      await expect(linking.getByRole('button', { name: 'Create from recording' })).toBeVisible();
      await picker.selectOption(plannedId);
      await expect(linking.locator('[aria-live="polite"]')).toContainText('Running · Road running');
      await linking.getByRole('button', { name: 'Link workout', exact: true }).press('Enter');
      await expect(linking).toHaveCount(0);
      await page.reload();
      const card = page.getByRole('button', { name: 'Open Planned road run', exact: true });
      await expect(card).toContainText('Apple Health linked');
      await expect(
        page.getByRole('button', { name: 'Open activity Running', exact: true }),
      ).toHaveCount(0);
      const readState = async () => {
        const read = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
        await expect(read).toBeOK();
        return ((await read.json()) as { state: WorkspaceState }).state;
      };
      const state = await readState();
      const recording = state.activities.find(
        (r) => r.externalId === 'apple-health:' + watch.uuid,
      )!;
      expect(recording.sportSubgroup).toBeNull();
      const planned = state.workouts.find((w) => w.id === plannedId)!;
      expect(planned).toMatchObject({
        sportSubgroup: 'street_running',
        completion: { activityId: recording.id, linkMethod: 'manual', durationSeconds: 7200 },
      });

      const details = await openActivityInActivities(page, date, 'Running');
      await details.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('button', { name: 'Correct sport' }).click();
      const editor = page.getByRole('dialog', { name: 'Edit sport' });
      await editor.getByRole('combobox', { name: 'Sport subgroup' }).selectOption('trail_running');
      await editor.getByRole('button', { name: 'Save sport' }).click();
      await expect(editor).toHaveCount(0);
      const corrected = await readState();
      expect(corrected.activities.find((r) => r.id === recording.id)?.sportSubgroup).toBe(
        'trail_running',
      );
      expect(corrected.workouts.find((w) => w.id === plannedId)).toEqual(planned);

      await page.goto(`/calendar?date=${date}`);
      await expect(card).toContainText('Apple Health linked');
      const week = page.locator('[data-week-start]').filter({ has: card });
      const hours = week.getByRole('button', { name: /^Duration:/ });
      await expect(hours).toContainText('Recorded 2 h');
      await expect(hours).toHaveAccessibleDescription(/1 recorded and/);
    } finally {
      await upload({ eliminati: [watch.uuid] });
      const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      const planned = (await workspace.json()).state.workouts.find(
        (workout: { id: string }) => workout.id === plannedId,
      );
      if (planned)
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id: plannedId,
          expectedRevision: planned.revision,
        });
    }
  });
}

async function linkUsingMore(page: Page) {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page
    .getByRole('dialog', { name: 'More actions' })
    .getByRole('button', { name: 'Link a workout' })
    .click();
}
async function openActivityInActivities(page: Page, date: string, title: string) {
  await page.goto('/activities');
  await chooseHistoryDate(page, date);
  const row = page.getByRole('row').filter({ has: page.locator(`time[datetime="${date}"]`) });
  await row.getByRole('button', { name: `View ${title}`, exact: true }).click();
  return page.getByRole('dialog', { name: title, exact: true });
}

test('Activities opens the link window and creates a workout from the activity', async ({
  page,
  baseURL,
}) => {
  const date = randomDate();
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'hiking',
    inizio: `${date}T08:00:00Z`,
    fine: `${date}T10:00:00Z`,
    durata_s: 7200,
    distanza_m: 9000,
  });
  await signIn(page, 'light');
  const upload = await pairAppleHealth(page, baseURL!);
  const readWorkouts = async () => {
    const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    return (await workspace.json()).state.workouts as Array<Record<string, any>>;
  };
  try {
    await upload({ allenamenti: [watch] });
    const details = await openActivityInActivities(page, date, 'Hiking');
    await expect(details.getByText('Unlinked')).toBeVisible();
    await linkUsingMore(page);
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    await expect(linking.getByText('No compatible unlinked workouts')).toBeVisible();
    await linking.getByRole('button', { name: 'Create from recording' }).click();
    await saveLink(
      page,
      page.getByRole('dialog', { name: 'Create from recording' }),
      'Create & link',
    );
    await expect(linking).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'More actions' })).toBeHidden();
    await expect(details.getByRole('link', { name: 'Linked to Hiking' })).toBeVisible();

    const created = (await readWorkouts()).filter((workout) => workout.title === 'Hiking');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      sport: 'hiking',
      schedule: { kind: 'independent', date },
      completion: { status: 'completed', durationSeconds: 7200, distanceMeters: 9000 },
    });
    expect(created[0]!.completion.activityId).toEqual(expect.any(String));
  } finally {
    await upload({ eliminati: [watch.uuid] });
    for (const workout of (await readWorkouts()).filter((item) => item.title === 'Hiking'))
      await ownerCommand(page, baseURL!, {
        action: 'workout.delete',
        id: workout.id,
        expectedRevision: workout.revision,
      });
  }
});

test('Activities links to a workout and lists the same-day workout first', async ({
  page,
  baseURL,
}) => {
  const date = randomDate();
  const yearEarlier = `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'hiking',
    inizio: `${date}T08:00:00Z`,
    fine: `${date}T10:00:00Z`,
    durata_s: 7200,
  });
  await signIn(page, 'light');
  const upload = await pairAppleHealth(page, baseURL!);
  const earlierId = randomUUID();
  const sameDayId = randomUUID();
  const readWorkout = async (id: string, day: string) => {
    const workspace = await page.request.get(`/api/workspace?from=${day}&to=${day}`);
    return (await workspace.json()).state.workouts.find(
      (workout: { id: string }) => workout.id === id,
    ) as Record<string, any> | undefined;
  };
  try {
    await upload({ allenamenti: [watch] });
    for (const [id, title, day] of [
      [earlierId, 'Hike a year earlier', yearEarlier],
      [sameDayId, 'Hike the same day', date],
    ] as const)
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: { id, title, sport: 'hiking', schedule: { kind: 'independent', date: day } },
      });
    const details = await openActivityInActivities(page, date, 'Hiking');
    await linkUsingMore(page);
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    const options = linking
      .getByRole('combobox', { name: 'Workout', exact: true })
      .locator('option');
    await expect(options).toHaveCount(3);
    await expect(options.nth(1)).toHaveText(/^Same day · .* · Hike the same day/);
    await expect(options.nth(2)).toHaveText(/^(?!Same day).* · Hike a year earlier/);
    await linking.getByRole('combobox', { name: 'Workout', exact: true }).selectOption(sameDayId);
    await saveLink(page, linking, 'Link workout');
    await expect(page.getByRole('dialog', { name: 'More actions' })).toBeHidden();
    await expect(details.getByRole('link', { name: 'Linked to Hike the same day' })).toBeVisible();
    expect((await readWorkout(sameDayId, date))!.completion.activityId).toEqual(expect.any(String));
    expect((await readWorkout(earlierId, yearEarlier))!.completion).toBeNull();

    const actions = await openRecordActions(page);
    await actions.getByRole('button', { name: 'Unlink activity' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Unlink activity' }).click();
    await expect(actions).toBeHidden();
    await expect(details.getByText('Unlinked', { exact: true })).toBeVisible();
    await expect(details.getByRole('button', { name: 'More actions' })).toBeFocused();
    expect((await readWorkout(sameDayId, date))!.completion).toBeNull();
  } finally {
    await upload({ eliminati: [watch.uuid] });
    for (const [id, day] of [
      [earlierId, yearEarlier],
      [sameDayId, date],
    ] as const) {
      const workout = await readWorkout(id, day);
      if (workout)
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id,
          expectedRevision: workout.revision,
        });
    }
  }
});

test('a workout with no compatible activity points to the import pages and to Activities', async ({
  page,
  baseURL,
}) => {
  const date = randomDate();
  const workoutId = randomUUID();
  await signIn(page, 'light');
  const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
  const { selected } = (await workspace.json()).activitySources as { selected: string[] };
  try {
    await ownerCommand(page, baseURL!, {
      action: 'workout.create',
      values: {
        id: workoutId,
        title: 'Open water swim',
        sport: 'swimming',
        schedule: { kind: 'independent', date },
      },
    });
    await page.goto(`/calendar?date=${date}&workout=${workoutId}`);
    await page.getByRole('button', { name: 'More actions' }).click();
    await page
      .getByRole('dialog', { name: 'More actions' })
      .getByRole('button', { name: 'Link an activity', exact: true })
      .click();
    const linking = page.getByRole('dialog', { name: 'Link an activity', exact: true });
    await expect(linking.getByText('No compatible unlinked activities')).toBeVisible();
    await expect(linking.getByRole('link', { name: 'Review recent activities' })).toHaveAttribute(
      'href',
      '/activities',
    );
    const pages: Record<string, [string, string]> = {
      garmin: ['Open Garmin import', '/garmin'],
      'apple-health': ['Open Apple Health', '/apple-health'],
    };
    await expect(linking.getByRole('link')).toHaveCount(selected.length + 1);
    for (const source of selected)
      await expect(linking.getByRole('link', { name: pages[source]![0] })).toHaveAttribute(
        'href',
        pages[source]![1],
      );
  } finally {
    const read = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    const created = (await read.json()).state.workouts.find(
      (workout: { id: string }) => workout.id === workoutId,
    );
    if (created)
      await ownerCommand(page, baseURL!, {
        action: 'workout.delete',
        id: workoutId,
        expectedRevision: created.revision,
      });
  }
});

test('an activity with an unresolved sport is not offered a created workout', async ({
  page,
  baseURL,
}) => {
  const date = randomDate();
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'zz_unknown_sport',
    inizio: `${date}T08:00:00Z`,
    fine: `${date}T10:00:00Z`,
    durata_s: 7200,
  });
  await signIn(page, 'light');
  const upload = await pairAppleHealth(page, baseURL!);
  try {
    await upload({ allenamenti: [watch] });
    await page.goto(`/calendar?date=${date}`);
    await page.locator('button[aria-label^="Open activity"]').first().click();
    const details = page.getByRole('dialog');
    await expect(details.getByText('Resolve the imported sport before linking.')).toBeVisible();
    await expect(details.getByRole('button', { name: 'Link a workout' })).toHaveCount(0);
    await expect(details.getByRole('button', { name: 'Create from recording' })).toHaveCount(0);
    await details.getByRole('button', { name: 'Correct sport' }).click();
    await expect(page.getByRole('dialog', { name: 'Edit sport' })).toBeVisible();
  } finally {
    await upload({ eliminati: [watch.uuid] });
  }
});

test(
  'linked run keeps its watch facts through dirty close, resize, refusal and feedback retry',
  { tag: '@smoke' },
  async ({ page, baseURL }) => {
    const date = randomDate(),
      id = randomUUID();
    const watch = appleWorkout(1, {
      uuid: randomUUID(),
      fonte: 'Watchletic',
      inizio: date + 'T09:00:00Z',
      fine: date + 'T10:22:00Z',
      durata_s: 4920,
      distanza_m: 13700,
    });
    await signIn(page, 'light');
    const upload = await pairAppleHealth(page, baseURL!);
    async function read() {
      const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
      const { state }: { state: WorkspaceState } = await response.json();
      return state.workouts.find((w) => w.id === id);
    }
    try {
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: {
          id,
          title: 'Test AeT',
          sport: 'running',
          durationSeconds: 5100,
          schedule: { kind: 'independent', date },
        },
      });
      await upload({ allenamenti: [watch] });
      const before = await read();
      expect(before?.completion).toMatchObject({
        source: 'apple-health',
        durationSeconds: 4920,
        distanceMeters: 13700,
      });
      await page.goto('/calendar?date=' + date + '&workout=' + id);
      const panel = page.getByRole('complementary', { name: 'Workout details' });
      const note = panel.getByLabel(/Personal note/);
      await expect(panel).toContainText('82 min');
      await expect(panel).toContainText('3 min under plan');
      await panel.getByRole('button', { name: 'Effort 3 of 10' }).click();
      await note.fill('Flat route, steady run');
      await note.press('Escape');
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
      for (const width of [1536, 1535, 320]) {
        await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
        await expect(page.getByRole('dialog', { name: 'Workout details' })).toHaveCount(
          width === 1536 ? 0 : 1,
        );
        await expect(note).toHaveValue('Flat route, steady run');
      }
      const route = '**/api/plugins/training/mutate';
      const keys: string[] = [];
      await page.route(route, (intercept) => {
        keys.push(intercept.request().postDataJSON().idempotencyKey);
        return keys.length === 1
          ? intercept.fulfill({ status: 422, json: { error: 'No change saved' } })
          : intercept.continue();
      });
      await panel.getByRole('button', { name: 'Save feedback' }).click();
      await expect(note).toHaveValue('Flat route, steady run');
      await panel.getByRole('button', { name: 'Retry feedback' }).click();
      await expect.poll(async () => (await read())?.completion?.rpe).toBe(3);
      await expect(panel.getByRole('button', { name: 'Save feedback' })).toBeDisabled();
      expect(keys).toEqual([expect.any(String), keys[0]]);
      await page.reload();
      await expect(panel.locator('.completion-notes')).toHaveText('Flat route, steady run');
      await panel.getByRole('button', { name: 'Edit note' }).click();
      await expect(note).toHaveValue('Flat route, steady run');
      expect((await read())?.completion).toEqual({
        ...before?.completion,
        notes: 'Flat route, steady run',
        rpe: 3,
      });
      await panel.getByRole('button', { name: 'More actions' }).click();
      const more = page.getByRole('dialog', { name: 'More actions' });
      await more.getByRole('button', { name: 'Unlink activity' }).click();
      await page.getByRole('button', { name: 'Keep linked' }).click();
      await more.getByRole('button', { name: 'Done' }).click();
      expect(keys).toHaveLength(2);

      // A newer note on a second device requires an explicit choice, and
      // the inline editor stays usable after the reviewed save.
      await note.fill('Steady finish');
      const current = await read();
      await ownerCommand(page, baseURL!, {
        action: 'workout.complete',
        id,
        expectedRevision: current!.revision,
        values: {
          status: 'completed',
          performedDate: current!.completion!.performedDate,
          notes: 'Easy finish',
        },
      });
      await panel.getByRole('button', { name: 'Save feedback' }).click();
      await panel.getByRole('button', { name: 'Reload saved data' }).click();
      const reviewed = panel.getByRole('button', { name: 'Save reviewed changes' });
      await expect(reviewed).toBeDisabled();
      const completionAction = panel.getByRole('button', { name: 'Edit completion' });
      await expect(completionAction).toHaveCount(0);
      await expect(panel).toContainText('Easy finish');
      await panel.getByLabel('Keep for Notes').selectOption('draft');
      await reviewed.click();
      await expect(panel.locator('.completion-notes')).toHaveText('Steady finish');
      await expect(reviewed).toHaveCount(0);
      await panel.getByRole('button', { name: 'More actions' }).click();
      await expect(more.getByRole('button', { name: 'Edit completion' })).toBeEnabled();
      await more.getByRole('button', { name: 'Done' }).click();
      await panel.getByRole('button', { name: 'Effort 4 of 10' }).click();
      await panel.getByRole('button', { name: 'Save feedback' }).click();
      await expect
        .poll(async () => (await read())?.completion)
        .toEqual({
          ...before?.completion,
          notes: 'Steady finish',
          rpe: 4,
        });
    } finally {
      await upload({ eliminati: [watch.uuid] });
      const saved = await read();
      if (saved && !saved.completion)
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id,
          expectedRevision: saved.revision,
        });
    }
  },
);

test('two same-day plans show exact differences and only the confirmed workout changes', async ({
  page,
  baseURL,
}) => {
  const date = randomDate(),
    easy = randomUUID(),
    steady = randomUUID();
  const watch = appleWorkout(1, {
    uuid: randomUUID(),
    attivita: 'running',
    fonte: 'Watchletic',
    inizio: date + 'T09:24:00Z',
    fine: date + 'T10:16:50Z',
    durata_s: 3170,
    distanza_m: 10000,
  });
  await signIn(page, 'light');
  const upload = await pairAppleHealth(page, baseURL!);
  const read = async () => {
    const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
    const { state }: { state: WorkspaceState } = await response.json();
    return state.workouts.filter((w) => w.id === easy || w.id === steady);
  };
  try {
    await upload({ allenamenti: [watch] });
    for (const [id, title, durationSeconds, distanceMeters] of [
      [easy, 'Easy road run', 3000, 9000],
      [steady, 'Steady 10K', 3300, 10000],
    ] as const) {
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: {
          id,
          title,
          sport: 'running',
          durationSeconds,
          distanceMeters,
          schedule: { kind: 'independent', date },
        },
      });
    }
    const before = await read();
    const details = await openActivityInActivities(page, date, 'Running');
    const link = page.getByRole('dialog', { name: 'Review link', exact: true });
    const review = details.getByRole('button', { name: /Easy road run/ });
    await expect(review).toContainText('2:50 longer');
    await review.click();
    await expect(link.getByRole('heading', { name: 'Easy road run' })).toBeVisible();
    const originalSize = page.viewportSize()!;
    await page.setViewportSize({ width: 1536, height: 900 });
    await expect(link.getByRole('heading', { name: 'Easy road run' })).toBeVisible();
    await link.getByRole('button', { name: 'Keep unlinked' }).click();
    const dock = page.getByRole('complementary', { name: 'Running', exact: true });
    await expect(dock.getByRole('button', { name: /Easy road run/ })).toBeFocused();
    await page.setViewportSize({ width: 1535, height: 900 });
    await expect(review).toBeFocused();
    await page.setViewportSize(originalSize);
    expect(await read()).toEqual(before);
    await details.getByRole('button', { name: /Steady 10K/ }).click();
    await expect(link.getByRole('heading', { name: 'Steady 10K' })).toBeVisible();
    await expect(link).toContainText('2:10 shorter · Same distance');
    await link.getByRole('button', { name: 'Link workout', exact: true }).click();
    await expect(details.getByRole('link', { name: 'Linked to Steady 10K' })).toBeVisible();
    await details.getByRole('button', { name: 'Unlink activity' }).click();
    const keep = page.getByRole('button', { name: 'Keep linked' });
    await expect(keep).toBeFocused();
    await keep.click();
    const after = await read();
    expect(after.find((w) => w.id === easy)).toEqual(before.find((w) => w.id === easy));
    expect(after.find((w) => w.id === steady)?.completion).toMatchObject({
      durationSeconds: 3170,
      distanceMeters: 10000,
      linkMethod: 'manual',
    });
    await page.goto('/calendar?date=' + date + '&workout=' + steady);
    const panel = page.getByRole('complementary', { name: 'Workout details' });
    await expect(panel).toContainText('Linked manually');
    await panel.getByRole('button', { name: /Apple Health.*Read-only/ }).click();
    await expect(page.getByRole('dialog', { name: 'Running', exact: true })).toContainText('52:50');
  } finally {
    await upload({ eliminati: [watch.uuid] });
    // Deleting one of two workouts on the same day can resequence its sibling.
    for (const id of [steady, easy]) {
      const w = (await read()).find((item) => item.id === id);
      if (w && !w.completion)
        await ownerCommand(page, baseURL!, {
          action: 'workout.delete',
          id: w.id,
          expectedRevision: w.revision,
        });
    }
  }
});
