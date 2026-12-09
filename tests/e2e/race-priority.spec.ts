import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { courseRace } from '../fixtures/race-analysis';
import { createRace, ownerCommand, signIn } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test(`a race added with a priority shows it in the race selector (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const existingId = await createRace(page, baseURL!);
    const suffix = randomUUID().slice(0, 8);
    const prioritizedTitle = `Valley Trail 30 ${suffix}`;
    const unprioritizedTitle = `Lakeside 10K ${suffix}`;
    try {
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id: randomUUID(), title: unprioritizedTitle, date: '2031-03-07', kind: 'race' },
      });
      await page.goto(`/races?race=${existingId}`);
      await page.getByRole('button', { name: 'Add a race', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
      const priority = dialog.getByLabel('Priority');
      await expect(priority).toHaveValue('');
      await expect(priority.locator('option')).toHaveText([
        'Not set',
        'A · Main goal',
        'B · Important race',
        'C · Training race',
      ]);

      await priority.selectOption('A');
      await dialog.getByLabel('Event type').selectOption('goal');
      await expect(priority).toHaveCount(0);
      await dialog.getByLabel('Event type').selectOption('race');
      await expect(priority).toHaveValue('A');

      await dialog.getByLabel('Title').fill(prioritizedTitle);
      await dialog.getByLabel('Date').fill('2031-04-04');
      await priority.selectOption('B');
      await dialog.screenshot({
        path: `.runtime/browser/race-priority-form-${theme}-${info.project.name}.png`,
      });
      await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      const selector = page.getByRole('combobox', { name: 'Race', exact: true });
      await expect(selector.locator('option:checked')).toContainText(`${prioritizedTitle} · `);
      await expect(selector.locator('option:checked')).toContainText(/· B$/);
      await expect(selector.getByRole('option', { name: /· B · Important race$/ })).toHaveCount(1);
      await expect(selector.locator('option', { hasText: unprioritizedTitle })).not.toContainText(
        /· [ABC]$/,
      );
      const box = (await selector.boundingBox())!;
      await page.screenshot({
        path: `.runtime/browser/race-priority-selector-${theme}-${info.project.name}.png`,
        clip: {
          x: 0,
          y: Math.max(0, box.y - 40),
          width: page.viewportSize()!.width,
          height: box.height + 80,
        },
      });
    } finally {
      for (const day of ['2031-03-07', '2031-04-04', courseRace().date]) {
        const response = await page.request.get(`/api/workspace?from=${day}&to=${day}`);
        const { events } = (await response.json()).state;
        for (const event of events.filter(
          (candidate: { id: string; title: string }) =>
            [prioritizedTitle, unprioritizedTitle].includes(candidate.title) ||
            candidate.id === existingId,
        ))
          await ownerCommand(page, baseURL!, {
            action: 'event.delete',
            id: event.id,
            expectedRevision: event.revision,
          });
      }
    }
  });
}

test('the Calendar event window sets, changes and clears the priority of an existing race', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const suffix = randomUUID().slice(0, 8);
  const title = `Ridge Sky ${suffix}`;
  const date = '2031-05-02';
  const id = randomUUID();
  const storedEvent = async () => {
    const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    const { events } = (await response.json()).state;
    const event = events.find((candidate: { id: string }) => candidate.id === id);
    return event && { kind: event.kind, priority: event.priority };
  };
  const dialog = page.getByRole('dialog').last();
  const saveWith = async (priority: string) => {
    await page.getByRole('button', { name: `Open event ${title}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.getByLabel('Priority').selectOption(priority);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  try {
    await ownerCommand(page, baseURL!, {
      action: 'event.create',
      values: { id, title, date, kind: 'race' },
    });
    await page.goto(`/calendar?date=${date}`);
    await page.getByRole('button', { name: `Open event ${title}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dialog.getByLabel('Priority')).toHaveValue('');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await saveWith('A');
    await expect.poll(storedEvent).toEqual({ kind: 'race', priority: 'A' });
    await saveWith('C');
    await expect.poll(storedEvent).toEqual({ kind: 'race', priority: 'C' });
    await saveWith('');
    await expect.poll(storedEvent).toEqual({ kind: 'race' });

    await saveWith('B');
    await expect.poll(storedEvent).toEqual({ kind: 'race', priority: 'B' });
    await page.getByRole('button', { name: `Open event ${title}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.getByLabel('Event type').selectOption('goal');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(storedEvent).toEqual({ kind: 'goal' });
  } finally {
    const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
    const { events } = (await response.json()).state;
    for (const event of events.filter((candidate: { id: string }) => candidate.id === id))
      await ownerCommand(page, baseURL!, {
        action: 'event.delete',
        id: event.id,
        expectedRevision: event.revision,
      });
  }
});
