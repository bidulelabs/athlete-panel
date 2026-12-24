import { devices, screenshot, themes, type Device, type Review, type State } from './ui-review';

export type Gallery = {
  dir: string;
  config: Review;
  // Filenames whose decoded pixels match the corresponding before capture.
  identical: Set<string>;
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

function visibleViews({ config, identical }: Gallery) {
  const views: View[] = [];
  for (const theme of themes)
    for (const device of devices) {
      if (!identical.has(screenshot('after', device, theme)))
        views.push({ device, theme, states: config.before ? ['before', 'after'] : ['after'] });
      if (config.interaction) views.push({ device, theme, states: ['interaction'] });
      if (config.empty) views.push({ device, theme, states: ['empty'] });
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
  after: 'After',
  interaction: 'Interaction',
  empty: 'Empty state',
};
function table(g: Gallery, views: View[], source: string, compact = false) {
  const columns = views.some((v) => v.states.length === 2) ? ['Before', 'After'] : ['Screenshot'];
  const rows = views.map(({ device, theme, states }) => {
    const images = states.map((state) => {
      const url = source + '/' + g.dir + '/' + screenshot(state, device, theme);
      const alt = [label(g), names[state], device, theme].join(' · ');
      return compact && device === 'mobile'
        ? '[<img src="' + url + '" alt="' + alt + '" width="200">](' + url + ')'
        : '![' + alt + '](' + url + ')';
    });
    if (images.length < columns.length) images.unshift('—');
    const caption = [
      device === 'desktop' ? 'Desktop' : 'Mobile',
      theme,
      ...(states[0] === 'after' || states.length === 2 ? [] : [names[states[0]]]),
    ];
    return '| ' + caption.join(' · ') + ' | ' + images.join(' | ') + ' |';
  });
  return [
    '| View | ' + columns.join(' | ') + ' |',
    '| --- |' + ' --- |'.repeat(columns.length),
    ...rows,
  ].join('\n');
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
  const priority = (g: Gallery) => (g.config.major ? 2 : g.config.interactive ? 1 : 0);
  const groups = galleries
    .map((g) => ({ g, views: visibleViews(g) }))
    .sort((a, b) => priority(b.g) - priority(a.g));
  const candidates = groups.filter((group) => group.views.length);
  const featured = focus.length
    ? focus
        .map((id) => candidates.find(({ g }) => slug(g) === id))
        .filter((group) => group !== undefined)
    : candidates.filter(({ g }, i) => i === 0 || priority(g) > 0).slice(0, 2);
  return { groups, featured, candidates };
}

export function compactGallery(galleries: Gallery[], source: string, focus: string[] = []) {
  const { groups, featured, candidates } = selectGalleries(galleries, focus);
  const hidden = galleries.reduce((n, g) => n + g.identical.size, 0);
  const checked = groups.reduce(
    (n, { views }) => n + views.reduce((total, v) => total + v.states.length, 0),
    2 * hidden,
  );
  const routes = new Set(galleries.map(route));
  const sections = [
    '## Visual review',
    '**' +
      count(routes.size, 'route') +
      '** · ' +
      count(checked, 'screenshot') +
      ' checked · ' +
      count(hidden, 'identical pair') +
      ' hidden',
  ];
  const extra: string[] = [];
  // Leave room for the rest of the PR. Overflow remains available in the pinned file index.
  let remainingBudget = 36000;
  const originals: string[] = [];
  const tree = source.replace(
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//,
    'https://github.com/$1/tree/',
  );
  for (const group of [...featured, ...groups.filter((group) => !featured.includes(group))]) {
    const { g, views } = group;
    const rank = featured.indexOf(group);
    const shown = rank === -1 ? [] : preview(views, rank === 0);
    const title = label(g) + ' · ' + encodeURI(route(g));
    if (shown.length) sections.push('### ' + title, table(g, shown, source, true));
    const remaining = views.filter((v) => !shown.includes(v));
    if (remaining.length) {
      const block = details(
        title + ' · ' + count(remaining.length, 'view'),
        table(g, remaining, source),
      );
      if (block.length <= remainingBudget) {
        extra.push(block);
        remainingBudget -= block.length;
      }
    }
    const mockup = g.config.mockup ? ' · [Mockup review](' + g.config.mockup + ')' : '';
    originals.push(
      '- [' +
        title +
        '](' +
        tree +
        '/' +
        g.dir +
        ')' +
        mockup +
        (views.length ? '' : ' · unchanged'),
    );
  }
  if (!candidates.length) sections.push('All before and after screenshots are pixel-identical.');
  else if (!featured.length)
    sections.push(
      'The selected screens are unchanged. Expand the additional screenshots to review other screens.',
    );
  if (extra.length) sections.push(details('Additional screenshots by screen', extra.join('\n\n')));
  sections.push(details('All reviewed screens and original captures', originals.join('\n')));
  return sections.join('\n\n');
}
