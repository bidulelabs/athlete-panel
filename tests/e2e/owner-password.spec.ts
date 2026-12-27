import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { passwordHashAsync, randomToken } from '../../packages/host/src/crypto';
import { isolatedDatabaseUrl } from '../support/test-database';

async function changeDuringWorkspaceRead(page: Page) {
  const otherTab = await page.context().newPage();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let ready = false;
  await otherTab.route(
    '**/api/workspace?*',
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      expect(response.headers()['set-cookie']).toContain('athlete_panel_session=');
      ready = true;
      await held;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  try {
    await otherTab.goto('/calendar', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => ready).toBe(true);
    await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click();
    // The password request must wait until the other tab receives the old cookie.
    await expect
      .poll(() => page.evaluate(async () => (await navigator.locks.query()).pending))
      .toContainEqual(
        expect.objectContaining({ name: 'athlete-panel-session', mode: 'exclusive' }),
      );
    release();
    await expect(
      otherTab.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Password changed. Other devices signed out.')).toBeVisible();
    // Plain reads, including those from browsers without Web Locks, cannot write a stale cookie.
    const plain = await otherTab.request.get('/api/workspace?from=2026-01-01&to=2026-01-02');
    expect(plain.ok()).toBe(true);
    expect(plain.headers()['set-cookie']).toBeUndefined();
  } finally {
    release();
    await otherTab.close();
  }
}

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
      await changeDuringWorkspaceRead(page);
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
