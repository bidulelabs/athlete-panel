import { openPlanActions, openPlanDetails, expectPlanAbsent } from './plan-picker';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');

async function openPlans(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.goto('/plans');
  await expect(page.getByRole('heading', { name: 'Training plans' })).toBeVisible();
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

async function mutate(page: Page, commands: unknown[]) {
  const response = await page.request.post('/api/plugins/training/mutate', {
    headers: { Origin: new URL(page.url()).origin },
    data: { idempotencyKey: randomUUID(), commands },
  });
  expect(response.ok()).toBe(true);
}

async function workspaceState(page: Page, from: string) {
  const response = await page.request.get(`/api/workspace?from=${from}&to=${addDays(from, 60)}`);
  expect(response.ok()).toBe(true);
  const { state } = await response.json();
  return state as {
    events: Array<{ id: string; revision: number }>;
    plans: Array<{ id: string; revision: number }>;
    periods: Array<{ id: string; revision: number; startDate: string; endDate: string }>;
  };
}

async function deleteAll(page: Page, from: string, planIds: string[], periodIds: string[]) {
  const state = await workspaceState(page, from);
  await mutate(page, [
    ...state.periods
      .filter((period) => periodIds.includes(period.id))
      .map((period) => ({
        action: 'period.delete',
        id: period.id,
        expectedRevision: period.revision,
      })),
    ...state.plans
      .filter((plan) => planIds.includes(plan.id))
      .map((plan) => ({ action: 'plan.delete', id: plan.id, expectedRevision: plan.revision })),
  ]);
}

const hours = (first: number, last: number) => ({
  firstWeek: { min: first * 3600, max: (first + 2) * 3600 },
  lastWeek: { min: last * 3600, max: (last + 2) * 3600 },
});

async function fillTargetFields(
  page: Page,
  group: string,
  values: [number, number, number, number],
) {
  const fields = page.getByRole('group', { name: group });
  const labels = [
    'First week, at least',
    'First week, at most',
    'Last week, at least',
    'Last week, at most',
  ];
  for (const [index, label] of labels.entries())
    await fields.getByLabel(label).fill(String(values[index]));
}

test('add, edit and delete phases that contain their weeks inside a scheduled plan', async ({
  page,
}, info) => {
  const year = info.project.name === 'mobile' ? 2032 : 2031;
  const title = `E2E phases ${info.project.name} ${Date.now()}`;
  const name = `Base ${Date.now()}`;
  await openPlans(page);
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Create plan' }).click();
  const planForm = page.getByRole('dialog', { name: 'Create a training plan' });
  await planForm.getByLabel('Plan title').fill(title);
  await planForm.getByLabel('Start date').fill(`${year}-01-05`);
  await planForm.getByRole('button', { name: 'Create plan' }).click();
  await openPlanDetails(page, title);
  const plan = page.getByRole('dialog', { name: title });

  await plan.getByRole('button', { name: 'Add phase' }).click();
  const editor = page.getByRole('dialog', { name: 'Add a phase' });
  await expect(editor.getByLabel('First day')).toHaveValue(`${year}-01-05`);
  await editor.getByLabel('Name').fill(name);
  await editor.getByLabel('Role').selectOption('build');
  await editor.getByLabel('Focus').fill('VO2max');
  await editor.getByLabel('Last day').fill(`${year}-02-27`);
  await expect(editor.getByRole('spinbutton')).toHaveCount(0);
  await editor.getByRole('checkbox', { name: 'Set a weekly hours target' }).click();
  await fillTargetFields(page, 'Weekly hours · h', [8.25, 10, 14, 15]);
  await editor.getByRole('checkbox', { name: 'Set a weekly distance target' }).click();
  await fillTargetFields(page, 'Weekly distance · km', [50, 50, 70, 70]);
  await editor.getByRole('button', { name: 'Add phase' }).click();
  await expect(editor).toBeHidden();

  const header = plan.getByRole('group', { name: `${name} phase` });
  await expect(header).toContainText('Build');
  await expect(header).toContainText('VO2max');
  await expect(header).toContainText('Target 8.3–10 → 14–15 h a week');
  await expect(header).toContainText('Target 50 → 70 km a week');
  await plan.getByRole('button', { name: 'Add first workout', exact: true }).click();
  const workoutEditor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await workoutEditor.getByLabel('Workout title').fill(`${title} session`);
  await workoutEditor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(workoutEditor).toBeHidden();
  await expect(header.getByRole('region', { name: 'Week 1', exact: true })).toContainText(
    `${title} session`,
  );

  await header.getByRole('button', { name: `Edit ${name}` }).click();
  const edit = page.getByRole('dialog', { name: 'Edit phase' });
  await edit.getByRole('checkbox', { name: 'Set a weekly distance target' }).click();
  await edit.getByRole('button', { name: 'Save phase' }).click();
  await expect(edit).toBeHidden();
  await expect(header).toContainText('Target 8.3–10 → 14–15 h a week');
  await expect(header).not.toContainText('km a week');
  await header.getByRole('button', { name: `Edit ${name}` }).click();
  await expect(edit.getByLabel('First week, at least')).toHaveValue('8.25');
  await edit.getByRole('button', { name: 'Cancel' }).click();

  await plan.getByRole('button', { name: 'Add phase' }).click();
  await expect(editor.getByLabel('First day')).toHaveValue(`${year}-02-28`);
  await editor.getByLabel('Name').fill(`Taper ${name}`);
  await editor.getByLabel('Role').selectOption('taper');
  await editor.getByLabel('Last day').fill(`${year}-03-14`);
  await editor.getByRole('button', { name: 'Add phase' }).click();
  const taper = plan.getByRole('group', { name: `Taper ${name} phase` });
  await expect(taper).toContainText('Taper');
  await expect(taper).not.toContainText('Target');

  for (const phase of [name, `Taper ${name}`]) {
    await plan.getByRole('button', { name: `Delete ${phase}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(plan.getByRole('group', { name: `${phase} phase` })).toHaveCount(0);
  }
  await plan.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expectPlanAbsent(page, title);

  await openPlanActions(page);
  await page.getByRole('button', { name: 'Recent changes', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Recent changes' });
  await expect(history.getByText(`Created phase: ${name}`, { exact: true })).toBeVisible();
  await expect(history.getByText(`Deleted phase: Taper ${name}`, { exact: true })).toBeVisible();
});

test('the first workout of a plan with a phase opens its week, and a week folded by hand stays folded when the phase is deleted', async ({
  page,
}, info) => {
  const year = info.project.name === 'mobile' ? 2032 : 2031;
  const title = `E2E folded weeks ${info.project.name} ${Date.now()}`;
  const name = `Base ${Date.now()}`;
  await openPlans(page);
  await openPlanActions(page);
  await page.getByRole('button', { name: 'Create plan' }).click();
  const planForm = page.getByRole('dialog', { name: 'Create a training plan' });
  await planForm.getByLabel('Plan title').fill(title);
  await planForm.getByLabel('Start date').fill(`${year}-01-05`);
  await planForm.getByRole('button', { name: 'Create plan' }).click();
  await openPlanDetails(page, title);
  const plan = page.getByRole('dialog', { name: title });

  await plan.getByRole('button', { name: 'Add phase' }).click();
  const editor = page.getByRole('dialog', { name: 'Add a phase' });
  await editor.getByLabel('Name').fill(name);
  await editor.getByLabel('Last day').fill(`${year}-02-27`);
  await editor.getByRole('button', { name: 'Add phase' }).click();
  await expect(editor).toBeHidden();

  await plan.getByRole('button', { name: 'Add first workout', exact: true }).click();
  const workoutEditor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await workoutEditor.getByLabel('Workout title').fill(`${title} session`);
  await workoutEditor.getByLabel('Day in plan').fill('20');
  await workoutEditor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(workoutEditor).toBeHidden();
  await expect(plan.getByRole('region', { name: 'Week 3', exact: true })).toContainText(
    `${title} session`,
  );

  const thirdWeek = plan.getByRole('button', { name: 'Week 3', exact: true });
  await thirdWeek.click();
  await expect(thirdWeek).toHaveAttribute('aria-expanded', 'false');
  await plan.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(plan.getByRole('group', { name: `${name} phase` })).toHaveCount(0);
  await expect(plan.getByRole('button', { name: 'Week 3', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  await plan.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expectPlanAbsent(page, title);
});

test('a plan starting midweek shows calendar weeks apart from its own weeks', async ({
  page,
}, info) => {
  const start = info.project.name === 'mobile' ? '2042-01-01' : '2041-01-02';
  const title = `E2E midweek ${info.project.name} ${Date.now()}`;
  const planId = randomUUID();
  const phaseId = randomUUID();
  await openPlans(page);
  await mutate(page, [
    { action: 'plan.create', values: { id: planId, title, startDate: start } },
    {
      action: 'period.create',
      values: {
        id: phaseId,
        name: `Midweek build ${Date.now()}`,
        role: 'build',
        startDate: start,
        endDate: addDays(start, 27),
        weeklyDurationSeconds: hours(8, 8),
      },
    },
  ]);
  await page.reload();
  await openPlanDetails(page, title);
  const plan = page.getByRole('dialog', { name: title });
  await plan.getByRole('button', { name: 'Add first workout', exact: true }).click();
  const workoutEditor = page.getByRole('dialog', { name: 'Add workout', exact: true });
  await workoutEditor.getByLabel('Workout title').fill(`${title} session`);
  await workoutEditor.getByRole('button', { name: 'Add workout', exact: true }).click();
  await expect(workoutEditor).toBeHidden();

  const planWeek = plan.getByRole('region', { name: 'Week 1', exact: true });
  await expect(planWeek).toContainText(`${title} session`);
  await expect(planWeek).not.toContainText('Target');
  const calendarWeeks = plan.getByRole('region', { name: /^Calendar week of / });
  await expect(calendarWeeks).toHaveCount(4);
  await expect(calendarWeeks.first()).toContainText('Calendar week');
  await expect(calendarWeeks.first()).toContainText('Target 8–10 h');
  await expect(
    calendarWeeks.first().getByRole('button', { name: /^Edit target for the week of / }),
  ).toBeVisible();

  await deleteAll(page, start, [planId], [phaseId]);
});

test('moving a plan offers to move its own phases and names the shared ones', async ({
  page,
}, info) => {
  const start = info.project.name === 'mobile' ? '2042-03-03' : '2041-03-04';
  const stamp = Date.now();
  const title = `E2E move ${info.project.name} ${stamp}`;
  const next = `E2E next ${info.project.name} ${stamp}`;
  const [planId, nextId, ownId, sharedId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  const own = `Own ${stamp}`;
  const shared = `Shared ${stamp}`;
  await openPlans(page);
  await mutate(page, [
    { action: 'plan.create', values: { id: planId, title, startDate: start } },
    { action: 'plan.create', values: { id: nextId, title: next, startDate: addDays(start, 14) } },
    {
      action: 'period.create',
      values: {
        id: ownId,
        name: own,
        role: 'base',
        startDate: start,
        endDate: addDays(start, 6),
        weeklyDurationSeconds: hours(6, 6),
      },
    },
    {
      action: 'period.create',
      values: {
        id: sharedId,
        name: shared,
        role: 'build',
        startDate: addDays(start, 7),
        endDate: addDays(start, 20),
      },
    },
  ]);
  await page.reload();
  await openPlanDetails(page, title);
  const plan = page.getByRole('dialog', { name: title });

  await plan.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText(
    'Phases and their weekly targets stay on their dates and are not copied',
  );
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();

  await plan.getByRole('button', { name: 'Edit plan' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit training plan' });
  await expect(editor.getByRole('group', { name: 'Phases and weekly targets' })).toHaveCount(0);
  await editor.getByLabel('Start date').fill(addDays(start, -7));
  const choice = editor.getByRole('group', { name: 'Phases and weekly targets' });
  await expect(choice.getByRole('radio', { name: `Keep “${own}” on its dates` })).toBeChecked();
  await expect(choice.getByRole('status')).toHaveText(
    `“${shared}” is shared with “${next}” and stays on its dates.`,
  );
  await choice.getByRole('radio', { name: `Move “${own}” with the plan` }).check();
  await editor.getByRole('button', { name: 'Save plan' }).click();
  await expect(editor).toBeHidden();

  const moved = await workspaceState(page, addDays(start, -7));
  expect(moved.periods.find((period) => period.id === ownId)).toMatchObject({
    startDate: addDays(start, -7),
    endDate: addDays(start, -1),
  });
  expect(moved.periods.find((period) => period.id === sharedId)).toMatchObject({
    startDate: addDays(start, 7),
    endDate: addDays(start, 20),
  });

  await deleteAll(page, addDays(start, -7), [planId, nextId], [ownId, sharedId]);
});

test('Plans draws the phases of the active plan, today and the races on one timeline', async ({
  page,
}, info) => {
  // Keep the new plan's start after the demo plan, which starts on this week's Monday.
  const today = addDays(new Date().toISOString().slice(0, 10), 7);
  await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
  const title = `E2E timeline ${info.project.name} ${Date.now()}`;
  const planId = randomUUID();
  const buildId = randomUUID();
  const taperId = randomUUID();
  const raceId = randomUUID();
  await openPlans(page);
  await mutate(page, [
    { action: 'plan.create', values: { id: planId, title, startDate: addDays(today, -2) } },
    {
      action: 'period.create',
      values: {
        id: buildId,
        name: `Timeline build ${Date.now()}`,
        role: 'build',
        startDate: addDays(today, -2),
        endDate: addDays(today, 20),
      },
    },
    {
      action: 'period.create',
      values: {
        id: taperId,
        name: `Timeline taper ${Date.now()}`,
        role: 'taper',
        startDate: addDays(today, 21),
        endDate: addDays(today, 27),
      },
    },
    {
      action: 'event.create',
      values: { id: raceId, title: 'Timeline Trail 20', date: addDays(today, 28), kind: 'race' },
    },
  ]);
  try {
    await page.reload();
    const timeline = page.getByRole('region', { name: 'Training timeline', exact: true });
    const track = (await timeline.locator('.volume-chart').boundingBox())!;
    const build = (await timeline.getByRole('button', { name: /^Timeline build / }).boundingBox())!;
    expect(Math.abs(build.x - track.x)).toBeLessThan(1);
    expect(Math.abs(build.width - (track.width * 23) / 35)).toBeLessThan(1);
    await expect(timeline.getByRole('button', { name: /^Timeline taper / })).toBeVisible();
    await expect(timeline.locator('.volume-week[aria-current=date]')).toHaveCount(1);
    const mark = timeline.getByRole('link', { name: /^Timeline Trail 20, / });
    await expect(mark).toHaveAttribute('href', `/races?race=${raceId}&tab=overview`);
    await expect(page.getByRole('button', { name: `Your plans, ${title}` })).toBeVisible();
    await mark.focus();
    await expect(mark).toBeFocused();
    await timeline.locator('footer button').first().click();
    const group = page.getByRole('group', { name: /^Timeline from / });
    await expect(group.getByRole('img', { name: /^Today, week of / })).toBeVisible();
    await expect(group.getByRole('button', { name: /^Timeline Trail 20, / })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(group).toBeHidden();
    const box = (await timeline.boundingBox())!;
    await page.screenshot({
      path: `.runtime/browser/plans-timeline-${info.project.name}.png`,
      clip: {
        x: Math.max(0, box.x - 16),
        y: Math.max(0, box.y - 16),
        width: box.width + 32,
        height: box.height + 32,
      },
    });
    await timeline.getByRole('button', { name: /^Timeline taper / }).click();
    await expect(page.getByRole('button', { name: 'Phases & targets' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(page.locator('.phase-option[aria-pressed=true]')).toContainText('Timeline taper');
    await expect(page).toHaveURL(new RegExp('phase=' + taperId));
  } finally {
    const state = await workspaceState(page, addDays(today, -3));
    await mutate(page, [
      ...state.events
        .filter((event) => event.id === raceId)
        .map((event) => ({
          action: 'event.delete',
          id: event.id,
          expectedRevision: event.revision,
        })),
      ...state.periods
        .filter((period) => [buildId, taperId].some((id) => id === period.id))
        .map((period) => ({
          action: 'period.delete',
          id: period.id,
          expectedRevision: period.revision,
        })),
      ...state.plans
        .filter((plan) => plan.id === planId)
        .map((plan) => ({ action: 'plan.delete', id: plan.id, expectedRevision: plan.revision })),
    ]);
  }
});
