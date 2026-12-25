import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { type Gallery } from './ui-gallery';
import { manifestPath, uiSource, type ScreenIndex } from './ui-impact';
import {
  devices,
  reviewPath,
  reviewSchema,
  screenshot,
  pairs,
  reviewPlan,
  comparisonsFile,
  type State,
  themes,
  viewports,
  type Device,
  type Review,
} from './ui-review';

export type Change = { path: string; status: string; mode: string; oldId: string; id: string };
const git = (args: string[], cwd?: string) =>
  execFileSync('git', args, { cwd, maxBuffer: 8 * 1024 * 1024 });

// Compare the actual PR commits, including deletes and both sides of renames. No API pagination,
// shell quoting or working-tree symlinks affect which recipes the PR requires.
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

export const maxBytes = 8 * 1024 * 1024;
export async function inspectPng(bytes: Buffer, device: Device) {
  if (bytes.length > maxBytes) throw new Error('PNG exceeds 8 MiB');
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    throw new Error('expected a PNG');
  const { width, height } = viewports[device];
  const image = sharp(bytes, { limitInputPixels: 8_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (meta.width !== width || meta.height < height)
    throw new Error(`expected ${width}px wide and at least ${height}px tall`);
  const pixels = await image.ensureAlpha().raw().toBuffer();
  if (pixels.every((b, i) => b === pixels[i % 4])) throw new Error('blank screenshot');
  return { pixels, hash: createHash('sha256').update(pixels).digest('hex') };
}

// Each device has a fixed width. Different heights are always a layout change.
// Compare RGBA pixels once per pair, even if several channels changed.
export function changedFraction(before: Buffer, after: Buffer) {
  if (before.length !== after.length) return 'resized' as const;
  let changed = 0;
  for (let offset = 0; offset < after.length; offset += 4)
    if (before.readUInt32LE(offset) !== after.readUInt32LE(offset)) changed++;
  return changed / (after.length / 4);
}

export async function inspectGallery(
  config: Review,
  dir: string,
  fresh: typeof readBlob,
  seen: Map<string, string>,
): Promise<Gallery> {
  const differences: Gallery['differences'] = new Map();
  // Keep a single comparison in memory. An exact match is only valid within its own pair.
  for (const device of devices)
    for (const theme of themes) {
      const inspect = async (state: State, matchingPath?: string) => {
        const name = screenshot(state, device, theme);
        const path = dir + '/' + name;
        const { hash, pixels } = await inspectPng(fresh(path), device).catch((e) => {
          throw new Error(`${path} — ${e.message}`);
        });
        const previous = seen.get(hash);
        if (previous && previous !== matchingPath)
          throw new Error(`${path} duplicates ${previous}`);
        seen.set(hash, path);
        return { name, path, pixels, identical: !!previous };
      };
      for (const [before, after] of pairs) {
        if (!config[after]) continue;
        const base = config[before] ? await inspect(before) : undefined;
        const head = await inspect(after, base?.path);
        if (base)
          differences.set(
            head.name,
            head.identical ? 0 : changedFraction(base.pixels, head.pixels),
          );
      }
    }
  return { dir, config, differences };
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
  const shared: { file: string; routes: string[]; minimum: number }[] = [];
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
    // A runtime import is evidence of reach, not proof that every consumer changed.
    // Keep directly owned routes and page lifecycle changes mandatory.
    const direct = new Set([
      ...before.direct(file, after.slots),
      ...after.direct(file, before.slots),
    ]);
    const global = file === 'apps/web/app/globals.css' || file === 'apps/web/app/layout.tsx';
    const broad = screens.size > 2 && !manifestPath.test(file);
    screens.forEach((path) => {
      if (!broad || direct.has(path) || before.pages.has(path) !== after.pages.has(path))
        required.add(path);
    });
    if (broad) shared.push({ file, routes: [...screens].sort(), minimum: global ? 2 : 1 });
    if (!screens.size && change.status !== 'A') baseline = true;
  }
  return { required, shared, baseline };
}

function missingScreens(ui: Change[], reviews: Review[], impact: Impact, read: typeof readBlob) {
  const { before, after } = impact;
  const { required, shared, baseline } = affectedScreens(ui, impact, read);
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
  const covered = new Set(
    reviews
      .filter((r) => r.before && route(r.before.path) === route(r.after.path))
      .map((r) => route(r.after.path)),
  );
  for (const { file, routes, minimum } of shared) {
    const existing = routes.filter((path) => before.pages.has(path) && after.pages.has(path));
    const needed = Math.min(minimum, existing.length);
    if (existing.filter((path) => covered.has(path)).length < needed)
      missing.push(
        `${file} needs ${needed} representative before/after review(s) from ${existing.join(', ')}.`,
      );
  }
  if (baseline && !reviews.some((r) => r.before))
    missing.push('An existing UI file changed. Include a before scene captured on the base build.');
  return missing;
}

export type Plan = Pick<Gallery, 'dir' | 'config'>;
export function reviewPlans(
  changes: Change[],
  impact: Impact | undefined,
  read = readBlob,
): Plan[] {
  const reviews = changes.filter((c) => reviewPath.test(c.path) && c.status !== 'D');
  const recipeDirs = new Set(reviews.map((c) => dirname(c.path)));
  const committedCapture = changes.find(
    (c) =>
      c.status !== 'D' &&
      ((recipeDirs.has(dirname(c.path)) && /\.png$/i.test(c.path)) ||
        /^docs\/images\/[^/]+\/(?:before(?:-interaction|-empty)?|after|interaction|empty)-(?:desktop|mobile)-(?:light|dark)\.png$/i.test(
          c.path,
        ) ||
        /^\.runtime\/ui-review\//.test(c.path)),
  );
  if (committedCapture)
    throw new Error(
      'Remove generated capture from Git: ' + committedCapture.path + '. Use pnpm ui:publish.',
    );
  const browser = new Set([
    ...(impact?.before.browser.keys() ?? []),
    ...(impact?.after.browser.keys() ?? []),
  ]);
  const files = new Map(changes.map((c) => [c.path, c]));
  const ui = changes.filter((c) => affectsUI(c, browser, read));
  if (!reviews.length && !ui.length) return [];
  const fresh = (path: string) => {
    const change = files.get(path);
    if (!change || change.mode !== '100644' || change.oldId === change.id)
      throw new Error(`Missing or unchanged PR file ${path}`);
    return read(change.id);
  };
  const plans = reviews.map((entry) => {
    const dir = dirname(entry.path);
    const scenes = reviewSchema.parse(JSON.parse(fresh(entry.path).toString()));
    const config = reviewPlan(
      scenes,
      scenes.interaction || scenes.empty
        ? JSON.parse(fresh(dir + '/' + comparisonsFile).toString())
        : undefined,
    );
    return { dir, config };
  });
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
  return plans;
}
