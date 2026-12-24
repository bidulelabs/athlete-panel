import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { manifestPath, uiSource, type ScreenIndex } from './ui-impact';
import {
  devices,
  reviewPath,
  reviewSchema,
  screenshot,
  states,
  themes,
  viewports,
  type Device,
  type Review,
} from './ui-review';

export type Change = { path: string; status: string; mode: string; oldId: string; id: string };
const git = (args: string[], cwd?: string) =>
  execFileSync('git', args, { cwd, maxBuffer: 8 * 1024 * 1024 });

// Compare the actual PR commits, including deletes and both sides of renames. No API pagination,
// shell quoting, working-tree symlinks or untracked local screenshots enter the decision.
export function changesSince(base: string, head: string, cwd?: string): Change[] {
  const commit = (ref: string) =>
    git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], cwd)
      .toString()
      .trim();
  const parts = git(
    [
      'diff',
      '--raw',
      '--no-abbrev',
      '--no-renames',
      '-z',
      commit(base) + '...' + commit(head),
      '--',
    ],
    cwd,
  )
    .toString()
    .split('\0');
  const changes: Change[] = [];
  for (let i = 0; i < parts.length - 1; i += 2) {
    const [, mode, oldId, id, status] = parts[i].split(' ');
    changes.push({ path: parts[i + 1], status, mode, oldId, id });
  }
  return changes;
}
const readBlob = (id: string): Buffer => git(['cat-file', 'blob', id]);

function manifestUI(id: string, read: typeof readBlob) {
  if (/^0+$/.test(id)) return null;
  const { name, description, routes, slots, client } = JSON.parse(read(id).toString());
  return { name, description, routes: (routes ?? []) as { path: string }[], slots, client };
}
export function affectsUI(change: Change, browser: Set<string>, read = readBlob) {
  const file = change.path;
  if (!uiSource(file)) return false;
  if (/\.(?:[jt]sx|s?css|sass|less|html?|svg|png|jpe?g|avif|gif|webp|ico|woff2?|ttf)$/i.test(file))
    return true;
  if (
    /^(?:packages\/ui\/src\/|apps\/web\/(?:app\/(?!api\/)|public\/|pwa\/|navigation\.)|instance\/.*\.client\.)/.test(
      file,
    )
  )
    return true;
  if (manifestPath.test(file))
    return (
      JSON.stringify(manifestUI(change.oldId, read)) !== JSON.stringify(manifestUI(change.id, read))
    );
  return browser.has(file) || /(?:^|\/)(?:client|use-[^/]+|.*[.-]client)\.[cm]?[tj]s$/.test(file);
}

