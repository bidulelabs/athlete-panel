import { ownerCommand } from './race-helpers';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli } from '../support/agent-cli';
import { test, expect } from '@playwright/test';
import { signIn } from '../support/browser-login';
import { pairBrowser } from './pair-agent';

for (const theme of ['dark', 'light']) {
  test(
    'compare, add, correct and undo individual strength sets in ' + theme,
    async ({ page, baseURL, request }) => {
      await signIn(page, theme);
      const id = randomUUID(),
        prior = randomUUID(),
        skipped = randomUUID(),
        next = randomUUID();
      const equipment = [{ equipmentId: 'dumbbells', unitWeightKg: 6, quantity: 2 }];
      const exercise = {
        name: 'Split squat',
        movementId: id,
        sets: 3,
        repetitions: '10 per side',
        equipment,
      };
      async function owner(path: string, data: unknown) {
        const result = await page.request.post('/api/plugins/' + path, {
          headers: { Origin: baseURL! },
          data,
        });
        expect(result.ok(), await result.text()).toBe(true);
        return result.json();
      }
      const create = (id: string, date: string) => ({
        action: 'workout.create',
        values: {
          id,
          title: 'Legs',
          sport: 'fitness_equipment',
          schedule: { kind: 'independent', date },
          exercises: [exercise],
        },
      });
      const from = '2025-03-10',
        to = '2025-03-29',
        date = '2025-03-23';
      await owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [
          create(prior, from),
          create(skipped, '2025-03-16'),
          create(id, date),
          create(next, to),
          {
            action: 'workout.complete',
            id: prior,
            expectedRevision: 1,
            values: { performedDate: from, status: 'partial', reason: 'Stopped early' },
            exerciseSets: [
              {
                exerciseId: 'slot-1',
                exerciseName: exercise.name,
                sets: {
                  perSide: true,
                  reps: [9, 8],
                  details: [9, 8].map(() => ({
                    id: randomUUID(),
                    loadKind: 'external',
                    equipment,
                  })),
                },
              },
            ],
          },
          {
            action: 'workout.complete',
            id: skipped,
            expectedRevision: 1,
            values: { performedDate: '2025-03-16', status: 'skipped' },
          },
        ],
      });
      const { token, grant } = await pairBrowser(page, {
        label: 'Set evidence',
        workoutDates: { from, to },
      });
      async function read() {
        const res = await request.post('/api/agent/strength-history', {
          headers: { Authorization: 'Bearer ' + token },
          data: {
            target: {
              name: exercise.name,
              movementId: id,
              perSide: true,
              measure: 'reps',
              loadKind: 'external',
              equipment,
            },
          },
        });
        expect(res.ok(), await res.text()).toBe(true);
        return (await res.json()).sessions[0].sets[0];
      }
      const inspector = page.locator('.prescription[aria-label="Strength prescription"]');
      const summary = inspector.locator('.strength-history>summary');
      const open = async (day: string, target: string) => {
        await page.goto('/calendar?date=' + day + '&workout=' + target);
        await expect(inspector).toBeVisible();
        const first = inspector.locator('.movement-button').first();
        if ((await first.getAttribute('aria-expanded')) === 'false') await first.click();
      };
      try {
        await open(date, id);
        await expect(summary).toContainText('9, 8 reps per side');
        await summary.focus();
        await page.keyboard.press('Enter');
        await expect(inspector.getByText(/Skipped · No sets recorded/)).toBeVisible();
        await expect(inspector.getByText('12 kg total', { exact: true })).toBeVisible();
        await summary.press('Space');
        await inspector.getByRole('button', { name: 'Log set · Split squat' }).press('Enter');
        const modal = page.getByRole('dialog', { name: 'Log set', exact: true });
        await expect(modal.getByLabel('Weight each · kg')).toHaveValue('');
        await modal.getByLabel('Weight each · kg').fill('6');
        await expect(modal.getByText('2 × 6 kg = 12 kg total')).toBeVisible();
        await modal.getByLabel('Reps per side', { exact: true }).fill('10');
        await modal.getByRole('button', { name: 'Add set' }).click();
        const form = page.getByRole('dialog', { name: 'Log completion' });
        await expect(form.locator('.movement-button').first()).toContainText('10 reps / side');
        await form.getByRole('button', { name: 'Review log' }).click();
        await form.getByRole('button', { name: 'Save completion' }).click();
        await expect(form).toBeHidden();
        await expect.poll(read).toMatchObject({ totalKg: 12, reps: 10 });
        await open(to, next);
        await expect(summary).toContainText('10 reps per side');
        await open(date, id);
        await page.getByRole('button', { name: 'Edit log' }).click();
        const row = form.locator('.movement-button').first();
        if ((await row.getAttribute('aria-expanded')) === 'false') await row.click();
        await form.getByRole('button', { name: 'Edit set 1' }).click();
        const correction = page.getByRole('dialog', { name: 'Edit set', exact: true });
        await correction.getByRole('button', { name: 'Count unknown' }).click();
        await correction.getByLabel('Weight each · kg').fill('7');
        await correction.getByRole('button', { name: 'Save set' }).click();
        const response = page.waitForResponse((r) => r.url().endsWith('/training/mutate'));
        await form.getByRole('button', { name: 'Review log' }).click();
        await form.getByRole('button', { name: 'Save completion' }).click();
        const audit = await (await response).json();
        await expect(form).toBeHidden();
        await open(to, next);
        await expect(summary).toContainText('? reps per side');
        await expect(summary).toContainText('14 kg total');
        expect(await read()).toMatchObject({ totalKg: 14, reps: null });
        await owner('training/undo', { id: audit.id, idempotencyKey: randomUUID() });
        await open(to, next);
        await expect(summary).toContainText('10 reps per side');
        expect(await read()).toMatchObject({ totalKg: 12, reps: 10 });
      } finally {
        await owner('agent-bridge/revoke', { id: grant.id });
      }
    },
  );
}

