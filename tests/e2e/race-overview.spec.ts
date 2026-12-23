import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';

for (const theme of ['light', 'dark']) {
  test(
    'road overview follows the athlete clock, retries history and preserves a draft in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const id = randomUUID(),
        other = randomUUID();
      const date = '2024-08-03';
      for (const [race, title] of [
        [id, 'Harbour Half'],
        [other, 'Same day 5K'],
      ]) {
        await ownerCommand(page, baseURL!, {
          action: 'event.create',
          values: { id: race, title, kind: 'race', raceType: 'road', date },
        });
      }
      await ownerCommand(page, baseURL!, {
        action: 'racePlan.create',
        values: {
          eventId: id,
          target: 'Under 1:45',
          startTime: '08:15',
          briefing: 'Stay relaxed',
          pacing: [{ fromMeters: 0, toMeters: 5000, effort: '5:05 per km' }],
        },
      });
      await ownerCommand(page, baseURL!, {
        action: 'racePlan.create',
        values: {
          eventId: other,
          pacing: [{ fromMeters: 4000, toMeters: 5000, effort: 'Sprint to the finish' }],
        },
      });
      await page.route('**/api/workspace?*', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        if (body.state?.profile) body.state.profile.timezone = 'Europe/Paris';
        await route.fulfill({ response, json: body });
      });
      const setTime = async (time: string) => {
        await page.clock.setFixedTime(new Date(time));
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      };
      await page.clock.setFixedTime(new Date('2024-08-02T21:59:00Z'));
      await page.goto('/races?race=' + other + '&tab=overview');
      const panel = page.getByRole('region', { name: 'Race overview' });
      await expect(panel).toContainText('Pacing saved');
      await expect(panel).not.toContainText('Opening effort');
      await expect(panel).not.toContainText('Sprint to the finish');
      await page.getByRole('combobox', { name: 'Race', exact: true }).selectOption(id);
      const capture = async (state: string) => {
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
          .toBe(true);
        await page.screenshot({
          path:
            '.runtime/browser/overview-' + state + '-' + theme + '-' + info.project.name + '.png',
        });
      };
      await expect(panel).toContainText('Race preparation');
      await expect(panel).toContainText('Under 1:45');
      await expect(panel).not.toContainText('GPX');
      await capture('upcoming');
      await setTime('2024-08-02T22:01:00Z');
      await expect(panel).toContainText('Race day');
      await expect(panel).toContainText('5:05 per km');
      await expect(panel.getByRole('button', { name: 'Record result' })).toBeVisible();
      await capture('today');
      await page.route('**/api/plugins/race-analysis/race-history', (route) => route.abort(), {
        times: 1,
      });
      await setTime('2024-08-03T22:01:00Z');
      await panel.getByRole('button', { name: 'Retry result' }).click();
      await expect(panel).toContainText('Awaiting result');
      await expect(panel).not.toContainText('5:05 per km');
      await capture('past');
      await panel.getByRole('button', { name: 'Find activity', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
      await page.getByLabel('Target', { exact: true }).fill('Draft only');
      await page.getByRole('tab', { name: 'Overview' }).click();
      await page.getByRole('combobox', { name: 'Race', exact: true }).selectOption(other);
      await expect(page.getByText(/Discard unsaved/)).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
      await expect(page.getByLabel('Target', { exact: true })).toHaveValue('Draft only');
      const response = await page.request.get('/api/workspace?from=' + date + '&to=' + date);
      const state = (await response.json()).state;
      expect(state.raceReviews.some((r: { eventId: string }) => r.eventId === id)).toBe(false);
      expect(state.racePlans.find((p: { eventId: string }) => p.eventId === id).target).toBe(
        'Under 1:45',
      );
    },
  );
}

for (const status of ['Finished', 'DNF', 'DNS'] as const) {
  test(
    'a race-day ' + status + ' changes the overview and keeps the outcome distinct',
    async ({ page, baseURL }, info) => {
      await signIn(page, status === 'DNF' ? 'dark' : 'light');
      const id = randomUUID();
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { id, kind: 'race', title: 'Lake circuit', date: '2024-06-02' },
      });
      await page.clock.setFixedTime(new Date('2024-06-02T10:00:00Z'));
      await page.goto('/races?race=' + id + '&tab=overview');
      const panel = page.getByRole('region', { name: 'Race overview' });
      await panel.getByRole('button', { name: 'Record result' }).press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Record result' });
      await dialog
        .getByRole('radio', {
          name:
            status === 'Finished'
              ? /^Finished$/
              : status === 'DNF'
                ? /Did not finish/
                : /Did not start/,
        })
        .check();
      if (status === 'Finished')
        await dialog.getByLabel('Official time', { exact: true }).fill('1:47:21');
      if (status === 'DNF') await dialog.getByLabel(/Partial distance/).fill('4.5');
      await dialog.getByRole('button', { name: 'Save result' }).click();
      await expect(dialog).toHaveCount(0);
      await page.getByRole('tab', { name: 'Overview' }).click();
      await expect(panel.getByRole('heading', { name: status, exact: true })).toBeVisible();
      if (status === 'Finished') await expect(panel).toContainText('1:47:21');
      if (status === 'DNF') await expect(panel).toContainText('4.5');
      if (status === 'DNS') await expect(panel.getByText('Find activity')).toHaveCount(0);
      if (status !== 'Finished') await expect(panel).not.toContainText('Official time');
      await expect(panel).not.toContainText('Pre-race forecast');
      await page.screenshot({
        path: '.runtime/browser/overview-' + status + '-' + info.project.name + '.png',
      });
      await panel.getByRole('button', { name: 'Open review' }).click();
      await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    },
  );
}