async function inspectPng(bytes: Buffer, device: Device) {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    throw new Error('expected a PNG');
  const { width, height } = viewports[device];
  const image = sharp(bytes, { limitInputPixels: 8_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (meta.width !== width || meta.height < height)
    throw new Error(`expected ${width}px wide and at least ${height}px tall`);
  const pixels = await image.ensureAlpha().raw().toBuffer();
  if (pixels.every((b, i) => b === pixels[i % 4])) throw new Error('blank screenshot');
  return createHash('sha256').update(pixels).digest('hex');
}

async function screenshotRows(
  config: Review,
  dir: string,
  source: string,
  fresh: typeof readBlob,
  seen: Map<string, string>,
) {
  const lines: string[] = [];
  for (const state of states) {
    if (!config[state]) continue;
    const cells: string[] = [];
    for (const device of devices)
      for (const theme of themes) {
        const path = dir + '/' + screenshot(state, device, theme);
        const bytes = fresh(path);
        const hash = await inspectPng(bytes, device).catch((e) => {
          throw new Error(`${path} — ${e.message}`);
        });
        // A phone-only change may leave the matching desktop view pixel-identical.
        const previous = seen.get(hash);
        if (
          previous &&
          !(state === 'after' && previous === dir + '/' + screenshot('before', device, theme))
        )
          throw new Error(`${path} duplicates ${previous}`);
        seen.set(hash, path);
        cells.push(`![${state} ${device} ${theme}](${source}/${path})`);
      }
    lines.push(`| ${state} | ${cells.join(' | ')} |`);
  }

  return lines;
}

type Impact = { before: ScreenIndex; after: ScreenIndex };
const route = (path: string) =>
  new URL(path, 'http://localhost').pathname.replace(/\/+$/, '') || '/';

function scopeManifest(change: Change, screens: Set<string>, read: typeof readBlob) {
  const old = manifestUI(change.oldId, read);
  const next = manifestUI(change.id, read);
  // A route-only edit should not recapture unrelated siblings in the same manifest.
  if (
    old &&
    next &&
    JSON.stringify({ ...old, routes: [] }) === JSON.stringify({ ...next, routes: [] })
  ) {
    screens.clear();
    for (const route of [...old.routes, ...next.routes])
      if (
        JSON.stringify(old.routes.find((r) => r.path === route.path)) !==
        JSON.stringify(next.routes.find((r) => r.path === route.path))
      )
        screens.add(route.path);
  } else if (old && next && (old.name !== next.name || old.description !== next.description)) {
    screens.add('/plugins');
  }
}

function affectedScreens(ui: Change[], { before, after }: Impact, read: typeof readBlob) {
  const required = new Set<string>();
  let baseline = false;
  for (const change of ui) {
    const file = change.path;
    // The registry generator is independently verified. Use the changed manifests to
    // scope its output instead of requiring a new page to recapture the whole workspace.
    if (file === 'instance/registry.client.ts' && ui.some((c) => manifestPath.test(c.path)))
      continue;
    const screens = new Set([
      ...(change.status !== 'A' ? before.screens(file) : []),
      ...(change.status !== 'D' ? after.screens(file) : []),
    ]);
    if (manifestPath.test(file)) scopeManifest(change, screens, read);
    for (const path of screens) required.add(path);
    if (!screens.size && change.status !== 'A') baseline = true;
  }
  return { required, baseline };
}

function missingScreens(ui: Change[], reviews: Review[], impact: Impact, read: typeof readBlob) {
  const { before, after } = impact;
  const { required, baseline } = affectedScreens(ui, impact, read);
  const missing: string[] = [];
  for (const path of [...required].sort()) {
    const matching = reviews.filter((r) => route(r.after.path) === route(path));
    const prior = reviews.filter((r) => r.before && route(r.before.path) === route(path));
    if (!before.pages.has(path)) {
      if (!matching.some((r) => r.major))
        missing.push(
          'New page ' +
            path +
            ' requires a major review with a mockup link and its own after scene.',
        );
    } else if (!after.pages.has(path)) {
      if (!prior.some((r) => after.pages.has(route(r.after.path))))
        missing.push(
          'Removed page ' + path + ' requires a before scene and a replacement page after.',
        );
    } else if (!matching.some((r) => prior.includes(r))) {
      missing.push(path + ' requires matching before and after scenes in the same review.');
    }
  }
  if (baseline && !reviews.some((r) => r.before))
    missing.push('An existing UI file changed. Include a before scene captured on the base build.');
  return missing;
}

export async function checkEvidence(
  changes: Change[],
  impact: Impact | undefined,
  source: string,
  read = readBlob,
) {
  const browser = new Set([
    ...(impact?.before.browser.keys() ?? []),
    ...(impact?.after.browser.keys() ?? []),
  ]);
  const files = new Map(changes.map((c) => [c.path, c]));
  const ui = changes.filter((c) => affectsUI(c, browser, read));
  const reviews = changes.filter((c) => reviewPath.test(c.path) && c.status !== 'D');
  if (!reviews.length && !ui.length) return 'No UI changes detected.';
  const fresh = (path: string) => {
    const change = files.get(path);
    if (!change || change.mode !== '100644' || change.oldId === change.id)
      throw new Error(`Missing or unchanged PR file ${path}`);
    return read(change.id);
  };
  const plans = reviews.map((entry) => ({
    dir: dirname(entry.path),
    config: reviewSchema.parse(JSON.parse(fresh(entry.path).toString())),
  }));
  const missing = impact
    ? missingScreens(
        ui,
        plans.map((p) => p.config),
        impact,
        read,
      )
    : [];
  if (!plans.length)
    missing.unshift(
      `Screenshots missing for ${JSON.stringify(ui[0].path)}. Add docs/images/<slug>/ui-review.json per screen.`,
    );
  if (missing.length) throw new Error(missing.join('\n'));
  const seen = new Map<string, string>();
  const lines = ['## Visual review', ''];
  for (const { dir, config } of plans) {
    lines.push('### ' + dir.split('/').pop() + ' · ' + encodeURI(route(config.after.path)), '');
    if (config.mockup) lines.push(`[Mockup review](${config.mockup})`, '');
    lines.push(
      '| State | Desktop light | Desktop dark | Mobile light | Mobile dark |',
      '| --- | --- | --- | --- | --- |',
    );
    lines.push(...(await screenshotRows(config, dir, source, fresh, seen)));
    lines.push('');
  }
  return lines.join('\n');
}
