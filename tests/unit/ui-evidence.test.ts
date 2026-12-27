import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { committedScreens, screenIndex } from '../../scripts/lib/ui-impact';
import { afterEach, expect, it, vi } from 'vitest';
import {
  affectsUI,
  changedFraction,
  changesSince,
  reviewPlans,
  type Change,
} from '../../scripts/lib/ui-evidence';
import {
  devices,
  reviewSchema,
  reviewPlan,
  pairs,
  comparisonsFile,
  screenshot,
  themes,
  viewports,
  type State,
} from '../../scripts/lib/ui-review';
import { prepareAttachments } from '../../scripts/lib/ui-attachments';
import { requireSyntheticServer } from '../e2e/setup';

const change = (path: string, status = 'M'): Change => ({
  path,
  status,
  mode: '100644',
  oldId: 'base',
  id: path,
});
const ui = change('plugins/calendar/client.tsx');
const scene = { path: '/calendar', ready: '.page-content' };
const config = { synthetic: true, change: 'new', interactive: false, major: false, after: scene };
const dir = 'docs/images/calendar/';
const review = change(dir + 'ui-review.json', 'A');
const revisions = { base: 'a'.repeat(40), head: 'b'.repeat(40) };
const root = './.runtime/ui-review/' + revisions.head;
const files = (state: State) =>
  devices.flatMap((d) => themes.map((t) => change(dir + screenshot(state, d, t), 'A')));
const read = (id: string) =>
  id === review.id ? Buffer.from(JSON.stringify(config)) : Buffer.from('fake');
const empty = screenIndex(new Map());
const index = (sources: Record<string, string>) => screenIndex(new Map(Object.entries(sources)));
const manifestFor = (...routes: string[]) =>
  JSON.stringify({ client: 'client.tsx', routes: routes.map((path) => ({ path })) });
const calendar = index({ 'plugins/calendar/manifest.json': manifestFor('/calendar') });
const check = async (
  changes: Change[],
  load: (id: string) => Buffer = read,
  before = empty,
  after = before,
  focus: string[] = [],
  warn?: (msg: string) => void,
) => {
  const local = new Set(
    changes
      .filter((c) => c.path.startsWith('docs/images/') && c.path.endsWith('.png'))
      .map((c) => c.path),
  );
  const plans = reviewPlans(
    changes.filter((c) => !local.has(c.path)),
    { before, after },
    load,
  );
  if (!plans.length) return 'No UI changes detected.';
  return (
    await prepareAttachments(
      plans,
      revisions,
      focus,
      (path) => {
        const file = path.slice(root.length + 1);
        if (!local.has(file)) throw new Error('Missing local image');
        return load(file);
      },
      warn,
    )
  ).block;
};
afterEach(() => vi.unstubAllGlobals());

