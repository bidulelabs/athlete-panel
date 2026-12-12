import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { ownerCommand, signIn } from './race-helpers';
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
    const readWorkouts = async () => {
      const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
      return (await workspace.json()).state.workouts as Array<Record<string, any>>;
    };
    try {
      await upload({ allenamenti: [watch] });

      await page.goto(`/calendar?date=${date}`);
      await page.getByRole('button', { name: 'Open activity Hiking', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Hiking', exact: true })
        .getByRole('button', { name: 'Link a workout', exact: true })
        .click();
      const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
      await expect(linking.getByText('No compatible unlinked workouts')).toBeVisible();
      await expect(
        linking.getByText(
          /Schedule a workout with a matching sport group and subgroup before linking, or create one/,
        ),
      ).toBeVisible();
      await linking.screenshot({
        path: `.runtime/browser/create-workout-from-activity-${theme}.png`,
      });
      await linking.getByRole('button', { name: 'Create a workout from this activity' }).click();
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

test('an activity with a compatible workout offers the same button below the list', async ({
  page,
  baseURL,
}) => {
  const date = randomDate();
  const plannedDate = new Date(Date.parse(date) + 3 * 86400000).toISOString().slice(0, 10);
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
  const { token } = await pair.json();
  const upload = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
  const plannedId = randomUUID();
  try {
    await ownerCommand(page, baseURL!, {
      action: 'workout.create',
      values: {
        id: plannedId,
        title: 'Planned ridge hike',
        sport: 'hiking',
        schedule: { kind: 'independent', date: plannedDate },
      },
    });
    await upload({ allenamenti: [watch] });

    await page.goto(`/calendar?date=${date}`);
    await page.getByRole('button', { name: 'Open activity Hiking', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Hiking', exact: true })
      .getByRole('button', { name: 'Link a workout', exact: true })
      .click();
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    await expect(linking.getByRole('combobox', { name: 'Workout', exact: true })).toBeVisible();
    await expect(
      linking.getByRole('button', { name: 'Create a workout from this activity' }),
    ).toBeVisible();
  } finally {
    await upload({ eliminati: [watch.uuid] });
    const workspace = await page.request.get(
      `/api/workspace?from=${plannedDate}&to=${plannedDate}`,
    );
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
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL! },
    data: {},
  });
  const { token } = await pair.json();
  const upload = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
  const readWorkouts = async () => {
    const workspace = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    return (await workspace.json()).state.workouts as Array<Record<string, any>>;
  };
  try {
    await upload({ allenamenti: [watch] });
    const details = await openActivityInActivities(page, date, 'Hiking');
    await expect(details.getByText('No workout linked.')).toBeVisible();
    await details.getByRole('button', { name: 'Link a workout', exact: true }).click();
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    await expect(linking.getByText('No compatible unlinked workouts')).toBeVisible();
    await linking.getByRole('button', { name: 'Create a workout from this activity' }).click();
    await expect(linking).toHaveCount(0);
    await expect(details.getByText('Linked to Hiking')).toBeVisible();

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
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL! },
    data: {},
  });
  const { token } = await pair.json();
  const upload = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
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
    await details.getByRole('button', { name: 'Link a workout', exact: true }).click();
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    const options = linking
      .getByRole('combobox', { name: 'Workout', exact: true })
      .locator('option');
    await expect(options).toHaveCount(3);
    await expect(options.nth(1)).toHaveText(/^Same day · .* · Hike the same day/);
    await expect(options.nth(2)).toHaveText(/^(?!Same day).* · Hike a year earlier/);
    await linking.getByRole('combobox', { name: 'Workout', exact: true }).selectOption(sameDayId);
    await linking.getByRole('button', { name: 'Link a workout', exact: true }).click();
    await expect(linking).toHaveCount(0);
    await expect(details.getByText('Linked to Hike the same day')).toBeVisible();
    expect((await readWorkout(sameDayId, date))!.completion.activityId).toEqual(expect.any(String));
    expect((await readWorkout(earlierId, yearEarlier))!.completion).toBeNull();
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
    await page
      .getByRole('complementary', { name: 'Workout details' })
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
  const pair = await page.request.post('/api/plugins/apple-health/issue-token', {
    headers: { Origin: baseURL! },
    data: {},
  });
  const { token } = await pair.json();
  const upload = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/apple-health/workouts', {
      headers: { Authorization: `Bearer ${token}` },
      data: appleBatch(data),
    });
    expect(response.status(), await response.text()).toBe(204);
  };
  try {
    await upload({ allenamenti: [watch] });
    await page.goto(`/calendar?date=${date}`);
    await page.locator('button[aria-label^="Open activity"]').first().click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Link a workout', exact: true })
      .click();
    const linking = page.getByRole('dialog', { name: 'Link workout', exact: true });
    await expect(linking.getByText('No compatible unlinked workouts')).toBeVisible();
    await expect(
      linking.getByRole('button', { name: 'Create a workout from this activity' }),
    ).toHaveCount(0);
    await expect(
      linking.getByText(/Choose it with Edit sport in the activity window/),
    ).toBeVisible();
    await expect(
      linking.getByText(
        /Schedule a workout with a matching sport group and subgroup before linking, or create one/,
      ),
    ).toHaveCount(0);
  } finally {
    await upload({ eliminati: [watch.uuid] });
  }
});
