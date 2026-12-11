import { expect, test, type Page } from '@playwright/test';
import { expectPhoneDayAtTop, goToCalendarDate } from './calendar-picker';

// The synthetic athlete uses Europe/Paris. Make the browser's calendar day different.
test.use({ timezoneId: 'America/Los_Angeles' });

async function signIn(page: Page, theme: string) {
  await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
}

async function disconnect(page: Page) {
  const response = await page.request.post('/api/plugins/garmin/disconnect', {
    headers: { Origin: new URL(page.url()).origin },
    data: {},
  });
  expect(response.ok()).toBe(true);
}

for (const theme of ['light', 'dark']) {
  test(`Garmin key expiry follows the athlete's date on both pages in ${theme}`, async ({
    page,
  }, info) => {
    await signIn(page, theme);
    await disconnect(page);
    const reminder = page.getByRole('status', { name: 'Garmin key expiry' });
    const dialog = page.getByRole('dialog');
    const date = dialog.getByLabel('Key expiry date (optional)');
    try {
      await page.clock.install({ time: new Date('2027-05-07T21:58:00Z') });
      await page.goto('/garmin');
      await page.getByRole('button', { name: 'Connect Garmin', exact: true }).click();
      await dialog.getByLabel('Garmin Personal API key').fill('synthetic-expiry-test-key');
      await date.fill('2027-05-15');
      await dialog.getByRole('button', { name: 'Save connection' }).click();
      await expect(dialog).toBeHidden();
      await expect(reminder).toHaveCount(0);

      await page.goto('/calendar');
      await goToCalendarDate(page, '2027-01-04');
      const selectedDay = page.getByRole('group', { name: 'Monday 4 January', exact: true });
      await expect(selectedDay).toBeAttached();
      await expect(reminder).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Garmin key expiry' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Garmin key expiry' })).toHaveCount(0);
      await page.clock.fastForward(120_000);
      await expect(reminder).toContainText('Expires in 7 days (15 May 2027)');
      const manageKey = reminder.getByRole('link', { name: 'Manage Garmin key' });
      await expect(manageKey).toHaveAttribute('href', '/garmin');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `.runtime/garmin-key-expiry/calendar-${info.project.name}-${theme}.png`,
        animations: 'disabled',
      });
      const [calendar] = await Promise.all([
        page.context().waitForEvent('page'),
        manageKey.click({ modifiers: ['ControlOrMeta'] }),
      ]);
      await expect(calendar).toHaveURL(/\/garmin$/);
      await expect(page).toHaveURL(/\/calendar$/);
      await calendar.clock.install({ time: new Date('2027-05-07T22:05:00Z') });
      await calendar.goto('/calendar');
      const otherReminder = calendar.getByRole('status', { name: 'Garmin key expiry' });
      await expect(otherReminder).toContainText('Expires in 7 days');
      await manageKey.click();
      await expect(reminder).toContainText('Expires in 7 days (15 May 2027)');
      await expect(page.getByRole('button', { name: 'Replace API key' })).toBeVisible();
      await page.screenshot({
        path: `.runtime/garmin-key-expiry/garmin-${info.project.name}-${theme}.png`,
        animations: 'disabled',
      });

      await page.getByRole('button', { name: 'Replace API key' }).click();
      await expect(date).toHaveValue('');
      await date.fill('2028-05-15');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(reminder).toContainText('15 May 2027');
      await page.getByRole('button', { name: 'Edit key expiry date' }).click();
      await expect(date).toHaveValue('2027-05-15');
      await date.fill('2027-05-08');
      await dialog.getByRole('button', { name: 'Save key expiry date' }).click();
      await expect(reminder).toContainText('Expires today (8 May 2027)');
      await expect(otherReminder).toContainText('Expires today (8 May 2027)');
      const menu = page.getByRole('button', { name: 'Open navigation' });
      if (await menu.isVisible()) await menu.click();
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Calendar', exact: true })
        .click();
      if (info.project.name === 'mobile') await expectPhoneDayAtTop(page, '2027-05-08');
      else await expect(selectedDay).toBeAttached();
      await expect(reminder).toContainText('Expires today (8 May 2027)');
      await page.clock.fastForward(86_400_000);
      await expect(reminder).toContainText('Recorded expiry date has passed (8 May 2027)');

      await reminder.getByRole('link').click();
      await page.getByRole('button', { name: 'Edit key expiry date' }).click();
      await date.fill('');
      await dialog.getByRole('button', { name: 'Save key expiry date' }).click();
      await expect(page.getByRole('button', { name: 'Add key expiry date' })).toBeVisible();
      await expect(reminder).toHaveCount(0);
      await expect(otherReminder).toHaveCount(0);

      await page.getByRole('button', { name: 'Replace API key' }).click();
      await dialog.getByLabel('Garmin Personal API key').fill('synthetic-renewed-key');
      await date.fill('2027-05-13');
      await dialog.getByRole('button', { name: 'Save connection' }).click();
      await expect(reminder).toContainText('13 May 2027');
      await expect(otherReminder).toContainText('13 May 2027');

      await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
      await expect(page.getByRole('button', { name: 'Connect Garmin', exact: true })).toBeVisible();
      await expect(otherReminder).toHaveCount(0);
      await calendar.close();
      await page.goto('/calendar');
      await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
      await expect(reminder).toHaveCount(0);
    } finally {
      await disconnect(page);
    }
  });

  for (const refresh of ['tab notification', 'manual reload']) {
    test(`a ${refresh} keeps the expiry draft open after key replacement (${theme})`, async ({
      page,
      context,
      browser,
      baseURL,
    }) => {
      await signIn(page, theme);
      const needsReload = refresh === 'manual reload';
      // Separate browser sessions do not share tab notifications.
      const other = needsReload
        ? await browser.newPage({ baseURL, storageState: await context.storageState() })
        : await context.newPage();
      const workspace = '/api/workspace?from=2027-05-01&to=2027-05-31';
      const draftDate = '2027-06-12';
      const replacementDate = '2028-07-14';
      try {
        const connected = await page.request.post('/api/plugins/garmin/configure', {
          headers: { Origin: new URL(page.url()).origin },
          data: { key: 'synthetic-original-key', keyExpiryDate: '2027-05-10' },
        });
        expect(connected.ok()).toBe(true);
        await page.goto('/garmin');
        // Pause polling so each scenario uses only its chosen refresh path.
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
        const edit = page.getByRole('button', { name: 'Edit key expiry date' });
        await edit.click();
        const editor = page.getByRole('dialog', { name: 'Key expiry date' });
        const date = editor.getByLabel('Key expiry date (optional)');
        const save = editor.getByRole('button', { name: 'Save key expiry date' });
        await date.fill(draftDate);

        await other.goto('/garmin');
        await other.getByRole('button', { name: 'Replace API key' }).click();
        const replacement = other.getByRole('dialog', { name: 'Replace API key' });
        await replacement.getByLabel('Garmin Personal API key').fill('synthetic-replacement-key');
        await replacement.getByLabel('Key expiry date (optional)').fill(replacementDate);
        await replacement.getByRole('button', { name: 'Save connection' }).click();
        await expect(replacement).toBeHidden();

        if (needsReload) {
          const conflict = page.waitForResponse('**/api/plugins/garmin/set-key-expiry');
          await save.click();
          const response = await conflict;
          expect(response.status()).toBe(409);
          expect(await response.json()).toMatchObject({ error: { code: 'STALE_REVISION' } });
          await expect(date).toHaveValue(draftDate);
          await editor.getByRole('button', { name: 'Reload saved data' }).click();
        }
        await expect(editor.getByRole('status')).toContainText('The Garmin key was replaced.');
        await expect(date).toHaveValue(draftDate);
        await expect(date).not.toBeEditable();
        await expect(save).toBeDisabled();
        await page.screenshot({
          path: test.info().outputPath('replaced-key-draft.png'),
          animations: 'disabled',
        });
        await date.press('Enter');
        await expect(editor).toBeVisible();
        const saved = await page.request.get(workspace);
        expect((await saved.json()).garmin.keyExpiryDate).toBe(replacementDate);

        await editor.getByRole('button', { name: 'Close', exact: true }).click();
        await edit.click();
        await expect(date).toHaveValue(replacementDate);
        await expect(save).toBeEnabled();
      } finally {
        await other.close();
        await disconnect(page);
      }
    });
  }
}
