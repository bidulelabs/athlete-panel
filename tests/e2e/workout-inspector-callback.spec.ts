import { openRecordActions } from './record-details';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { calendarFixture } from '../fixtures/calendar';
import type { ActivityDetailsHandler } from '../fixtures/workout-inspector-callback';

test('View imported activity calls the plugin viewer once and keeps the built-in dialog closed', async ({
  page,
  baseURL,
}) => {
  const state = calendarFixture();
  const linkedId = state.workouts[0]!.completion!.activityId;
  const recording = state.activities.find((activity) => activity.id === linkedId)!;
  const calls: string[] = [];
  const recordActivityDetails: ActivityDetailsHandler = (id) => {
    calls.push(id);
  };
  await page.exposeFunction('recordActivityDetails', recordActivityDetails);
  const login = await page.request.post('/api/auth/login', {
    headers: { Origin: baseURL! },
    data: { password: process.env.E2E_PASSWORD },
  });
  await expect(login).toBeOK();
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), state } });
  });

  const bundle = await build({
    entryPoints: ['tests/fixtures/workout-inspector-callback.tsx'],
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const path = '/inspector-callback';
  await page.route(path, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>',
    }),
  );
  await page.goto(path);
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

  const actions = await openRecordActions(page);
  const view = actions.getByRole('button', { name: 'View imported activity', exact: true });
  await expect(view).toBeVisible();
  expect(calls).toEqual([]);
  await view.click();
  await expect.poll(() => calls).toEqual([linkedId]);
  await expect(page.getByRole('dialog', { name: recording.title, exact: true })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
});
