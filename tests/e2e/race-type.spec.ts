import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';

const storedEvent = async (page: Page, id: string, date: string) => {
  const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
  const { events } = (await response.json()).state;
  return events.find((candidate: { id: string }) => candidate.id === id);
};
const deleteEvent = async (page: Page, baseURL: string, id: string, date: string) => {
  const event = await storedEvent(page, id, date);
  if (event)
    await ownerCommand(page, baseURL, {
      action: 'event.delete',
      id,
      expectedRevision: event.revision,
    });
};
const tabNames = (page: Page) => page.getByRole('tablist', { name: 'Race views' }).getByRole('tab');

for (const theme of ['light', 'dark']) {
  test(`a road race added from Races opens on Overview with road preparation (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const title = `Lakeside 10K ${randomUUID().slice(0, 8)}`;
    const date = '2031-03-14';
    let createdId = '';
    try {
      await page.goto('/races');
      await page.getByRole('button', { name: 'Add a race', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
      const raceType = dialog.getByLabel('Race type');
      await expect(raceType).toHaveValue('trail');
      await expect(raceType.locator('option')).toHaveText(['Trail', 'Road', 'Cycling']);
      await dialog.getByLabel('Event type').selectOption('goal');
      await expect(raceType).toHaveCount(0);
      await dialog.getByLabel('Event type').selectOption('race');
      await dialog.getByLabel('Title').fill(title);
      await dialog.getByLabel('Date').fill(date);
      await raceType.selectOption('road');
      await dialog.screenshot({
        path: `.runtime/browser/race-type-form-${theme}-${info.project.name}.png`,
      });
      await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await expect(tabNames(page)).toHaveText(['Overview', 'Preparation', 'Season planner']);
      await expect(page.getByRole('tab', { name: 'Course', exact: true })).toHaveCount(0);
      await expect(page.getByRole('tab', { name: 'Race day', exact: true })).toHaveCount(0);
      await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveCount(0);
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByText('Explore the course')).toHaveCount(0);
      await page.getByRole('button', { name: 'Set a goal', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Preparation', exact: true })).toBeVisible();
      await expect(page.getByLabel('Target')).toBeVisible();
      await expect(page.getByLabel('Briefing')).toBeVisible();
      await expect(page.locator('details.race-fold')).toHaveCount(0);
      await expect(
        page.getByText('No pace or passing times yet. Your agent writes them.'),
      ).toBeVisible();
      await page.screenshot({
        path: `.runtime/browser/race-type-road-${theme}-${info.project.name}.png`,
      });

      const selected = page.getByRole('combobox', { name: 'Race', exact: true });
      const createdTitle = await selected.locator('option:checked').textContent();
      expect(createdTitle).toContain(title);
      createdId = new URL(page.url()).searchParams.get('race')!;
      expect((await storedEvent(page, createdId, date)).raceType).toBe('road');
    } finally {
      if (createdId) await deleteEvent(page, baseURL!, createdId, date);
    }
  });
}

test('a race added with the default type is stored as a trail race and keeps its four tabs', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const title = `Ridge Sky ${randomUUID().slice(0, 8)}`;
  const date = '2031-03-15';
  let createdId = '';
  try {
    await page.goto('/races');
    await page.getByRole('button', { name: 'Add a race', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByLabel('Date').fill(date);
    await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tabNames(page)).toHaveText([
      'Overview',
      'Course',
      'Preparation',
      'Race day',
      'Season planner',
    ]);
    createdId = new URL(page.url()).searchParams.get('race')!;
    expect((await storedEvent(page, createdId, date)).raceType).toBe('trail');
  } finally {
    if (createdId) await deleteEvent(page, baseURL!, createdId, date);
  }
});

test('the Calendar event window sets and changes the type of an existing race, and clears it for a goal', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const title = `Harbour Half ${randomUUID().slice(0, 8)}`;
  const date = '2031-05-09';
  const id = randomUUID();
  const dialog = page.getByRole('dialog').last();
  const openEditor = async () => {
    await page.getByRole('button', { name: `Open event ${title}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
  };
  const saveWith = async (raceType: string) => {
    await openEditor();
    await dialog.getByLabel('Race type').selectOption(raceType);
    await dialog.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  try {
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, title, date, kind: 'race' },
    });
    await page.goto(`/calendar?date=${date}`);
    await openEditor();
    await expect(dialog.getByLabel('Race type')).toHaveValue('trail');
    await dialog.getByLabel('Notes').fill('Only the notes change.');
    await dialog.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect
      .poll(async () => (await storedEvent(page, id, date)).notes)
      .toBe('Only the notes change.');
    expect(await storedEvent(page, id, date)).not.toHaveProperty('raceType');

    await saveWith('road');
    await expect.poll(async () => (await storedEvent(page, id, date)).raceType).toBe('road');
    await saveWith('trail');
    await expect.poll(async () => (await storedEvent(page, id, date)).raceType).toBe('trail');

    await saveWith('road');
    await expect.poll(async () => (await storedEvent(page, id, date)).raceType).toBe('road');
    await openEditor();
    await dialog.getByLabel('Event type').selectOption('goal');
    await dialog.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(async () => (await storedEvent(page, id, date)).kind).toBe('goal');
    expect(await storedEvent(page, id, date)).not.toHaveProperty('raceType');
  } finally {
    await deleteEvent(page, baseURL!, id, date);
  }
});

