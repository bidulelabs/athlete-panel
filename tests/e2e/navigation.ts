import { expect, type Page } from '@playwright/test';
import { openAccountMenu } from './theme';

export const primaryNavigation = (page: Page) =>
  page.getByRole('navigation', { name: 'Main navigation' });

export async function openTools(page: Page) {
  if (await page.locator('.mobile-bar').isVisible()) await openAccountMenu(page);
}

export async function navigate(page: Page, name: string, keyboard = false) {
  const activate = async (navigation: string, label: string) => {
    const item = page
      .getByRole('navigation', { name: navigation, exact: true })
      .getByRole('link', { name: label, exact: true });
    if (keyboard) await item.press('Enter');
    else await item.click();
  };
  if (['Settings', 'Apple Health', 'Garmin import', 'Plugins'].includes(name)) {
    await openTools(page);
    await activate(
      (await page.locator('.mobile-bar').isVisible()) ? 'Workspace' : 'Main navigation',
      'Settings',
    );
    if (name !== 'Settings') await activate('Settings pages', name);
  } else if (
    name === 'Activities' ||
    (name === 'Calendar' && new URL(page.url()).pathname === '/activities')
  ) {
    if (!(await page.getByRole('navigation', { name: 'Calendar pages' }).isVisible()))
      await activate('Main navigation', 'Calendar');
    await activate('Calendar pages', name);
  } else if (name === 'Races') {
    await activate('Main navigation', 'Season');
    await activate('Season pages', 'Races');
  } else if (name === 'Health') {
    await activate('Main navigation', 'Progress');
    if (new URL(page.url()).pathname !== '/health')
      await activate('Progress pages', 'Health & Recovery');
  } else {
    const labels: Record<string, string> = {
      'Training plans': 'Season',
      Charts: 'Progress',
      'Agent workspace': 'Assistant',
    };
    await activate('Main navigation', labels[name] ?? name);
  }
  await expect(page.getByRole('dialog', { name: 'Account menu', exact: true })).toBeHidden();
}
