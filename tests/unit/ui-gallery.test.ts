import { expect, it } from 'vitest';
import { compactGallery, type Gallery } from '../../scripts/lib/ui-gallery';

const root = 'https://raw.githubusercontent.com/owner/fork/1234567';
const scene = { path: '/races?secret=1234#popup', ready: 'h1' };
const gallery = (slug: string, interactive = false): Gallery => ({
  dir: 'docs/images/' + slug,
  identical: new Set(),
  config: {
    synthetic: true,
    change: 'existing',
    interactive,
    major: false,
    before: scene,
    after: scene,
    ...(interactive ? { interaction: scene, empty: scene } : {}),
  },
});
const preview = (body: string) => body.split('<details>')[0];
const images = (text: string) => text.match(/!\[|<img /g) ?? [];

it('shows up to six images, keeps each comparison together and collapses the other states', () => {
  const results = gallery('498-results', true);
  results.config.major = true;
  results.config.mockup = 'https://github.com/bidulelabs/athlete-panel/issues/498';
  const report = compactGallery([gallery('activities'), gallery('other', true), results], root);
  expect(report).toContain('1 route** · 40 screenshots checked · 0 identical pairs hidden');
  const top = preview(report);
  expect(images(top)).toHaveLength(6);
  expect(top.indexOf('### Results')).toBeLessThan(top.indexOf('### Other'));
  expect(top).toContain('before-desktop-light.png');
  expect(top).toContain('after-desktop-light.png');
  expect(top).toContain('before-mobile-light.png');
  expect(top).toContain('after-mobile-light.png');
  expect(top).not.toMatch(/interaction-|empty-|dark\.png|activities\//);
  expect(report).toContain('<summary>Additional screenshots by screen</summary>');
  expect(report).toContain('interaction-desktop-dark.png');
  expect(report).toContain('empty-mobile-light.png');
  expect(report).toContain('activities/after-mobile-dark.png');
  expect(report).toContain('[Mockup review](' + results.config.mockup + ')');
  expect(report).not.toMatch(/secret|popup|<details open/);
  expect(images(report)).toHaveLength(40);
  expect(report.match(/<details>/g)?.length).toEqual(report.match(/<\/details>/g)?.length);
});

it('supports explicit workflow order without hiding evidence or splitting pairs', () => {
  const all = [gallery('agent', true), gallery('other', true), gallery('races')];
  const report = compactGallery(all, root, ['races', 'agent']);
  const top = preview(report);
  expect(top.indexOf('### Races')).toBeLessThan(top.indexOf('### Agent'));
  expect(top).not.toContain('other/');
  expect(report).toContain('other/after-mobile-dark.png');
  expect(images(preview(compactGallery(all, root, ['races'])))).toHaveLength(4);
  for (const bad of [['typo'], ['agent', 'agent'], ['races', 'other', 'agent']])
    expect(() => compactGallery(all, root, bad)).toThrow('--focus');
});

it('keeps new screens and interactions visible even when the surrounding UI is identical', () => {
  const action = gallery('review', true);
  action.identical = new Set(
    ['desktop-light', 'mobile-light', 'desktop-dark', 'mobile-dark'].map(
      (k) => 'after-' + k + '.png',
    ),
  );
  const added = gallery('new');
  delete added.config.before;
  added.config.change = 'new';
  const report = compactGallery([action, added], root, ['new', 'review']);
  expect(preview(report)).toContain('interaction-desktop-light.png');
  expect(preview(report)).toContain('new/after-mobile-light.png');
  expect(report).not.toMatch(/before-|review\/after-/);
  expect(report).toContain('empty-mobile-dark.png');
  expect(report).toContain('20 screenshots checked · 4 identical pairs hidden');
});

it('keeps large galleries bounded and links every original folder even after inline overflow', () => {
  const all = Array.from({ length: 50 }, (_, i) => gallery('example-' + i, true));
  const report = compactGallery(all, root);
  expect(report.length).toBeLessThan(50000);
  expect(images(preview(report))).toHaveLength(6);
  for (const g of all)
    expect(report).toContain('https://github.com/owner/fork/tree/1234567/' + g.dir + ')');
});
