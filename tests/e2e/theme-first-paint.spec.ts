import { expect, test, type Page } from '@playwright/test';
import { themeStorageKey } from '../../packages/ui/src/theme';

const darkBackground = 'rgb(17, 19, 21)';
const lightBackground = 'rgb(251, 251, 250)';

async function openLoginWithoutScripts(page: Page) {
  await page.route('**/_next/static/**/*.js', (route) => route.abort());
  await page.goto('/login');
}

for (const [saved, system, background] of [
  ['light', 'dark', lightBackground],
  ['dark', 'light', darkBackground],
] as const) {
  test(`login paints the saved ${saved} theme while the system theme is ${system}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [themeStorageKey, saved],
    );
    await openLoginWithoutScripts(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', saved);
    await expect(page.locator('body')).toHaveCSS('background-color', background);
  });
}

test('login stays dark when no theme is saved and the system theme is light', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openLoginWithoutScripts(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', darkBackground);
});

for (const [saved, background] of [
  ['light', lightBackground],
  ['dark', darkBackground],
] as const) {
  test(`the offline calendar paints the saved ${saved} theme before its own script runs`, async ({
    page,
  }) => {
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [themeStorageKey, saved],
    );
    await page.route('**/offline-calendar.html', async (route) => {
      const response = await route.fetch();
      const withoutReader = (await response.text()).replace(
        /<script>(?!try\{)[\s\S]*?<\/script>/,
        '',
      );
      await route.fulfill({ response, body: withoutReader });
    });
    await page.goto('/offline-calendar.html');
    await expect(page.locator('html')).toHaveAttribute('data-theme', saved);
    await expect(page.locator('body')).toHaveCSS('background-color', background);
  });
}