test('blank dumbbell weights stay unknown and a recorded total survives a reps correction', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  const id = randomUUID(),
    movementId = randomUUID(),
    setId = randomUUID();
  const date = '2025-03-19';
  const equipment = [{ equipmentId: 'dumbbells', quantity: 2 }];
  const exercise = {
    name: 'Dumbbell press',
    movementId,
    sets: 2,
    repetitions: '8',
    equipment,
    weightKg: 12,
  };
  async function owner(path: string, data: unknown) {
    const res = await page.request.post('/api/plugins/training/' + path, {
      headers: { Origin: baseURL! },
      data,
    });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  }
  await owner('mutate', {
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Press practice',
          sport: 'fitness_equipment',
          schedule: { kind: 'independent', date },
          exercises: [exercise],
        },
      },
      {
        action: 'workout.complete',
        id,
        expectedRevision: 1,
        values: { performedDate: date, status: 'completed' },
        exerciseSets: [
          {
            exerciseId: 'slot-1',
            exerciseName: exercise.name,
            sets: {
              reps: [7],
              details: [{ id: setId, loadKind: 'external', equipment, weightKg: 15 }],
            },
          },
        ],
      },
    ],
  });
  await page.goto('/calendar?date=' + date + '&workout=' + id);
  const prescription = page.locator('.inspector .movement-button').first();
  if ((await prescription.getAttribute('aria-expanded')) === 'false') await prescription.click();
  await page.getByRole('button', { name: 'Log set · Dumbbell press' }).click();
  const log = page.getByRole('dialog', { name: 'Log set', exact: true });
  await expect(log.getByLabel('Weight each · kg')).toHaveValue('');
  await expect(log.getByLabel('Total weight · kg')).toHaveCount(0);
  await log.getByLabel('Reps', { exact: true }).fill('8');
  await log.getByRole('button', { name: 'Add set' }).click();
  const form = page.getByRole('dialog', { name: 'Log completion' });
  const row = form.locator('.movement-button').first();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(form.getByText(/Set 2 · 8 reps/)).toContainText('Load unknown');
  const review = form.getByRole('button', { name: 'Review log' });
  await review.click();
  await form.getByText('Feeling, discomfort & limitations').click();
  await form.getByRole('button', { name: 'Hard', exact: true }).click();
  const factors = form.getByRole('group', { name: 'What limited you?' });
  for (const name of ['Legs', 'Heat'])
    await factors.getByRole('button', { name, exact: true }).click();
  await factors.getByText('Add a private note').click();
  await factors.getByLabel('Private feedback note').fill('Private press detail');
  await form.getByRole('button', { name: 'Back to sets' }).click();
  await form.getByRole('button', { name: 'Edit set 1' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit set', exact: true });
  await expect(edit.getByLabel('Total weight · kg')).toHaveValue('15');
  await edit.getByLabel('Reps', { exact: true }).fill('9');
  await edit.getByRole('button', { name: 'Save set' }).click();
  await review.click();
  await form.getByRole('button', { name: 'Save completion' }).click();
  await expect(form).toBeHidden();
  const query = {
    target: {
      name: exercise.name,
      movementId,
      measure: 'reps',
      perSide: false,
      loadKind: 'external',
      equipment,
    },
  };
  const result = await owner('strength-history', query);
  expect(result.sessions[0].sets).toMatchObject([
    { setId, reps: 9, totalKg: 15, equipment },
    { reps: 8, totalKg: null, equipment },
  ]);
  await page.reload();
  await page.getByRole('button', { name: 'Edit log' }).click();
  const expanded = await row.getAttribute('aria-expanded');
  await review.click();
  for (const name of ['Legs', 'Heat'])
    await expect(factors.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  await form.getByRole('button', { name: 'Back to sets' }).click();
  await expect(row).toHaveAttribute('aria-expanded', expanded!);
  if (expanded === 'false') await row.click();
  await expect(form.getByText(/Set 2 · 8 reps/)).toContainText('Load unknown');
  const headers = { Origin: baseURL! };
  const { token, grant } = await pairBrowser(page, {
    label: 'Compare reported sets',
    workoutDates: { from: date, to: date },
  });
  const directory = await mkdtemp(join(tmpdir(), 'strength-cli-'));
  try {
    const config = join(directory, 'agent.json');
    const file = join(directory, 'query.json');
    await writeFile(config, JSON.stringify({ token, url: baseURL }), { mode: 0o600 });
    await writeFile(file, JSON.stringify(query));
    const output = join(directory, 'history.json');
    const read = await cli(baseURL!, config, ['strength-history', '--file', file, '--out', output]);
    expect(await read.done, read.output()).toBe(0);
    const json = await readFile(output, 'utf8');
    expect(json).not.toContain('Private press detail');
    const view = JSON.parse(json);
    expect(view.sessions[0].sets).toEqual(result.sessions[0].sets);
    expect(view.sessions[0].feedback).toMatchObject({
      feeling: 'hard',
      limiters: ['legs', 'heat'],
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
    await page.request.post('/api/plugins/agent-bridge/revoke', {
      headers,
      data: { id: grant.id },
    });
  }
});

test(
  'the 24th exercise stays selected through the sticky action, hold correction and reload',
  { tag: '@smoke' },
  async ({ page, baseURL }, info) => {
    const date = '2024-07-26',
      id = randomUUID();
    await signIn(page, 'dark');
    await page.setViewportSize(
      info.project.name === 'mobile' ? { width: 320, height: 640 } : { width: 1728, height: 1080 },
    );
    await ownerCommand(page, baseURL!, {
      action: 'workout.create',
      values: {
        id,
        title: 'Circuit long · ' + id.slice(0, 6),
        sport: 'fitness_equipment',
        sportSubgroup: 'strength_training',
        schedule: { kind: 'independent', date },
        exercises: Array.from({ length: 24 }, (_, i) => ({
          name: i === 23 ? 'Étirements' : 'Exercise ' + (i + 1),
          sets: 1,
          measure: 'hold',
          repetitions: '30 s',
          loadKind: 'bodyweight',
        })),
      },
    });
    await page.goto('/calendar?date=' + date + '&workout=' + id);
    const inspector = page.getByRole('complementary', { name: 'Workout details' });
    await inspector.getByLabel('Jump to exercise').selectOption('23');
    await expect(inspector.getByRole('button', { name: 'Log set · Étirements' })).toBeInViewport();
    await inspector.getByRole('button', { name: 'Log workout', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Log completion' });
    const bar = form.locator('.movement-bar');
    await expect(bar).toContainText('Étirements');
    await bar.getByRole('button', { name: 'Log set', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Log set', exact: true });
    await editor.getByLabel('Hold · seconds', { exact: true }).fill('27');
    await editor.getByRole('button', { name: 'Add set' }).click();
    const last = form.locator('.movement-button').last();
    await expect(last).toContainText('Draft · 27 s');
    if (info.project.name === 'desktop') {
      for (const width of [1728, 1535, 1536]) {
        await page.setViewportSize({ width, height: 900 });
        await expect
          .poll(() =>
            form.evaluate((node) => Math.abs(node.getBoundingClientRect().right - innerWidth) < 1),
          )
          .toBe(width >= 1536);
        await expect(bar).toContainText('Étirements');
        await expect(bar.getByRole('button', { name: 'Review log' })).toBeInViewport();
        await expect(last).toContainText('Draft · 27 s');
      }
    }
    await expect(last).toHaveAttribute('aria-expanded', 'true');
    await form.getByRole('button', { name: 'Edit set 1' }).click();
    const correction = page.getByRole('dialog', { name: 'Edit set', exact: true });
    await correction.getByLabel('Hold · seconds', { exact: true }).fill('28');
    await correction.getByRole('button', { name: 'Save set' }).click();
    await bar.getByRole('button', { name: 'Review log' }).click();
    await expect(form.getByRole('heading', { name: /Circuit long/ })).toBeInViewport();
    await form.getByText('Check individual sets').click();
    await expect(form.locator('.log-review button').last()).toContainText('28 s');
    await form.getByRole('button', { name: 'Save completion' }).click();
    await expect(form).toBeHidden();
    await page.reload();
    await expect(inspector.locator('.movement-button').last()).toContainText('Logged · 28 s');
    await expect(inspector.locator('.movement-button').first()).toContainText('No sets');
  },
);

test('a mixed-load log retains set order, per-item weights and notes across a stale save', async ({
  page,
  baseURL,
}) => {
  const id = randomUUID(),
    date = '2024-06-11';
  await signIn(page, 'light');
  const name = 'Fentes arrière';
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: {
      id,
      title: 'Renforcement',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      schedule: { kind: 'independent', date },
      exercises: [
        {
          name,
          sets: 3,
          repetitions: '8',
          perSide: true,
          loadKind: 'external',
          equipment: [{ equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 8 }],
        },
      ],
    },
  });
  await page.goto('/calendar?date=' + date + '&workout=' + id);
  const panel = page.getByRole('complementary', { name: 'Workout details' });
  await panel.getByRole('button', { name: 'Log workout', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Log completion' });
  const bar = form.locator('.movement-bar');
  await bar.getByRole('button', { name: 'Log set', exact: true }).click();
  const set = page.locator('.set-editor');
  await set.getByLabel('Reps per side', { exact: true }).fill('8');
  await set.getByLabel(/Weight each/).fill('6');
  await set.getByRole('button', { name: 'Add set' }).click();
  const current = form.locator('.movement-button').first();
  await expect(current).toHaveAttribute('aria-expanded', 'true');
  await form.getByRole('button', { name: 'Repeat last set' }).click();
  await expect(current).toHaveAttribute('aria-expanded', 'true');
  await form.getByRole('button', { name: 'Edit set 2' }).click();
  await set.getByLabel('Reps per side', { exact: true }).fill('7');
  await set.getByRole('button', { name: 'Save set' }).click();
  await bar.getByRole('button', { name: 'Log set', exact: true }).click();
  await set.getByLabel('Reps per side', { exact: true }).fill('9');
  await set.getByLabel(/Weight each/).fill('6.5');
  await expect(set).toContainText('13 kg total');
  await set.getByRole('button', { name: 'Add set' }).click();
  await bar.getByRole('button', { name: 'Review log' }).click();
  await form.getByLabel('Completion notes', { exact: true }).fill('Régulier');
  await ownerCommand(page, baseURL!, {
    action: 'workout.update',
    id,
    expectedRevision: 1,
    values: { title: 'Renforcement révisé' },
  });
  await form.getByRole('button', { name: 'Save completion' }).click();
  await form.getByRole('button', { name: 'Reload saved data' }).click();
  await form.getByRole('button', { name: 'Save reviewed changes' }).click();
  await expect(form).toBeHidden();
  await page.reload();
  await expect(panel).toContainText('Renforcement révisé');
  await expect(panel).toContainText('13 kg total');
  const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
  const { state }: { state: import('@athlete-panel/contracts').WorkspaceState } =
    await response.json();
  const saved = state.workouts.find((w) => w.id === id)?.completion;
  expect(saved?.notes).toEqual('Régulier');
  const recorded = saved?.strengthSets?.['slot-1'];
  expect(recorded).toMatchObject({ perSide: true, reps: [8, 7, 9] });
  expect(new Set(recorded?.details?.map((d) => d.id)).size).toEqual(3);
  expect(recorded?.details?.map((d) => d.equipment?.[0]?.unitWeightKg)).toEqual([6, 6, 6.5]);
});
