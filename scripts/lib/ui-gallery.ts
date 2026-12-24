import {
  devices,
  screenshot,
  pairs,
  themes,
  type Device,
  type Review,
  type State,
} from './ui-review';

export type Gallery = {
  dir: string;
  config: Review;
  // Head filenames mapped to the fraction of changed pixels in their matched pair.
  differences: Map<string, number | 'resized'>;
};

type View = { device: Device; theme: (typeof themes)[number]; states: State[] };
const slug = (g: Gallery) => g.dir.split('/').pop()!;
const route = (g: Gallery) =>
  new URL(g.config.after.path, 'http://localhost').pathname.replace(/\/+$/, '') || '/';
const label = (g: Gallery) =>
  slug(g)
    .replace(/^\d+-/, '')
    .replaceAll('-', ' ')
    .replace(/^./, (c) => c.toUpperCase());
const details = (summary: string, body: string) =>
  ['<details>', '<summary>' + summary + '</summary>', '', body, '', '</details>'].join('\n');
const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

const threshold = 0.005;
function visibleViews({ config, differences }: Gallery, keepSmall: boolean) {
  const views: View[] = [];
  for (const theme of themes)
    for (const device of devices) {
      for (const [before, after] of pairs) {
        if (!config[after] || (after === 'empty' && config.skipEmpty)) continue;
        const delta = differences.get(screenshot(after, device, theme));
        if (
          delta === undefined ||
          delta === 'resized' ||
          delta >= threshold ||
          (keepSmall && delta > 0)
        )
          views.push({ device, theme, states: config[before] ? [before, after] : [after] });
      }
    }
  return views;
}

function preview(views: View[], primary: boolean) {
  // Always keep comparisons together. Prefer a changed pair over a standalone action.
  const comparable = views.filter((v) => v.states.includes('after'));
  const options = comparable.length ? comparable : views;
  const desktop = options.find((v) => v.device === 'desktop');
  const mobile = options.find((v) => v.device === 'mobile');
  return [desktop, primary || !desktop ? mobile : undefined].filter((v): v is View => !!v);
}

const names = {
  before: 'Before',
  'before-interaction': 'Interaction before',
  'before-empty': 'Empty state before',
  after: 'After',
  interaction: 'Interaction',
  empty: 'Empty state',
};
function tables(g: Gallery, views: View[], source: string, compact = false) {
  const paired = views.filter((v) => v.states.length === 2);
  const added = views.filter((v) => v.states.length === 1);
  return [
    paired.length ? table(g, paired, source, compact, ['Before', 'After']) : '',
    added.length ? table(g, added, source, compact, ['New feature']) : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function table(g: Gallery, views: View[], source: string, compact: boolean, columns: string[]) {
  const rows = views.map(({ device, theme, states }) => {
    const images = states.map((state) => {
      const url = source + '/' + g.dir + '/' + screenshot(state, device, theme);
      const alt = [label(g), names[state], device, theme].join(' · ');
      return compact && device === 'mobile'
        ? '[<img src="' + url + '" alt="' + alt + '" width="200">](' + url + ')'
        : '![' + alt + '](' + url + ')';
    });
    const state = states[states.length - 1];
    const caption = [
      device === 'desktop' ? 'Desktop' : 'Mobile',
      theme,
      ...(state === 'after' ? [] : [names[state]]),
    ];
    return '| ' + caption.join(' · ') + ' | ' + images.join(' | ') + ' |';
  });
  return [
    '| View | ' + columns.join(' | ') + ' |',
    '| --- |' + ' --- |'.repeat(columns.length),
    ...rows,
  ].join('\n');
}

function priority(g: Gallery) {
  // Prefer a new screen or an explicitly reviewed workflow over incidental shell changes.
  const extent = Math.max(0, ...[...g.differences.values()].map((d) => (d === 'resized' ? 1 : d)));
  return (g.config.major || !g.config.before ? 4 : g.config.interactive ? 2 : 0) + extent;
}

function selectGalleries(galleries: Gallery[], focus: string[]) {
  if (
    focus.length > 2 ||
    new Set(focus).size !== focus.length ||
    focus.some((id) => !galleries.some((g) => slug(g) === id))
  )
    throw new Error(
      'Choose one or two distinct review folder names with --focus. Available folders: ' +
        galleries.map(slug).join(', '),
    );
  // An explicit choice also limits the folded views. Shared dependencies can reach
  // unrelated screens that should stay in the complete evidence only.
  const ordered = focus.length
    ? focus.map((id) => galleries.find((g) => slug(g) === id)!)
    : [...galleries].sort((a, b) => priority(b) - priority(a));
  return ordered
    .map((g) => ({
      g,
      views: visibleViews(g, focus.length > 0 || galleries.length === 1 || g.config.major),
    }))
    .filter((group) => group.views.length)
    .slice(0, 2);
}

function reviewSmallChanges(galleries: Gallery[], warn: (message: string) => void) {
  for (const g of galleries) {
    const small: string[] = [];
    for (const [file, change] of g.differences)
      if (typeof change === 'number' && change > 0 && change < threshold)
        small.push(file + ' (' + (change * 100).toPrecision(3) + '%)');
    if (small.length)
      warn(
        'Review small changes in ' +
          g.dir +
          ' with --focus ' +
          slug(g) +
          '. A label or control may have changed. ' +
          small.join(', '),
      );
  }
}

function feature(g: Gallery, views: View[], source: string, primary: boolean) {
  const title = label(g) + ' · ' + encodeURI(route(g));
  const shown = preview(views, primary);
  const remaining = views.filter((v) => !shown.includes(v));
  return {
    main: '### ' + title + '\n\n' + tables(g, shown, source, true),
    more: remaining.length ? details('More views · ' + title, tables(g, remaining, source)) : '',
  };
}

export function compactGallery(
  galleries: Gallery[],
  source: string,
  focus: string[] = [],
  warn?: (message: string) => void,
) {
  const featured = selectGalleries(galleries, focus);
  if (warn) reviewSmallChanges(galleries, warn);
  const checked = galleries.reduce(
    (n, g) =>
      n + pairs.flat().filter((state) => g.config[state]).length * devices.length * themes.length,
    0,
  );
  const routes = new Set(galleries.map(route));
  const tree = source.replace(
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//,
    'https://github.com/$1/tree/',
  );
  const panels = featured.map(({ g, views }, i) => feature(g, views, source, i === 0));
  const sections = [
    '## Visual review',
    '**' +
      count(routes.size, 'route') +
      '** · ' +
      count(checked, 'screenshot') +
      ' checked · [All captures](' +
      tree +
      '/docs/images)',
    ...panels.map((panel) => panel.main),
    ...panels.map((panel) => panel.more).filter(Boolean),
  ];
  if (!featured.length)
    sections.push(
      'No preview to show. Check the original captures for identical or small differences.',
    );
  const mockups = [
    ...new Set(galleries.flatMap(({ config }) => (config.mockup ? [config.mockup] : []))),
  ];
  if (mockups.length)
    sections.push(
      mockups
        .map(
          (url, i) =>
            '[Mockup review' + (mockups.length > 1 ? ' ' + (i + 1) : '') + '](' + url + ')',
        )
        .join(' · '),
    );
  return sections.join('\n\n');
}