test('a road race shows its plan and sends the addresses of absent tabs to Preparation, and a trail race shows what was stored', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const title = `Canal 10K ${randomUUID().slice(0, 8)}`;
  const date = '2031-06-08';
  const id = randomUUID();
  try {
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, title, date, kind: 'race', raceType: 'road' },
    });
    await ownerCommand(page, baseURL!, {
      action: 'racePlan.create',
      values: {
        eventId: id,
        target: 'Under 50 minutes',
        briefing: 'Hold 5:00 per km and push the last 2 km.',
        startTime: '08:30',
        pacing: [{ fromMeters: 0, toMeters: 5000, effort: '5:00 per km, 25:00 at 5 km' }],
      },
    });

    await page.goto(`/races?race=${id}`);
    await expect(tabNames(page)).toHaveText(['Overview', 'Preparation', 'Season planner']);
    await expect(page.getByLabel('Target')).toHaveValue('Under 50 minutes');
    await expect(page.getByLabel('Briefing')).toHaveValue(
      'Hold 5:00 per km and push the last 2 km.',
    );
    await expect(page.getByText('Start at 08:30.')).toBeVisible();
    await page.getByText('Pacing by section').click();
    await expect(page.locator('.race-pacing input')).toHaveValue('5:00 per km, 25:00 at 5 km');

    for (const tab of ['course', 'race-day', 'scenarios', 'nutrition', 'race-card', 'review']) {
      await page.goto(`/races?race=${id}&tab=${tab}`);
      await expect(page.getByRole('tab', { name: 'Preparation', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByLabel('Target')).toHaveValue('Under 50 minutes');
    }

    const event = await storedEvent(page, id, date);
    await ownerCommand(page, baseURL!, {
      action: 'event.update',
      id,
      expectedRevision: event.revision,
      values: { raceType: 'trail' },
    });
    await page.goto(`/races?race=${id}`);
    await expect(tabNames(page)).toHaveText([
      'Overview',
      'Course',
      'Preparation',
      'Race day',
      'Season planner',
    ]);
    await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
    await expect(page.getByLabel('Target')).toHaveValue('Under 50 minutes');
    await expect(page.getByText('Start at 08:30.')).toHaveCount(0);
    await expect(page.locator('details.race-fold')).toHaveCount(3);
    await page.getByRole('tab', { name: 'Race day', exact: true }).click();
    await expect(page.getByText('Start 08:30')).toBeVisible();
  } finally {
    await deleteEvent(page, baseURL!, id, date);
  }
});

test('a road race gets Analysis and Review once its date has come', async ({ page, baseURL }) => {
  await signIn(page, 'light');
  const pastTitle = `Spring 10K ${randomUUID().slice(0, 8)}`;
  const pastId = randomUUID();
  const pastDate = '2020-04-12';
  try {
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id: pastId, title: pastTitle, date: pastDate, kind: 'race', raceType: 'road' },
    });
    await page.goto(`/races?race=${pastId}`);
    await expect(tabNames(page)).toHaveText([
      'Overview',
      'Analysis',
      'Preparation',
      'Review',
      'Season planner',
    ]);
    await page.getByRole('tab', { name: 'Analysis', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'No recording linked' })).toBeVisible();
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.goto(`/races?race=${pastId}&tab=review`);
    await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  } finally {
    await deleteEvent(page, baseURL!, pastId, pastDate);
  }
});

test('the Calendar names its race link after Preparation for a road race and after the course for a trail race', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const date = '2031-07-12';
  const suffix = randomUUID().slice(0, 8);
  const races = [
    {
      id: randomUUID(),
      title: `Quay 10K ${suffix}`,
      raceType: 'road',
      link: 'Open race preparation',
    },
    {
      id: randomUUID(),
      title: `Ridge 30K ${suffix}`,
      raceType: 'trail',
      link: 'Open course analysis',
    },
  ];
  const dialog = page.getByRole('dialog').last();
  try {
    for (const { id, title, raceType } of races)
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, title, date, kind: 'race', raceType },
      });
    await page.goto(`/calendar?date=${date}`);
    for (const { id, title, link } of races) {
      await page.getByRole('button', { name: `Open event ${title}`, exact: true }).click();
      await expect(dialog.getByRole('link', { name: link, exact: true })).toHaveAttribute(
        'href',
        `/races?race=${id}`,
      );
      await expect(
        dialog.getByRole('link', { name: /^Open (race preparation|course analysis)$/ }),
      ).toHaveCount(1);
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  } finally {
    for (const { id } of races) await deleteEvent(page, baseURL!, id, date);
  }
});

test('a road race names the agent in its empty pacing line only while Agent Bridge is enabled', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const title = `Pier 5K ${randomUUID().slice(0, 8)}`;
  const date = '2031-08-09';
  const id = randomUUID();
  try {
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, title, date, kind: 'race', raceType: 'road' },
    });
    await page.goto(`/races?race=${id}`);
    await expect(
      page.getByText('No pace or passing times yet. Your agent writes them.'),
    ).toBeVisible();

    await page.route('**/api/workspace?*', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: {
          ...body,
          plugins: body.plugins.map((plugin: { id: string }) =>
            plugin.id === 'agent-bridge' ? { ...plugin, enabled: false } : plugin,
          ),
        },
      });
    });
    await page.goto(`/races?race=${id}`);
    await expect(page.getByText('No pace or passing times yet.', { exact: true })).toBeVisible();
    await expect(page.getByText(/Your agent writes them/)).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await deleteEvent(page, baseURL!, id, date);
  }
});
