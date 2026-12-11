import { expect, test } from '@playwright/test';
import { signIn } from './race-helpers';

test('plugin switches and the migrations line have a 44px tap area on a phone', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile');
  await signIn(page, 'light');
  await page.goto('/plugins');

  const toggle = page.getByRole('switch').first();
  await toggle.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const box = (await toggle.boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (const y of [middle.y - 21, middle.y + 21])
    expect(
      await page.evaluate(
        ([pointX, pointY]) => document.elementFromPoint(pointX, pointY)?.getAttribute('role'),
        [middle.x, y],
      ),
    ).toBe('switch');

  const migrations = page.getByText('View applied migrations', { exact: true });
  expect((await migrations.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
