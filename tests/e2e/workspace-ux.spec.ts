import { createRace, ownerCommand } from './race-helpers';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { addDays, localDate, startOfWeek } from '../../packages/ui/src/calendar-dates';
import { goToCalendarDate, expectPhoneDayAtTop } from './calendar-picker';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
async function login(page: Page, theme: string) {
  await page.addInitScript((mode) => localStorage.setItem('athlete-panel-theme', mode), theme);
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}
async function navigate(page: Page, name: string) {
  if (await button(page, 'Open navigation').isVisible())
    await button(page, 'Open navigation').click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name, exact: true })
    .press('Enter');
  await expect(page.getByRole('dialog', { name: 'Navigation', exact: true })).toBeHidden();
}
const today = () => localDate(new Date(), 'Europe/Paris');

for (const theme of ['dark', 'light']) {
  test(`UX-10 header actions restore focus in ${theme}`, async ({ page }) => {
    await login(page, theme);
    for (const [name, title] of [
      ['Add workout', 'Workout title'],
      ['Create plan', 'Plan title'],
    ] as const) {
      if (name === 'Create plan') await navigate(page, 'Training plans');
      const opener = button(page, name);
      await opener.press('Enter');
      await expect(field(page, title)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    }
  });

  test(`UX-01 day chooser hands focus to each editor in ${theme}`, async ({ page }) => {
    await login(page, theme);
    const date = addDays(today(), 9);
    await goToCalendarDate(page, date);
    const opener = page.locator(`[data-date="${date}"]`).getByRole('button', { name: /^Add to/ });
    for (const [item, title] of [
      ['Workout', 'Workout title'],
      ['Note', 'Title'],
      ['Event', 'Title'],
      ['Injury constraint', 'Body area'],
    ] as const) {
      await opener.press('Enter');
      await expect(button(page, 'Close dialog')).toBeFocused();
      for (let i = 0; i <= ['Workout', 'Note', 'Event', 'Injury constraint'].indexOf(item); i++)
        await page.keyboard.press('Tab');
      await expect(button(page, item)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(field(page, title)).toBeFocused();
      await page.keyboard.type('My ride');
      await expect(field(page, title)).toHaveValue('My ride');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1);
      await page.keyboard.press('Escape');
      if (item === 'Workout') {
        await expect(page.getByRole('alertdialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('alertdialog')).toBeHidden();
        await expect(field(page, title)).toHaveValue('My ride');
        await page.keyboard.press('Escape');
        await button(page, 'Discard changes').click();
      }
      await expect(opener).toBeFocused();
    }
  });
}

for (const theme of ['dark', 'light']) {
  test(`UX-02 Settings and race changes isolate unsaved drafts in ${theme}`, async ({
    page,
    baseURL,
  }) => {
    await login(page, theme);
    await page.goto('/settings?tab=profile');
    const goals = field(page, 'Training goals');
    await goals.fill('Unpublished goals');
    await tab(page, 'Notes').click();
    await tab(page, 'Nutrition').click();
    const diet = field(page, 'Diet and preferences');
    await diet.fill('Bring apples');
    await tab(page, 'Profile & zones').click();
    await expect(goals).toHaveValue('Unpublished goals');
    await tab(page, 'Nutrition').click();
    await expect(diet).toHaveValue('Bring apples');
    const one = await createRace(page, baseURL!);
    const two = await createRace(page, baseURL!);
    await page.goto(`/races?race=${one}&tab=preparation`);
    const target = page.getByLabel('Target', { exact: true });
    const races = page.getByRole('combobox', { name: 'Race', exact: true });
    await target.fill('Personal goal');
    await page.getByLabel(/^Briefing/).fill('Pace gently');
    await races.selectOption(two);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(races).toHaveValue(one);
    await expect(target).toHaveValue('Personal goal');
    await expect(page.getByLabel(/^Briefing/)).toHaveValue('Pace gently');
    await races.selectOption(two);
    await button(page, 'Discard changes').click();
    await expect(races).toHaveValue(two);
    await tab(page, 'Preparation').click();
    await expect(target).toHaveValue('');
    await races.selectOption(one);
    await tab(page, 'Preparation').click();
    await expect(target).toHaveValue('');
    for (const id of [one, two])
      await ownerCommand(page, baseURL!, { action: 'event.delete', id, expectedRevision: 1 });
  });
  test(`UX-02 browser traversal asks before losing a workout in ${theme}`, async ({ page }) => {
    await login(page, theme);
    await navigate(page, 'Charts');
    await expect(page).toHaveURL(/\/charts$/);
    await navigate(page, 'Calendar');
    await button(page, 'Add workout').click();
    const title = field(page, 'Workout title');
    await title.fill('Long ride');
    await page.getByLabel('Duration · minutes', { exact: true }).fill('120');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.goBack();
    await expect(title).toHaveValue('Long ride');
    await expect(page.getByLabel('Duration · minutes', { exact: true })).toHaveValue('120');
    await expect(page).toHaveURL(/\/calendar$/);
    page.once('dialog', (dialog) => dialog.accept());
    await page.goBack();
    await expect(page).toHaveURL(/\/charts$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/calendar$/);
    await button(page, 'Add workout').click();
    await expect(title).toHaveValue('');
    await page.keyboard.press('Escape');
    await navigate(page, 'Charts');
    await page.goBack();
    await button(page, 'Add workout').click();
    await title.fill('Keep on forward');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.goForward();
    await expect(title).toHaveValue('Keep on forward');
    await expect(page).toHaveURL(/\/calendar$/);
    page.once('dialog', (dialog) => dialog.accept());
    await page.goForward();
    await expect(page).toHaveURL(/\/charts$/);
  });

  for (const logging of [false, true])
    test(`UX-03 reconcile ${logging ? 'completion' : 'workout'} after two conflicts in ${theme}`, async ({
      page,
      baseURL,
      context,
    }) => {
      await login(page, theme);
      const id = randomUUID();
      const date = today();
      const title = 'Ride ' + id.slice(0, 8);
      await ownerCommand(page, baseURL!, {
        action: 'workout.create',
        values: {
          id,
          title,
          sport: 'cycling',
          durationSeconds: 1800,
          schedule: { kind: 'independent', date },
        },
      });
      if (logging)
        await ownerCommand(page, baseURL!, {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: {
            performedDate: date,
            status: 'completed',
            durationSeconds: 1800,
            notes: 'Initial',
          },
        });
      const remote = await context.newPage();
      const edit = async (p: Page) => {
        await p.goto('/calendar');
        await button(p, 'Open ' + title).click();
        await button(p, logging ? 'Edit completion' : 'Edit').click();
      };
      const notes = (p: Page) => p.getByLabel(logging ? 'Completion notes' : 'Workout description');
      const minutes = (p: Page) =>
        p.getByLabel(logging ? 'Actual duration · minutes' : 'Duration · minutes', { exact: true });
      const save = () => button(remote, logging ? 'Save completion' : 'Save workout');
      await edit(remote);
      await edit(page);
      await notes(page).fill('Remember bright jacket');
      await minutes(remote).fill('42');
      await save().click();
      await expect(save()).toBeHidden();
      await button(page, logging ? 'Save completion' : 'Save workout').click();
      await button(page, 'Reload saved data').click();
      const compare = page.getByRole('region', { name: 'Compare changes' });
      await expect(compare).toContainText('Saved · 42m');
      await expect(compare).toContainText('Your draft · Remember bright jacket');
      await edit(remote);
      await notes(remote).fill('Later edit');
      await save().click();
      await expect(save()).toBeHidden();
      const retry = button(page, 'Save reviewed changes');
      await retry.click();
      await button(page, 'Reload saved data').click();
      await expect(compare).toContainText('Saved · Later edit');
      await expect(retry).toBeDisabled();
      await compare.getByLabel('Keep for Notes').selectOption('draft');
      await retry.click();
      await expect(compare).toBeHidden();
      await expect(
        page.getByRole('dialog', { name: logging ? 'Log completion' : 'Edit workout' }),
      ).toBeHidden();
      await edit(page);
      await expect(minutes(page)).toHaveValue('42');
      await expect(notes(page)).toHaveValue('Remember bright jacket');
      await remote.close();
      if (logging)
        await ownerCommand(page, baseURL!, {
          action: 'workout.clearCompletion',
          id,
          expectedRevision: 5,
        });
      await ownerCommand(page, baseURL!, {
        action: 'workout.delete',
        id,
        expectedRevision: logging ? 6 : 4,
      });
    });

  test(`UX-04 phone week details keep the selected day in ${theme}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Phone sticky heading only');
    await login(page, theme);
    const date = addDays(startOfWeek(today(), 1), 4);
    await goToCalendarDate(page, date);
    await expectPhoneDayAtTop(page, date);
    const week = page
      .locator('[data-week-start]')
      .filter({ has: page.locator(`[data-date="${date}"]`) });
    await week.getByRole('button', { name: /^Expand summary/ }).tap();
    const metrics = week.locator('.week-metric-band');
    await expect(metrics).toBeInViewport();
    await expect
      .poll(() =>
        metrics.evaluate(
          (el) =>
            el.getBoundingClientRect().top -
            document.querySelector('.calendar-sticky')!.getBoundingClientRect().bottom,
        ),
      )
      .toBeGreaterThan(0);
    await week.getByRole('button', { name: /^Collapse summary/ }).tap();
    await expectPhoneDayAtTop(page, date);
  });
  test(`UX-05 title and zone errors focus the field and keep the draft in ${theme}`, async ({
    page,
  }) => {
    await login(page, theme);
    await button(page, 'Add workout').click();
    const title = field(page, 'Workout title');
    await title.fill('   ');
    await page.getByLabel('Workout description').fill('Keep this');
    await page.getByRole('dialog').getByRole('button', { name: 'Add workout' }).click();
    await expect(title).toBeFocused();
    expect(await title.evaluate((input: HTMLInputElement) => input.validationMessage)).toContain(
      'Enter a title',
    );
    await expect(page.getByLabel('Workout description')).toHaveValue('Keep this');
    await title.fill('Valid');
    expect(await title.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
    await page.goto('/settings?tab=profile');
    await field(page, 'Training goals').fill('Keep this');
    for (const sport of ['Cycling', 'Running']) {
      const zones = page.getByLabel(sport + ' heart-rate zones');
      await zones.fill('160,120');
      await button(page, 'Save profile').click();
      await expect(zones).toBeFocused();
      expect(await zones.evaluate((input: HTMLInputElement) => input.validationMessage)).toContain(
        'increasing order',
      );
      await expect(field(page, 'Training goals')).toHaveValue('Keep this');
      await zones.fill('120,160');
    }
  });
}

test('UX-02 cancelling an immediate Back after changing tabs preserves the previous Settings entry', async ({
  page,
}) => {
  await login(page, 'light');
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Athlete profile/ }).click();
  await field(page, 'Training goals').fill('Editing this');
  await tab(page, 'Notes').click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(/tab=notes/);
  await tab(page, 'Profile & zones').click();
  await expect(field(page, 'Training goals')).toHaveValue('Editing this');
  page.once('dialog', (dialog) => dialog.accept());
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
});

test('UX-03 review keeps a moved workout, its new elevation and decimal precision', async ({
  page,
  baseURL,
}) => {
  await login(page, 'dark');
  const id = randomUUID(),
    date = today(),
    moved = addDays(date, 90),
    title = 'Tempo ' + id.slice(0, 8);
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: { id, title, sport: 'running', schedule: { kind: 'independent', date } },
  });
  await page.reload();
  await button(page, 'Open ' + title).click();
  await button(page, 'Edit').click();
  const editor = page.getByRole('dialog', { name: 'Edit workout' });
  await editor.getByLabel('Workout description').fill('Keep draft');
  await editor.getByLabel('Duration · minutes').fill('45.3');
  await editor.getByLabel('Distance · km').fill('18.04');
  await ownerCommand(page, baseURL!, {
    action: 'workout.update',
    id,
    expectedRevision: 1,
    values: {
      schedule: { kind: 'independent', date: moved },
      plannedElevationGainMeters: 640,
      durationSeconds: 2706,
      distanceMeters: 18010,
    },
  });
  await button(page, 'Save workout').click();
  await button(page, 'Reload saved data').click();
  for (const text of [
    'Saved · 640 m',
    'Saved · 45.1 min',
    'Your draft · 45.3 min',
    'Saved · 18.01 km',
    'Your draft · 18.04 km',
    'Your draft · Keep draft',
  ])
    await expect(editor).toContainText(text);
  await editor.getByLabel('Keep for Distance').selectOption('saved');
  await editor.getByLabel('Keep for Duration').selectOption('draft');
  // Foreground refresh drops the moved card from this range. The comparison
  // and its explicit decisions must outlive the card.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator(`[data-scheduled-workout="${id}"]`)).toHaveCount(0);
  await expect(editor.getByLabel('Keep for Duration')).toHaveValue('draft');
  await expect(editor).toContainText('Your draft · Keep draft');
  await button(page, 'Save reviewed changes').click();
  await expect(editor).toBeHidden();
  await goToCalendarDate(page, moved);
  await expect(button(page, 'Open ' + title)).toBeVisible();
  await expect(button(page, 'Close workout details')).toHaveCount(0);
  await page.reload();
  await goToCalendarDate(page, moved);
  await button(page, 'Open ' + title).click();
  await button(page, 'Edit').click();
  await expect(editor.getByLabel('Workout description')).toHaveValue('Keep draft');
  await expect(editor.getByLabel('Duration · minutes')).toHaveValue('45.3');
  await expect(editor.getByLabel('Distance · km')).toHaveValue('18.01');
  await expect(editor.getByLabel('Elevation gain · m')).toHaveValue('640');
  await ownerCommand(page, baseURL!, { action: 'workout.delete', id, expectedRevision: 3 });
});

test('UX-02 browser Back protects dated entries, completion and plan drafts', async ({
  page,
  baseURL,
}) => {
  await login(page, 'light');
  const id = randomUUID(),
    title = 'Log ' + id.slice(0, 8),
    date = today();
  await ownerCommand(page, baseURL!, {
    action: 'workout.create',
    values: { id, title, sport: 'cycling', schedule: { kind: 'independent', date } },
  });
  for (const [item, label] of [
    ['Note', 'Title'],
    ['Event', 'Title'],
    ['Injury constraint', 'Body area'],
    ['Log workout', 'Completion notes'],
    ['Create plan', 'Plan title'],
  ] as const) {
    await page.goto('/charts');
    await expect(page.getByRole('heading', { name: 'Charts', exact: true })).toBeVisible();
    await navigate(page, item === 'Create plan' ? 'Training plans' : 'Calendar');
    if (item === 'Log workout') await button(page, 'Open ' + title).click();
    else if (item !== 'Create plan') {
      await goToCalendarDate(page, date);
      await page
        .locator(`[data-date="${date}"]`)
        .getByRole('button', { name: /^Add to/ })
        .click();
    }
    await button(page, item).click();
    const input = page.getByLabel(label, { exact: true });
    await input.fill('Keep my ' + item);
    const origin = page.url();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.goBack();
    await expect(input).toHaveValue('Keep my ' + item);
    await expect(page).toHaveURL(origin);
    page.once('dialog', (dialog) => dialog.accept());
    await page.goBack();
    await expect(page).toHaveURL(/\/charts$/);
  }
  await ownerCommand(page, baseURL!, { action: 'workout.delete', id, expectedRevision: 1 });
});
