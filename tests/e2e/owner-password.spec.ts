import { test, expect } from '@playwright/test';
import postgres from 'postgres';
import { passwordHashAsync, randomToken } from '../../packages/host/src/crypto';
import { isolatedDatabaseUrl } from '../support/test-database';

for (const theme of ['light', 'dark']) {
  test(`create a password, start onboarding and change it in Settings in ${theme}`, async ({
    page,
    request,
    baseURL,
  }) => {
    test.skip(process.env.E2E_PUBLIC_DEMO === 'true');
    const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
    const code = randomToken();
    const first = randomToken();
    const second = randomToken();
    const headers = { Origin: baseURL! };
    const [saved] = await sql`select password_hash, created_at from host.owner`;
    const [onboarding] = await sql`select value from host.settings where key='onboarding'`;
    try {
      await sql`update host.owner set password_hash=${'setup$' + (await passwordHashAsync(code))}, created_at=now()`;
      await sql`update host.settings set value=value || '{"status":"pending","step":1,"completedAt":null}'::jsonb where key='onboarding'`;
      await page.addInitScript(
        (value) => localStorage.setItem('athlete-panel-theme', value),
        theme,
      );
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Create your password' })).toBeVisible();
      await page.getByLabel('Setup code').fill(code);
      await page.getByLabel('New password', { exact: true }).fill(first);
      const confirmation = page.getByLabel('Confirm new password');
      await confirmation.fill('mismatched');
      const create = page.getByRole('button', { name: 'Create password and continue' });
      await create.click();
      await expect(page.getByText(/passwords don’t match/)).toBeVisible();
      await confirmation.fill(first);
      await create.click();
      await expect(page.getByRole('dialog', { name: 'Welcome to Athlete Panel' })).toBeVisible();
      await page.getByRole('button', { name: 'Finish setup later' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      const signIn = (password: string) =>
        request.post('/api/auth/login', { headers, data: { password } });
      expect((await signIn(first)).status()).toBe(200);
      await page.goto('/settings');
      const open = page.getByRole('button', { name: 'Change password', exact: true });
      await open.click();
      const dialog = page.getByRole('dialog', { name: 'Change password' });
      const current = dialog.getByLabel('Current password');
      await current.fill(first);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await open.click();
      await expect(current).toHaveValue('');
      await current.fill('wrong');
      await dialog.getByLabel('New password', { exact: true }).fill(second);
      await confirmation.fill(second);
      const save = dialog.getByRole('button', { name: 'Change password' });
      await save.click();
      await expect(dialog.getByText('Incorrect current password.')).toBeVisible();
      await current.fill(first);
      await save.click();
      await expect(page.getByText('Password changed. Other devices signed out.')).toBeVisible();
      expect(await (await request.get('/api/auth/status')).json()).toMatchObject({
        authenticated: false,
      });
      await page.reload();
      await expect(open).toBeVisible();
      expect((await signIn(first)).status()).toBe(401);
      expect((await signIn(second)).status()).toBe(200);
    } finally {
      await sql`update host.owner set password_hash=${saved.password_hash}, created_at=${saved.created_at}`;
      await sql`update host.settings set value=${sql.json(onboarding.value)} where key='onboarding'`;
      await sql`delete from host.sessions`;
      await sql.end();
    }
  });
}
