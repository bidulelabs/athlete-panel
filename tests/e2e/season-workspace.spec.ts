import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { RaceAnalysis, WorkspaceState } from '@athlete-panel/contracts';
import { syntheticGpx } from '../fixtures/race-analysis';
import { addReferences, ownerCommand, signIn, uploadCourse } from './race-helpers';

for (const theme of ['dark', 'light']) {
  test(`Season overview, weekly planning, logging and race navigation (${theme})`, async ({
    page,
    baseURL,
  }, info) => {
    await signIn(page, theme);
    const id = randomUUID(),
      eventId = randomUUID(),
      otherEventId = randomUUID(),
      workoutId = randomUUID(),
      phaseId = randomUUID();
    const title = 'Summit build ' + id.slice(0, 6);
    // Other suites schedule races of their own; read the card for this race alone.
    const raceHref = `/races?race=${eventId}&tab=overview`;
    const planRace = page.locator(`.plan-race[href="${raceHref}"]`);
    const send = (command: Record<string, unknown>) => ownerCommand(page, baseURL!, command);
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const state = async () =>
      (await (await page.request.get('/api/workspace?from=2021-10-04&to=2021-10-18')).json())
        .state as WorkspaceState;
    const checkWidth = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    try {
      await send({ action: 'plan.create', values: { id, title, startDate: '2021-10-04' } });
      await send({
        action: 'period.create',
        values: {
          id: phaseId,
          name: 'Summit taper',
          role: 'taper',
          startDate: '2021-10-04',
          endDate: '2021-10-16',
        },
      });
      await send({
        action: 'event.create',
        values: {
          id: eventId,
          title: 'Summit trail',
          date: '2021-10-17',
          priority: 'A',
          kind: 'race',
        },
      });
      // Another race may already share the final plan week.
      await send({
        action: 'event.create',
        values: {
          id: otherEventId,
          title: 'Spring 10 km',
          date: '2021-10-11',
          priority: 'B',
          kind: 'race',
        },
      });
      // Sunday belongs to the final plan week even before any workouts are written.
      await page.goto(`/plans?focus=${id}&week=2`);
      await page
        .locator('.volume-figure')
        .getByRole('link', { name: /^Summit trail,/ })
        .click();
      await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('link', { name: 'Open calendar', exact: true })).toHaveAttribute(
        'href',
        '/calendar?date=2021-10-17',
      );
      await page.getByRole('link', { name: `Open plan · ${title} · Week 2 ↗` }).click();
      await expect(page.getByRole('heading', { name: 'Week 2 of 2' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Week workouts' })).toBeVisible();
      await expect(planRace).toContainText('Summit trail');
      await send({
        action: 'workout.create',
        values: {
          id: workoutId,
          sport: 'running',
          title: 'Hill session',
          durationSeconds: 3000,
          schedule: { kind: 'plan', planId: id, day: 9 },
        },
      });
      await page.goto(`/plans?focus=${id}&week=1`);
      await page.getByRole('button', { name: /^Week 2 · Planned 50m/ }).click();
      await expect(
        page.locator('.plan-today').getByRole('link', { name: /Summit trail/ }),
      ).toHaveAttribute('href', raceHref);
      await expect(page.getByRole('link', { name: 'Open week in Calendar' })).toHaveAttribute(
        'href',
        '/calendar?date=2021-10-11',
      );
      await expect(page.locator('.session-detail')).toHaveCount(0);
      await checkWidth();
      await button('Week workouts').click();
      await expect(page.locator('.session-detail')).toContainText('Hill session');
      if (info.project.name === 'mobile') {
        await page.locator('.day-picker button').nth(1).click();
        await expect(page.locator('.day-picker button')).toHaveCount(7);
      } else {
        const viewport = page.viewportSize()!;
        const days = page.locator('.schedule-day');
        const isRowLayout = () =>
          days.evaluateAll(
            (items) =>
              items[1]!.getBoundingClientRect().top > items[0]!.getBoundingClientRect().top,
          );
        await expect(days).toHaveCount(7);
        await page.setViewportSize({ ...viewport, width: 768 });
        await expect.poll(isRowLayout).toBe(true);
        await checkWidth();
        await page.setViewportSize(viewport);
        await expect.poll(isRowLayout).toBe(false);
        const target = days.nth(2);
        await page.locator('.schedule-item').dragTo(target);
        await page.getByRole('alertdialog').getByRole('button', { name: 'Move workout' }).click();
        await expect(target).toContainText('Hill session');
      }
      if (info.project.name === 'mobile') {
        for (const [direction, day] of [
          ['Previous', 2],
          ['Next', 9],
        ] as const) {
          await button('Move to day').click();
          const move = page.getByRole('dialog', { name: 'Move to day' });
          await move.getByRole('button', { name: direction }).click();
          await move.getByRole('button', { name: new RegExp('Day ' + day + '$') }).click();
          const confirm = page.getByRole('alertdialog');
          await expect(confirm).toContainText(day === 2 ? '5 Oct' : '12 Oct');
          await confirm.getByRole('button', { name: 'Move workout' }).click();
          await expect(move).toBeHidden();
          await expect(page.locator('.week-navigation h2')).toHaveText(
            day === 2 ? 'Week 1 of 2' : 'Week 2 of 2',
          );
          await expect(page.locator('.schedule-item[aria-pressed=true]')).toContainText(
            'Hill session',
          );
        }
      }
      await button('Complete as planned').click();
      await expect(page.locator('.completion-receipt')).toContainText('Saved');
      await expect(page.locator('.week-status')).toContainText('1 of 1 complete');
      await page.locator('.inspector-completion').getByRole('button', { name: 'Undo' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Undo change' }).click();
      await expect(button('Complete as planned')).toBeVisible();
      await checkWidth();
      await page
        .getByRole('button', { name: /^Add workout on / })
        .first()
        .click();
      await expect(page.getByLabel('Day in plan')).toHaveValue(
        info.project.name === 'mobile' ? '9' : '8',
      );
      await page.keyboard.press('Escape');
      await button('Phases & targets').click();
      await expect(page.locator('.phase-planner')).toContainText('Weekly targets');
      await expect(page.locator('#plan-phases')).toBeFocused();
      const addPhase = button('Add phase');
      await expect(addPhase).toBeInViewport({ ratio: 1 });
      await addPhase.click();
      const newPhase = page.getByRole('dialog', { name: 'Add a phase' });
      await expect(newPhase.getByLabel('First day')).toHaveValue('2021-10-17');
      await page.keyboard.press('Escape');
      await expect(newPhase).toBeHidden();
      await page
        .getByRole('button', { name: /^Edit target for the week/ })
        .first()
        .click();
      await expect(page.getByRole('dialog', { name: /^Week of / })).toBeVisible();
      await page.keyboard.press('Escape');
      await checkWidth();
      await page
        .locator('.volume-figure')
        .getByRole('link', { name: /^Summit trail,/ })
        .click();
      await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
      await uploadCourse(page, syntheticGpx());
      await addReferences(page, baseURL!, eventId);
      const response = await page.request.post('/api/plugins/race-analysis/analysis', {
        headers: { Origin: baseURL! },
        data: { raceId: eventId },
      });
      const { course } = (await response.json()) as RaceAnalysis;
      await send({
        action: 'racePlan.create',
        values: {
          eventId,
          courseId: course!.id,
          target: 'Run steadily',
          startTime: '08:00',
          stations: [
            {
              id: randomUUID(),
              name: 'Lake',
              distanceMeters: 9000,
              water: true,
              stopSeconds: 120,
              food: 'Fruit',
              action: 'Refill',
              cutoff: null,
              dropBag: [],
            },
          ],
        },
      });
      await page.reload();
      await tab('Overview').click();
      await page.getByText('Course and preparation', { exact: true }).click();
      await expect(page.locator('.race-home')).toContainText('Run steadily');
      await expect(page.locator('.season-stats dd').last()).toContainText(':');
      await checkWidth();
      await button('Locate Lake on course').click();
      await expect(page.locator('.course-stop')).toContainText('Refill');
      await checkWidth();
      await button('Edit station').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.course-stop')).toBeInViewport();
      await button('Edit station').click();
      const station = page.getByRole('dialog');
      await station.getByLabel('Name', { exact: true }).fill('Lake north');
      await station.getByLabel(/^Distance from the start/).fill('8');
      await station.getByRole('button', { name: 'Save aid station' }).click();
      await expect(tab('Course')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.course-stop')).toContainText('Lake north');
      await expect(page.locator('.course-stop')).toBeInViewport();
      await tab('Season planner').click();
      await expect(page.locator('.season-preview')).toContainText('Run steadily');
      await checkWidth();
      await page
        .locator('.season-preview')
        .getByRole('link', { name: /Week 2/ })
        .click();
      await expect(button('Week workouts')).toHaveAttribute('aria-expanded', 'true');
      await expect(planRace).toContainText('Est. finish');
    } finally {
      const data = await state();
      const w = data.workouts.find((w) => w.id === workoutId);
      if (w?.completion)
        await send({
          action: 'workout.clearCompletion',
          id: workoutId,
          expectedRevision: w.revision,
        });
      for (const [kind, item] of [
        ['event', data.events.find((e) => e.id === eventId)],
        ['event', data.events.find((e) => e.id === otherEventId)],
        ['period', data.periods.find((p) => p.id === phaseId)],
        ['plan', data.plans.find((p) => p.id === id)],
      ] as const) {
        if (item)
          await send({ action: kind + '.delete', id: item.id, expectedRevision: item.revision });
      }
    }
  });
}
