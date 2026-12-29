import { test, expect } from '@playwright/test';

const origin = process.env.PLAYWRIGHT_BASE_URL!;
const headers = { Origin: origin };

test(
  'sign out other devices ends the other session and keeps this one',
  { tag: '@smoke' },
  async ({ page, playwright }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
    const password = process.env.E2E_PASSWORD;
    if (!password) throw new Error('Set E2E_PASSWORD for the isolated synthetic instance.');
    const otherDevice = await playwright.request.newContext({ baseURL: origin });
    try {
      const signIn = await otherDevice.post('/api/auth/login', { headers, data: { password } });
      expect(signIn.ok()).toBe(true);
      const otherStatus = () =>
        otherDevice.get('/api/auth/status').then((response) => response.json());
      expect(await otherStatus()).toMatchObject({ authenticated: true });

      await page.goto('/login');
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Training calendar', exact: true }),
      ).toBeVisible();
      await page.goto('/settings');
      await page.getByRole('link', { name: /^Athlete profile/ }).click();
      await page.getByRole('button', { name: 'Sign out other devices', exact: true }).click();
      const confirmation = page.getByRole('alertdialog');
      await expect(confirmation).toContainText('readable for up to 7 days');
      await confirmation
        .getByRole('button', { name: 'Sign out other devices', exact: true })
        .click();
      await expect(page.getByText('Other devices signed out.')).toBeVisible();

      expect(await otherStatus()).toMatchObject({ authenticated: false });
      await page.reload();
      await expect(page.getByRole('button', { name: 'Save profile', exact: true })).toBeVisible();
      expect(
        await page.request.get('/api/auth/status').then((response) => response.json()),
      ).toMatchObject({
        authenticated: true,
      });
    } finally {
      await otherDevice.dispose();
    }
  },
);
