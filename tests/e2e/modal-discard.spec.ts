import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import type { DraftDialogWindow } from '../fixtures/modal-discard';

async function openDraftDialog(page: Page) {
  const bundle = await build({
    entryPoints: ['tests/fixtures/modal-discard.tsx'],
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const path = '/modal-discard';
  await page.route(path, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>',
    }),
  );
  await page.goto(path);
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await expect(page.getByRole('dialog', { name: 'Draft', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toContainText('Discard your changes?');
}

const closeCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as DraftDialogWindow).closeCalls);

test('Discard changes closes the dialog once', async ({ page }) => {
  await openDraftDialog(page);
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect.poll(() => closeCalls(page)).toBe(1);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('a Discard answered as the dialog is removed does not call its onClose', async ({ page }) => {
  await openDraftDialog(page);
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[role="alertdialog"] button:last-of-type')!.click();
    (window as unknown as DraftDialogWindow).removeDraftDialog();
  });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(await closeCalls(page)).toBe(0);
});

test('removing the dialog leaves an unrelated question that replaced its prompt open', async ({
  page,
}) => {
  await openDraftDialog(page);
  await page.evaluate(() => {
    (window as unknown as DraftDialogWindow).askUnrelatedQuestion();
    (window as unknown as DraftDialogWindow).removeDraftDialog();
  });
  await expect(page.getByRole('alertdialog')).toContainText('Unrelated question?');
});
