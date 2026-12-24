import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { affectsUI, changesSince, checkEvidence, type Change } from '../../scripts/lib/ui-evidence';
import {
  devices,
  reviewSchema,
  screenshot,
  themes,
  viewports,
  type State,
} from '../../scripts/lib/ui-review';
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
const root = 'https://raw.githubusercontent.com/owner/project/commit';
const files = (state: State) =>
  devices.flatMap((d) => themes.map((t) => change(dir + screenshot(state, d, t), 'A')));
const read = (id: string) =>
  id === review.id ? Buffer.from(JSON.stringify(config)) : Buffer.from('fake');
const check = (changes: Change[], load: (id: string) => Buffer = read) =>
  checkEvidence(changes, new Set(), root, load);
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
  await expect(checkEvidence([...files, helper], new Set([helper.path]), root)).rejects.toThrow(
    'forecast-lines.ts',
  );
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
  await expect(check([manifest, review], load('/calendar', false))).rejects.toThrow('New page');
  await expect(check([manifest, review], load('/races', true))).rejects.toThrow('New page');
  await expect(check([manifest, review], load('/calendar?week=1', true))).rejects.toThrow(
    'after-desktop-light.png',
  );
});
it('fails on placeholders, omitted files, unchanged files and symlinks', async () => {
  const added = change(ui.path, 'A');
  await expect(check([added, review])).rejects.toThrow('after-desktop-light.png');
  const first = files('after')[0];
  for (const entry of [
    { ...first, mode: '120000' },
    { ...first, oldId: first.id },
  ])
    await expect(check([added, review, entry])).rejects.toThrow('Missing or unchanged');
  await expect(check([added, review, first])).rejects.toThrow('expected a PNG');
});
it('requires four decoded images per scene and a baseline for modifications', async () => {
  const matrix = files('after');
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
  const load = (id: string) => data.get(id) ?? read(id);
  const added = [change(ui.path, 'A'), review, ...matrix];
  const result = await check(added, load);
  expect(result.match(/!\[/g)).toHaveLength(4);
  expect(result).toContain(root + '/' + dir + 'after-mobile-dark.png');
  await expect(check(added.slice(0, -1), load)).rejects.toThrow('after-mobile-dark.png');
  await expect(check([ui, ...added.slice(1)], load)).rejects.toThrow('before scene');
  const baseline = files('before');
  data.set(
    review.id,
    Buffer.from(JSON.stringify({ ...config, change: 'existing', before: scene })),
  );
  for (const [i, file] of baseline.entries()) data.set(file.id, load(matrix[i].id));
  const existing = [ui, review, ...matrix, ...baseline];
  expect((await check(existing, load)).match(/!\[/g)).toHaveLength(8);
  data.set(matrix[1].id, load(matrix[0].id));
  await expect(check(existing, load)).rejects.toThrow('duplicates');
  data.set(matrix[1].id, load(matrix[2].id));
  await expect(check(existing, load)).rejects.toThrow('1440px');
  data.set(matrix[1].id, load(matrix[0].id).subarray(0, 40));
  await expect(check(existing, load)).rejects.toThrow('after-desktop-dark.png');
});
it('detects renames and deletion of UI even with spaces in the filename and divergent base commits', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'visual-diff-'));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Synthetic', '-c', 'user.email=test@example.org', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();
  try {
    git('init', '-q');
    writeFileSync(join(cwd, 'old view.tsx'), 'example');
    git('add', '.');
    git('commit', '-qm', 'base');
    const start = git('rev-parse', 'HEAD');
    git('mv', 'old view.tsx', 'view.ts');
    git('commit', '-qm', 'rename');
    const head = git('rev-parse', 'HEAD');
    git('checkout', '-q', '--detach', start);
    writeFileSync(join(cwd, 'base.tsx'), 'base only');
    git('add', '.');
    git('commit', '-qm', 'later');
    expect(changesSince('HEAD', head, cwd).map((c) => [c.status, c.path])).toEqual([
      ['D', 'old view.tsx'],
      ['A', 'view.ts'],
    ]);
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
it('gates every pull request through the existing required verify job', () => {
  const yaml = readFileSync('.github/workflows/verify.yml', 'utf8');
  const step = yaml.split('  check:\n')[1].split('  local-setup-rehearsal:')[0];
  expect(step).toContain('pnpm ui:check "$UI_BASE_SHA" "$UI_HEAD_SHA"');
  expect(step).toContain("if: github.event_name == 'pull_request'\n");
  expect(step).not.toMatch(/github.actor|continue-on-error/);
  expect(yaml).toContain('needs: [check,');
});
