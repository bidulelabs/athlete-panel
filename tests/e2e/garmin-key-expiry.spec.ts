import { expect, test } from '@playwright/test';

// The synthetic athlete uses Europe/Paris. Make the browser's calendar day different.
test.use({ timezoneId: 'America/Los_Angeles' });

for (const theme of ['light', 'dark']) {
  test(`Garmin key expiry follows the athlete's date on both pages in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((value) => localStorage.setItem('athlete-panel-theme', value), theme);
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Training calendar' })).toBeVisible();
    const disconnect = () =>
      page.request.post('/api/plugins/garmin/disconnect', {
        headers: { Origin: new URL(page.url()).origin },
        data: {},
      });
    expect((await disconnect()).ok()).toBe(true);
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
      await page.getByLabel('Go to date').fill('2027-01-04');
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
      await dialog.getByRole('button', { name: 'Save date' }).click();
      await expect(reminder).toContainText('Expires today (8 May 2027)');
      await expect(otherReminder).toContainText('Expires today (8 May 2027)');
      const menu = page.getByRole('button', { name: 'Open navigation' });
      if (await menu.isVisible()) await menu.click();
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Calendar', exact: true })
        .click();
      await expect(selectedDay).toBeAttached();
      await expect(reminder).toContainText('Expires today (8 May 2027)');
      await page.clock.fastForward(86_400_000);
      await expect(reminder).toContainText('Recorded expiry date has passed (8 May 2027)');

      await reminder.getByRole('link').click();
      await page.getByRole('button', { name: 'Edit key expiry date' }).click();
      await date.fill('');
      await dialog.getByRole('button', { name: 'Save date' }).click();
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
      expect((await disconnect()).ok()).toBe(true);
    }
  });
}