it.each([
  'apps/web/app/login/page.tsx',
  'packages/ui/src/theme.ts',
  'instance/registry.client.ts',
  'plugins/races/profile.css',
  'personal-plugins/charts/widget.jsx',
  'apps/web/public/icon.png',
  'plugins/analysis/use-selection.ts',
  'plugins/analysis/chart-symbol.svg',
])('requires evidence even when %s is removed', async (path) => {
  await expect(check([change(path, 'D')])).rejects.toThrow('Screenshots missing');
});
it('excludes tooling, API routes, test files and server-only changes but includes browser helpers', async () => {
  const helper = change('plugins/race-analysis/forecast-lines.ts');
  const files = [
    'docs/design/mockups/chart.png',
    'scripts/tool.ts',
    'tests/e2e/app.tsx',
    'plugins/calendar/view.test.tsx',
    'apps/web/app/api/workspace/route.ts',
    'plugins/calendar/service.ts',
    'apps/worker/index.ts',
  ].map((p) => change(p));
  await expect(check(files)).resolves.toContain('No UI');
  const browser = index({
    'plugins/race-analysis/client.tsx': "'use client'; export * from './forecast-lines';",
    [helper.path]: 'export const label = 5;',
  });
  await expect(check([...files, helper], read, browser)).rejects.toThrow('forecast-lines.ts');
});
it('follows runtime aliases, re-exports and lazy imports from every consumer of a shared package', async () => {
  const helper = change('packages/contracts/src/domain.ts');
  const graph = index({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        moduleResolution: 'Bundler',
        paths: { '@contracts': ['./packages/contracts/src/index.ts'] },
      },
    }),
    'plugins/health/manifest.json': manifestFor('/health'),
    'plugins/health/client.tsx': "export * from '@contracts';",
    'plugins/activity-records/manifest.json': manifestFor('/activities'),
    'plugins/activity-records/client.tsx': "export const load = () => import('@contracts');",
    'plugins/athlete/manifest.json': manifestFor('/settings'),
    'plugins/athlete/client.tsx': "import type { Label } from '@contracts';",
    'packages/contracts/src/index.ts':
      "export { activityProviderLabel } from './domain'; export type { Label } from './types';",
    [helper.path]: 'export const activityProviderLabel = "Garmin";',
    'packages/contracts/src/types.ts': 'export type Label = string;',
    'packages/contracts/src/private.ts': 'export const server = 1;',
  });
  expect(graph.screens(helper.path)).toEqual(new Set(['/health', '/activities']));
  await expect(check([helper], read, graph)).rejects.toThrow(
    /domain\.ts[\s\S]*\/activities[\s\S]*\/health/,
  );
  await expect(
    check(
      [change('packages/contracts/src/types.ts'), change('packages/contracts/src/private.ts')],
      read,
      graph,
    ),
  ).resolves.toContain('No UI');
});

it('scopes named package imports to the screens that use each export', () => {
  const graph = index({
    'plugins/calendar/manifest.json': manifestFor('/calendar'),
    'plugins/calendar/client.tsx': "import { first as day } from '../../packages/helpers/src';",
    'plugins/charts/manifest.json': manifestFor('/charts'),
    'plugins/charts/client.tsx': "import { second } from '../../packages/helpers/src';",
    'packages/helpers/src/index.ts': "export * from './first'; export * from './second';",
    'packages/helpers/src/first.ts': 'export const first = 1;',
    'packages/helpers/src/second.ts': 'export const second = 2;',
  });
  expect(graph.screens('packages/helpers/src/index.ts')).toEqual(new Set(['/calendar', '/charts']));
  expect(graph.screens('packages/helpers/src/first.ts')).toEqual(new Set(['/calendar']));
  expect(graph.screens('packages/helpers/src/second.ts')).toEqual(new Set(['/charts']));
});

it('requires a before and after pair per affected route, including new files on existing screens', async () => {
  const graph = index({
    'plugins/calendar/manifest.json': manifestFor('/calendar'),
    'plugins/athlete/manifest.json': manifestFor('/settings'),
    'plugins/charts/manifest.json': manifestFor('/charts'),
  });
  const changed = [
    ui,
    change('plugins/athlete/new-control.tsx', 'A'),
    change('plugins/charts/chart.css', 'D'),
  ];
  const settings = change('docs/images/settings/ui-review.json', 'A');
  const charts = change('docs/images/charts/ui-review.json', 'A');
  const load = (id: string) => {
    const path = id === settings.id ? '/settings' : id === charts.id ? '/charts' : '/calendar';
    return Buffer.from(
      JSON.stringify({
        ...config,
        change: 'existing',
        before: { ...scene, path },
        after: { ...scene, path: path + '?day=1#focus' },
      }),
    );
  };
  await expect(check([...changed, review], load, graph)).rejects.toThrow(
    /\/charts[\s\S]*\/settings/,
  );
  await expect(check([ui, review], read, graph)).rejects.toThrow('/calendar requires matching');
  const crossed = () =>
    Buffer.from(JSON.stringify({ ...config, before: { ...scene, path: '/settings' } }));
  await expect(check([ui, review], crossed, graph)).rejects.toThrow('/calendar requires matching');
  await expect(check([...changed, review, settings, charts], load, graph)).rejects.toThrow(
    'before-desktop-light.png',
  );
});

