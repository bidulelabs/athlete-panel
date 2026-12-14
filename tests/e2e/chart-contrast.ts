import { expect, type Locator } from '@playwright/test';

// UX-06. Measure the rendered SVG fill against its enclosing painted surface.
export async function expectAxisContrast(plot: Locator) {
  const ticks = plot.locator('text.recharts-cartesian-axis-tick-value');
  await expect(ticks.first()).toBeVisible();
  const minimum = await ticks.evaluateAll((labels) => {
    function luminance(rgb: string) {
      const channels = rgb
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map((raw) => {
          const n = Number(raw) / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    }
    return Math.min(
      ...labels.map((label) => {
        let parent = label.parentElement;
        while (parent && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)')
          parent = parent.parentElement;
        const fg = luminance(getComputedStyle(label).fill);
        const bg = luminance(getComputedStyle(parent!).backgroundColor);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      }),
    );
  });
  expect(minimum).toBeGreaterThanOrEqual(4.5);
}
