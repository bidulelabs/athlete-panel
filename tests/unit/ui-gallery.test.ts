import { expect, it } from 'vitest';
import { compactGallery, type Gallery } from '../../scripts/lib/ui-gallery';

const root = 'https://raw.githubusercontent.com/owner/fork/1234567';
const scene = { path: '/races?secret=1234#popup', ready: 'h1' };
const gallery = (slug: string, interactive = false): Gallery => ({
  dir: 'docs/images/' + slug,
  differences: fractions(0.06),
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
  expect(report).toContain('1 route** · 40 screenshots checked');
  const top = preview(report);
  expect(images(top)).toHaveLength(6);
  expect(top.indexOf('### Results')).toBeLessThan(top.indexOf('### Other'));
  expect(top).toContain('before-desktop-light.png');
  expect(top).toContain('after-desktop-light.png');
  expect(top).toContain('before-mobile-light.png');
  expect(top).toContain('after-mobile-light.png');
  expect(top).not.toMatch(/interaction-|empty-|dark\.png|activities\//);
  expect(report).toContain('<summary>More views · Results · /races</summary>');
  expect(report).toContain('interaction-desktop-dark.png');
  expect(report).toContain('empty-mobile-light.png');
  expect(report).not.toContain('activities/after-mobile-dark.png');
  expect(report).toContain('[Mockup review](' + results.config.mockup + ')');
  expect(report).not.toMatch(/secret|popup|<details open/);
  expect(images(report)).toHaveLength(32);
  expect(report.match(/<details>/g)?.length).toEqual(report.match(/<\/details>/g)?.length);
});

it('shows two ordinary workflows without requiring explicit focus', () => {
  const text = preview(compactGallery([gallery('calendar'), gallery('settings')], root));
  expect(text).toContain('### Calendar');
  expect(text).toContain('### Settings');
  expect(images(text)).toHaveLength(6);
});

it('keeps the original workflow order and excludes unrelated actions even in folded sections', () => {
  const all = [gallery('agent', true), gallery('other', true), gallery('races')];
  const report = compactGallery(all, root, ['races', 'agent']);
  const top = preview(report);
  expect(top.indexOf('### Races')).toBeLessThan(top.indexOf('### Agent'));
  expect(report).not.toContain('other/');
  expect(report).toContain('agent/after-mobile-dark.png');
  expect(images(preview(compactGallery(all, root, ['races'])))).toHaveLength(4);
  for (const bad of [['typo'], ['agent', 'agent'], ['races', 'other', 'agent']])
    expect(() => compactGallery(all, root, bad)).toThrow('--focus');
});

it('keeps new screens and interactions visible even when the surrounding UI is identical', () => {
  const action = gallery('review', true);
  action.differences = fractions(0);
  const added = gallery('new');
  delete added.config.before;
  added.config.change = 'new';
  added.differences.clear();
  const report = compactGallery([action, added], root, ['new', 'review']);
  expect(preview(report)).toContain('interaction-desktop-light.png');
  expect(preview(report)).toContain('new/after-mobile-light.png');
  expect(report).not.toMatch(/before-|review\/after-/);
  expect(report).toContain('empty-mobile-dark.png');
  expect(report).toContain('20 screenshots checked');
});

function fractions(value: number | 'resized'): Gallery['differences'] {
  return new Map(
    ['desktop-light', 'mobile-light', 'desktop-dark', 'mobile-dark'].map((k) => [
      'after-' + k + '.png',
      value,
    ]),
  );
}

it('hides secondary changes below 0.5%, flags them outside the Markdown and includes the boundary', () => {
  const races = gallery('races', true);
  const secondary = gallery('helper');
  secondary.config.after = { path: '/helper', ready: 'h1' };
  secondary.differences = fractions(0);
  secondary.differences.set('after-desktop-light.png', 0.00499);
  secondary.differences.set('after-mobile-dark.png', 0.005);
  const warnings: string[] = [];
  const report = compactGallery([secondary, races], root, [], (m) => warnings.push(m));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('--focus helper');
  expect(warnings[0]).toContain('after-desktop-light.png');
  expect(warnings[0]).not.toContain('after-mobile-dark.png');
  expect(report).toContain('2 routes** · 24 screenshots checked');
  expect(report).not.toContain('0.499%');
  expect(report).not.toContain('helper/after-desktop-light.png');
  expect(report).toContain('helper/before-mobile-dark.png');
  expect(report).toContain('helper/after-mobile-dark.png');
  secondary.differences = fractions('resized');
  expect(compactGallery([races, secondary], root)).toContain('helper/after-desktop-light.png');
});

it('preserves tiny changes to a focused screen and skips unrelated ones of any size', () => {
  const main = gallery('small-control');
  main.differences = fractions(0.000001);
  const other = gallery('unrelated', true);
  other.differences = fractions(0.8);
  expect(compactGallery([other, main], root)).not.toContain('small-control/');
  const report = compactGallery([other, main], root, ['small-control']);
  expect(images(preview(report))).toHaveLength(4);
  expect(report).toContain('small-control/after-mobile-dark.png');
  expect(report).not.toContain('unrelated');
  expect(report).not.toContain('interaction-');
  main.differences = fractions(0);
  const unchanged = compactGallery([other, main], root, ['small-control']);
  expect(images(unchanged)).toHaveLength(0);
  expect(unchanged).toContain('All captures');
});

it('keeps large reviews bounded with a single commit-pinned evidence link', () => {
  const all = Array.from({ length: 50 }, (_, i) => gallery('example-' + i, true));
  const report = compactGallery(all, root);
  expect(report).toContain('800 screenshots checked');
  expect(images(preview(report))).toHaveLength(6);
  expect(images(report)).toHaveLength(32);
  expect(report).toContain(
    '[All captures](https://github.com/owner/fork/tree/1234567/docs/images)',
  );
  expect(report.match(/\/tree\/1234567/g)).toHaveLength(1);
  expect(report.match(/<details>/g)).toHaveLength(2);
  expect(report).not.toContain('Additional screenshots by screen');
});

it('separates new features from comparisons without empty columns in either table', () => {
  const result = gallery('result', true);
  result.config['before-interaction'] = scene;
  result.differences.set('interaction-mobile-light.png', 0);
  const report = compactGallery([result], root);
  expect(report).toContain('20 screenshots checked');
  expect(report).toContain('| View | New feature |');
  expect(report).toContain('| Desktop · light · Interaction |');
  expect(report).toContain('| Mobile · light · Empty state |');
  expect(report).not.toContain('interaction-mobile-light.png');
  expect(report).not.toContain('—');
  const rows = report
    .split('\n')
    .filter((line) => line.startsWith('| Desktop') || line.startsWith('| Mobile'));
  for (const row of rows) {
    expect(images(row)).toHaveLength(row.includes('Empty state') ? 1 : 2);
    if (row.includes('Interaction'))
      expect(row).toMatch(/before-interaction-.+ \| .+\/interaction-/);
  }
  result.config.skipEmpty = true;
  const filtered = compactGallery([result], root);
  expect(filtered).not.toContain('New feature');
  expect(filtered).not.toContain('empty-');
});

it('keeps a changed action paired in the preview when the main screen is identical', () => {
  const g = gallery('settings', true);
  g.differences = fractions(0);
  g.config['before-interaction'] = scene;
  g.config['before-empty'] = scene;
  const report = compactGallery([g], root);
  const top = preview(report);
  expect(images(top)).toHaveLength(4);
  expect(top).toContain('before-interaction-mobile-light.png');
  expect(top).toContain('/interaction-mobile-light.png');
  expect(report).toContain('before-empty-desktop-light.png');
  expect(report).not.toContain('New feature');
});