async function pngs(matrix: Change[]) {
  const data = new Map<string, Buffer>();
  for (const [i, file] of matrix.entries()) {
    const size = viewports[file.path.includes('mobile') ? 'mobile' : 'desktop'];
    const pixels = Buffer.alloc(size.width * size.height * 3);
    pixels.fill(40 + i, 0, 5000);
    data.set(
      file.id,
      await sharp(pixels, { raw: { ...size, channels: 3 } })
        .png()
        .toBuffer(),
    );
  }
  return data;
}
it('keeps new routes separate from unchanged siblings and requires a baseline for a removed route', async () => {
  const manifest = change('plugins/calendar/manifest.json');
  const expanded = index({ [manifest.path]: manifestFor('/calendar', '/week') });
  const load = (removal: boolean) => (id: string) => {
    if (id === review.id)
      return Buffer.from(
        JSON.stringify({
          ...config,
          ...(removal
            ? { change: 'existing', before: { ...scene, path: '/week' } }
            : {
                major: true,
                mockup: 'https://github.com/bidulelabs/athlete-panel/issues/123',
                after: { ...scene, path: '/week' },
              }),
        }),
      );
    return Buffer.from(
      (id === 'base') === removal ? manifestFor('/calendar', '/week') : manifestFor('/calendar'),
    );
  };
  const matrix = files('after');
  const data = await pngs(matrix);
  const added = [manifest, change('instance/registry.client.ts'), review, ...matrix];
  const loadAdded = (id: string) => data.get(id) ?? load(false)(id);
  const gallery = await check(added, loadAdded, calendar, expanded);
  expect(gallery.match(/!\[|<img /g)).toHaveLength(2);
  expect(gallery).toContain('/week');
  await expect(check([...added, ui], loadAdded, calendar, expanded)).rejects.toThrow(
    '/calendar requires matching',
  );
  await expect(check(added.slice(0, -1), loadAdded, calendar, expanded)).rejects.toThrow(
    'after-mobile-dark.png',
  );
  await expect(check([manifest], load(true), expanded, calendar)).rejects.toThrow(
    'Removed page /week',
  );
  await expect(check([manifest, review], load(true), expanded, calendar)).rejects.toThrow(
    'before-desktop-light.png',
  );
});

const recipe = (slug: string) => change('docs/images/' + slug + '/ui-review.json', 'A');
const loadRecipe = (id: string) => {
  const target = { ...scene, path: '/' + id.split('/')[2] };
  return Buffer.from(
    JSON.stringify({ ...config, change: 'existing', before: target, after: target }),
  );
};

function garminGraph(registration: string) {
  return index({
    'plugins/garmin/manifest.json': JSON.stringify({
      routes: [{ path: '/garmin' }],
      slots: [
        { id: 'connection', kind: 'onboarding' },
        { id: 'expiry', kind: 'calendar-header' },
      ],
      client: 'client.tsx',
    }),
    'plugins/calendar/manifest.json': manifestFor('/calendar'),
    'plugins/athlete/manifest.json': manifestFor('/settings'),
    'plugins/garmin/client.tsx': `
      import { OnboardingConnection as Connect } from './onboarding-contribution';
      import { Alert } from './expiry';
      export const contributions = ${registration};
    `,
    'plugins/garmin/onboarding-contribution.tsx': `
      import { Button } from './buttons';
      import './onboarding.css';
      export function OnboardingConnection(){ return <Button/>; }
    `,
    'plugins/garmin/buttons.tsx': 'export const Button = () => null;',
    'plugins/garmin/expiry.tsx': 'export function Alert(){ return null; }',
  });
}
it('requires Settings for a Garmin onboarding edit even when the primary page is reviewed', () => {
  const graph = garminGraph('{ connection: Connect, expiry: Alert }');
  const impact = { before: graph, after: graph };
  const page = recipe('garmin');
  for (const file of ['onboarding-contribution.tsx', 'buttons.tsx', 'onboarding.css']) {
    const changed = change('plugins/garmin/' + file);
    expect(() => reviewPlans([changed, page], impact, loadRecipe)).toThrow('/settings requires');
    expect(reviewPlans([changed, page, recipe('settings')], impact, loadRecipe)).toHaveLength(2);
  }
  expect(
    reviewPlans(
      [change('plugins/garmin/expiry.tsx'), page, recipe('calendar')],
      impact,
      loadRecipe,
    ),
  ).toHaveLength(2);
  expect(
    reviewPlans([change('plugins/garmin/coverage.tsx'), page], impact, loadRecipe),
  ).toHaveLength(1);
});

it('keeps old and new slot hosts when components move and falls back on unresolved registrations', () => {
  const before = garminGraph('{ connection: Connect, expiry: Alert }');
  const after = garminGraph('{ connection: Alert, expiry: Connect }');
  const owner = recipe('garmin');
  for (const file of ['onboarding-contribution.tsx', 'client.tsx', 'registrations.tsx']) {
    const edit = change('plugins/garmin/' + file);
    expect(() =>
      reviewPlans([edit, owner, recipe('calendar')], { before, after }, loadRecipe),
    ).toThrow('/settings requires');
    expect(() =>
      reviewPlans([edit, owner, recipe('settings')], { before, after }, loadRecipe),
    ).toThrow('/calendar requires');
  }
  const removed = change('plugins/garmin/onboarding-contribution.tsx', 'D');
  const moved = garminGraph('{ connection: Alert, expiry: Alert }');
  expect(() => reviewPlans([removed, owner], { before, after: moved }, loadRecipe)).toThrow(
    '/settings requires',
  );
  const unknown = garminGraph('registerSlots()');
  expect(() =>
    reviewPlans(
      [change('plugins/garmin/buttons.tsx'), owner],
      { before: unknown, after: unknown },
      loadRecipe,
    ),
  ).toThrow('/settings requires');
});

it('requires reachable representatives for shared imports while retaining direct routes and global coverage', () => {
  const graph = index({
    'plugins/races/manifest.json': JSON.stringify({
      routes: [{ path: '/races' }],
      slots: [{ id: 'link', kind: 'workout-actions' }],
      client: 'client.tsx',
    }),
    'plugins/calendar/manifest.json': manifestFor('/calendar'),
    'plugins/training/manifest.json': manifestFor('/plans'),
    'plugins/other/manifest.json': manifestFor('/other'),
    'plugins/races/client.tsx':
      "import { Link } from './link'; export const contributions = { link: Link }; export * from '../../packages/helpers/format'",
    'plugins/races/link.tsx': 'export function Link() { return null; }',
    'packages/helpers/format.ts': "export const format='a'",
  });
  const impact = { before: graph, after: graph };
  const shared = change('packages/helpers/format.ts');
  const races = recipe('races'),
    other = recipe('other');
  expect(() => reviewPlans([shared, other], impact, loadRecipe)).toThrow('representative');
  expect(reviewPlans([shared, races], impact, loadRecipe)).toHaveLength(1);
  const direct = change('plugins/races/client.tsx');
  expect(() => reviewPlans([direct, recipe('calendar')], impact, loadRecipe)).toThrow(
    '/races requires',
  );
  expect(reviewPlans([direct, races], impact, loadRecipe)).toHaveLength(1);
  expect(() => reviewPlans([direct, races, ui], impact, loadRecipe)).toThrow('/calendar requires');
  const global = change('apps/web/app/globals.css');
  expect(() => reviewPlans([global, races], impact, loadRecipe)).toThrow('2 representative');
  expect(reviewPlans([global, races, other], impact, loadRecipe)).toHaveLength(2);
});

it('covers standalone app pages and plugins that only contribute to other pages', () => {
  const graph = index({
    'apps/web/app/login/page.tsx': '',
    'plugins/calendar/manifest.json': manifestFor('/calendar'),
    'plugins/training/manifest.json': manifestFor('/plans'),
    'personal-plugins/export/manifest.json': JSON.stringify({
      client: 'client.tsx',
      slots: [{ kind: 'plugin-settings' }, { kind: 'workout-actions' }],
    }),
  });
  expect(graph.screens('apps/web/app/login/login-form.tsx')).toEqual(new Set(['/login']));
  expect(graph.screens('personal-plugins/export/client.tsx')).toEqual(
    new Set(['/calendar', '/plans', '/plugins']),
  );
  expect(graph.screens('apps/web/app/globals.css')).toEqual(graph.pages);
});
it('compares plugin presentation fields independently of a version bump', () => {
  const m = change('plugins/charts/manifest.json');
  const fields = (title: string) => (id: string) =>
    Buffer.from(
      JSON.stringify({ version: id, routes: [{ title: id === 'base' ? 'Charts' : title }] }),
    );
  expect(affectsUI(m, new Set(), fields('Charts'))).toBe(false);
  expect(affectsUI(m, new Set(), fields('Stats'))).toBe(true);
});
it('requires explicit declarations, local routes, prior major design review and interactive scenes', () => {
  for (const extra of [
    { synthetic: false },
    { interactive: undefined },
    { after: { ...scene, path: '//example.com' } },
    { major: true },
    { major: true, mockup: 'https://example.com' },
    { interactive: true, empty: scene },
    { interactive: true, interaction: scene },
    { change: 'existing' },
  ])
    expect(reviewSchema.safeParse({ ...config, ...extra }).success).toBe(false);
  expect(
    reviewSchema.safeParse({
      ...config,
      major: true,
      mockup: 'https://github.com/bidulelabs/athlete-panel/issues/123#issuecomment-456',
      interactive: true,
      empty: scene,
      interaction: scene,
    }).success,
  ).toBe(true);
});
it('requires a linked mockup and the matching after scene for every newly registered page', async () => {
  const manifest = change('plugins/calendar/manifest.json', 'A');
  manifest.oldId = '0'.repeat(40);
  const mockup = 'https://github.com/bidulelabs/athlete-panel/issues/123';
  const load = (path: string, major: boolean) => (id: string) => {
    if (id === manifest.id) return Buffer.from(JSON.stringify({ routes: [{ path: '/calendar' }] }));
    if (id === review.id)
      return Buffer.from(JSON.stringify({ ...config, major, mockup, after: { ...scene, path } }));
    return read(id);
  };
  await expect(
    check([manifest, review], load('/calendar', false), empty, calendar),
  ).rejects.toThrow('New page');
  await expect(check([manifest, review], load('/races', true), empty, calendar)).rejects.toThrow(
    'New page',
  );
  await expect(
    check([manifest, review], load('/calendar?week=1', true), empty, calendar),
  ).rejects.toThrow('after-desktop-light.png');
});
it('rejects generated PNGs in Git, unsafe recipes and missing or fake local captures', async () => {
  const added = change(ui.path, 'A');
  const first = files('after')[0];
  expect(() => reviewPlans([first], undefined)).toThrow('Remove generated capture');
  expect(() => reviewPlans([change('.runtime/ui-review/example.png')], undefined)).toThrow(
    'Remove generated',
  );
  expect(() => reviewPlans([review, change(dir + 'renamed.PNG')], undefined)).toThrow(
    'Remove generated',
  );
  expect(reviewPlans([change('docs/images/manual/install.png')], undefined)).toEqual([]);
  await expect(check([added, review])).rejects.toThrow('after-desktop-light.png');
  for (const entry of [
    { ...review, mode: '120000' },
    { ...review, oldId: review.id },
  ])
    await expect(check([added, entry])).rejects.toThrow('Missing or unchanged');
  await expect(check([added, review, first])).rejects.toThrow('expected a PNG');
});
it('requires an explicit comparison choice for each action and empty state', () => {
  const existing = reviewSchema.parse({
    ...config,
    change: 'existing',
    before: scene,
    interactive: true,
    interaction: scene,
    empty: scene,
  });
  for (const invalid of [
    undefined,
    {},
    { interaction: 'new' },
    { empty: 'same' },
    { interaction: 'unchanged', empty: 'new' },
    { interaction: { ...scene, path: '//example.com' }, empty: 'same' },
    { interaction: 'same', empty: 'new', typo: true },
  ])
    expect(() => reviewPlan(existing, invalid)).toThrow();
  expect(() => reviewPlan(reviewSchema.parse(config), { empty: 'new' })).toThrow();
  const old = { ...scene, click: ['button.old-action'] };
  const plan = reviewPlan(existing, { interaction: old, empty: 'same' });
  expect(plan['before-interaction']).toEqual(old);
  expect(plan['before-empty']).toEqual(scene);
  const added = reviewPlan(existing, { interaction: 'new', empty: 'unchanged' });
  expect(added['before-interaction']).toBeUndefined();
  expect(added['before-empty']).toBeUndefined();
  expect(added.skipEmpty).toBe(true);
});

it('checks committed comparison files and compares only matching devices, themes and states', async () => {
  const companion = change(dir + comparisonsFile, 'A');
  const matrix = pairs.flatMap((pair) => pair.flatMap(files));
  const data = await pngs(matrix);
  const existing = {
    ...config,
    change: 'existing',
    before: scene,
    interactive: true,
    interaction: scene,
    empty: scene,
  };
  data.set(review.id, Buffer.from(JSON.stringify(existing)));
  data.set(companion.id, Buffer.from(JSON.stringify({ interaction: 'same', empty: 'same' })));
  const load = (id: string) => data.get(id) ?? read(id);
  const changed = [ui, review, ...matrix];
  await expect(check(changed, load)).rejects.toThrow(comparisonsFile);
  await expect(check([...changed, { ...companion, mode: '120000' }], load)).rejects.toThrow(
    comparisonsFile,
  );
  changed.push(companion);
  for (const name of ['before-interaction-desktop-light.png', 'before-empty-desktop-light.png'])
    await expect(
      check(
        changed.filter((c) => !c.path.endsWith(name)),
        load,
      ),
    ).rejects.toThrow(name);
  const path = dir + 'before-interaction-desktop-light.png';
  data.set(path, load(dir + 'interaction-desktop-light.png'));
  const paired = await check(changed, load);
  expect(paired).toContain('24 screenshots checked');
  expect(paired).not.toContain('interaction-desktop-light.png');
  expect(paired).toMatch(/before-interaction-(mobile|desktop)-(light|dark)\.png/);
  expect(paired).toMatch(/before-empty-(mobile|desktop)-(light|dark)\.png/);
  data.set(path, load(dir + 'before-desktop-light.png'));
  await expect(check(changed, load)).rejects.toThrow('duplicates');
  data.set(companion.id, Buffer.from(JSON.stringify({ interaction: 'new', empty: 'unchanged' })));
  const single = await check(changed, load);
  expect(single).toContain('16 screenshots checked');
  expect(single).toContain('| View | New feature |');
  expect(single).not.toContain('empty-desktop');
  await expect(
    check(
      changed.filter((c) => !c.path.endsWith('/empty-desktop-light.png')),
      load,
    ),
  ).rejects.toThrow('empty-desktop-light.png');
}, 15000);

it('measures changed pixels once across RGBA channels and handles taller screenshots', () => {
  const before = Buffer.alloc(800);
  const after = Buffer.from(before);
  expect(changedFraction(before, after)).toBe(0);
  after.fill(255, 0, 4);
  expect(changedFraction(before, after)).toBe(0.005);
  after[799] = 1;
  expect(changedFraction(before, after)).toBe(0.01);
  expect(changedFraction(before, Buffer.alloc(804))).toBe('resized');
});
it('requires four decoded images per scene and a baseline for modifications', async () => {
  const matrix = files('after');
  const data = await pngs(matrix);
  const load = (id: string) => data.get(id) ?? read(id);
  const added = [change(ui.path, 'A'), review, ...matrix];
  const result = await check(added, load);
  expect(result.match(/!\[|<img /g)).toHaveLength(2);
  expect(result).toContain(root + '/' + dir + 'after-mobile-light.png');
  await expect(check(added.slice(0, -1), load)).rejects.toThrow('after-mobile-dark.png');
  await expect(check([ui, ...added.slice(1)], load)).rejects.toThrow('before scene');
  const baseline = files('before');
  data.set(
    review.id,
    Buffer.from(JSON.stringify({ ...config, change: 'existing', before: scene })),
  );
  for (const [i, file] of baseline.entries()) data.set(file.id, load(matrix[i].id));
  const existing = [ui, review, ...matrix, ...baseline];
  const unchanged = await check(existing, load);
  expect(unchanged).toContain('8 screenshots checked');
  expect(unchanged).toContain('Identical on both builds');
  expect(unchanged.match(/!\[/g)).toHaveLength(1);
  expect(unchanged).not.toContain('All captures');
  // Distinct PNG encodings of the same pixels must still count as identical.
  const recoded = await sharp(load(matrix[0].id)).png({ compressionLevel: 1 }).toBuffer();
  expect(recoded.equals(load(matrix[0].id))).toBe(false);
  data.set(baseline[0].id, recoded);
  expect(await check(existing, load)).toBe(unchanged);
  const updated = await sharp(load(matrix[3].id)).negate().png().toBuffer();
  data.set(matrix[3].id, updated);
  const phoneOnly = await check(existing, load);
  expect(phoneOnly).toContain('8 screenshots checked');
  expect(phoneOnly).toContain('before-mobile-dark.png');
  expect(phoneOnly).toContain('after-mobile-dark.png');
  expect(phoneOnly).not.toContain('desktop-light.png');
  const copy = [review, ...matrix, ...baseline].map((c) => ({
    ...c,
    path: c.path.replace('calendar/', 'other/'),
  }));
  await expect(
    check([...existing, ...copy], (id) => load(id.replace('other/', 'calendar/'))),
  ).rejects.toThrow('duplicates docs/images/calendar/');
  data.set(matrix[1].id, load(matrix[0].id));
  await expect(check(existing, load)).rejects.toThrow('duplicates');
  data.set(matrix[1].id, load(matrix[2].id));
  await expect(check(existing, load)).rejects.toThrow('1440px');
  data.set(matrix[1].id, load(matrix[0].id).subarray(0, 40));
  await expect(check(existing, load)).rejects.toThrow('after-desktop-dark.png');
});
it('validates all local states without publishing unrelated screens', async () => {
  const existing = [review, ...files('before'), ...files('after')];
  const related = existing.map((c) => change(c.path.replace('calendar/', 'other/'), 'A'));
  const all = [...existing, ...related];
  const data = await pngs(all.filter((c) => c.path.endsWith('.png')));
  for (const file of [review, related[0]]) {
    const path = file === review ? '/calendar' : '/other';
    data.set(
      file.id,
      Buffer.from(
        JSON.stringify({
          ...config,
          change: 'existing',
          before: { ...scene, path },
          after: { ...scene, path },
        }),
      ),
    );
  }
  const warnings: string[] = [];
  const opts = {
    read: (path: string) => data.get(path)!,
    focus: ['calendar'],
    warn: (msg: string) => warnings.push(msg),
  };
  const text = await check(all, opts.read, empty, empty, opts.focus, opts.warn);
  expect(text).toContain('16 screenshots checked');
  expect(text).toContain('calendar/before-desktop-light.png');
  expect(text).not.toContain('other/');
  expect(warnings.join('\n')).toContain('--focus other');
  await expect(check(all.slice(0, -1), opts.read, empty, empty, opts.focus)).rejects.toThrow(
    'other/after-mobile-dark.png',
  );
});

it('uses both committed graphs across renames and divergent base commits', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'visual-diff-'));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Synthetic', '-c', 'user.email=test@example.org', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();
  try {
    git('init', '-q');
    mkdirSync(join(cwd, 'plugins/calendar'), { recursive: true });
    mkdirSync(join(cwd, 'packages/shared'), { recursive: true });
    writeFileSync(join(cwd, 'plugins/calendar/manifest.json'), manifestFor('/calendar'));
    writeFileSync(
      join(cwd, 'plugins/calendar/client.tsx'),
      "export * from '../../packages/shared/label';",
    );
    writeFileSync(join(cwd, 'packages/shared/label.ts'), "export const title = 'Day';");
    git('add', '.');
    git('commit', '-qm', 'base');
    const start = git('rev-parse', 'HEAD');
    git('mv', 'packages/shared/label.ts', 'packages/shared/title.ts');
    writeFileSync(
      join(cwd, 'plugins/calendar/client.tsx'),
      "export * from '../../packages/shared/title';",
    );
    git('add', '.');
    git('commit', '-qm', 'rename');
    const head = git('rev-parse', 'HEAD');
    git('checkout', '-q', '--detach', start);
    writeFileSync(join(cwd, 'plugins/calendar/manifest.json'), manifestFor('/other'));
    git('add', '.');
    git('commit', '-qm', 'later');
    expect(changesSince('HEAD', head, cwd).map((c) => [c.status, c.path])).toEqual([
      ['D', 'packages/shared/label.ts'],
      ['A', 'packages/shared/title.ts'],
      ['M', 'plugins/calendar/client.tsx'],
    ]);
    const graph = committedScreens('HEAD', head, cwd);
    expect(graph.before.browser.get('packages/shared/label.ts')).toEqual(new Set(['/calendar']));
    expect(graph.after.browser.has('packages/shared/label.ts')).toBe(false);
    expect(graph.after.browser.get('packages/shared/title.ts')).toEqual(new Set(['/calendar']));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
it('refuses remote origins, redirects and ordinary loopback instances before login', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ready' }) });
  vi.stubGlobal('fetch', fetch);
  for (const origin of [
    'https://example.org',
    'https://localhost.example.org',
    'http://localhost@evil.example',
    'http://127.0.0.1:3000/path',
  ])
    await expect(requireSyntheticServer(origin)).rejects.toThrow('isolated loopback');
  expect(fetch).not.toHaveBeenCalled();
  await expect(requireSyntheticServer('http://127.0.0.1:3000')).rejects.toThrow('Refusing');
  expect(fetch).toHaveBeenCalledWith(
    'http://127.0.0.1:3000/api/health',
    expect.objectContaining({ redirect: 'error' }),
  );
});
it('enforces live evidence independently and through verify until the required-check switch', () => {
  const full = readFileSync('.github/workflows/verify.yml', 'utf8');
  const review = readFileSync('.github/workflows/ui-evidence.yml', 'utf8');
  const fallback = full.split('  check:\n')[1].split('  local-setup-rehearsal:')[0];
  const gallery = review.split('  ui-evidence:\n')[0];
  for (const step of [fallback, gallery]) {
    expect(step).toContain('pnpm ui:check "$UI_BASE_SHA" "$UI_HEAD_SHA" --ci');
    expect(step).toContain('pull-requests: read');
    expect(step).toContain('application/vnd.github.full+json');
    expect(step).toContain('UI_PULL_PATH: ${{ runner.temp }}/ui-pull.json');
    expect(step.slice(step.indexOf('actions/checkout'))).not.toContain('GH_TOKEN');
    expect(step).not.toMatch(/github.actor|continue-on-error|: write/);
  }
  for (const workflow of [full, review])
    expect(workflow).toContain(
      'types: [opened, synchronize, reopened, edited, ready_for_review, converted_to_draft]',
    );
  expect(review).toContain('group: ui-evidence-${{ github.event.number }}');
  expect(review).toContain('cancel-in-progress: true');
  expect(review).toContain('if: always()\n    needs: review-gallery');
  expect(review).not.toMatch(/pull_request_target|: write/);
  expect(fallback).toContain("needs.route.outputs.independent != 'true'");
  expect(full).toContain('needs: [check,');
});
