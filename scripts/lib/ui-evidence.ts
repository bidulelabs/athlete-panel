import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import sharp from 'sharp';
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

const manifestPath = /^(?:personal-)?plugins\/[^/]+\/manifest\.json$/;

function manifestUI(id: string, read: typeof readBlob) {
  if (/^0+$/.test(id)) return null;
  const { name, description, routes, slots, client } = JSON.parse(read(id).toString());
  return { name, description, routes: (routes ?? []) as { path: string }[], slots, client };
}
export function affectsUI(change: Change, browser: Set<string>, read = readBlob) {
  const file = change.path;
  if (
    !/^(?:apps\/web|packages|plugins|personal-plugins|instance)\//.test(file) ||
    /(?:^|\/)(?:__tests__|tests|fixtures|docs)\/|\.(?:test|spec|stories)\.[jt]sx?$/.test(file)
  )
    return false;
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
  return (
    /^(?:(?:personal-)?plugins|apps\/web|instance)\//.test(file) &&
    (browser.has(file) || /(?:^|\/)(?:client|use-[^/]+|.*[.-]client)\.[cm]?[tj]s$/.test(file))
  );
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

async function screenshotRows(config: Review, dir: string, source: string, fresh: typeof readBlob) {
  const lines: string[] = [];
  const seen = new Map<string, string>();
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
        if (previous && !(state === 'after' && previous === screenshot('before', device, theme)))
          throw new Error(`${path} duplicates ${previous}`);
        seen.set(hash, screenshot(state, device, theme));
        cells.push(`![${state} ${device} ${theme}](${source}/${path})`);
      }
    lines.push(`| ${state} | ${cells.join(' | ')} |`);
  }

  return lines;
}

function checkNewPages(ui: Change[], reviews: Review[], read: typeof readBlob) {
  for (const entry of ui.filter((file) => manifestPath.test(file.path))) {
    const prior = new Set(manifestUI(entry.oldId, read)?.routes.map((route) => route.path));
    for (const { path } of manifestUI(entry.id, read)?.routes ?? []) {
      if (prior.has(path)) continue;
      if (
        !reviews.some(
          (review) =>
            review.major && new URL(review.after.path, 'http://localhost').pathname === path,
        )
      )
        throw new Error(
          `New page ${path} requires its own major review with a mockup link and an after scene for that route.`,
        );
    }
  }
}

export async function checkEvidence(
  changes: Change[],
  browser: Set<string>,
  source: string,
  read = readBlob,
) {
  const files = new Map(changes.map((c) => [c.path, c]));
  const ui = changes.filter((c) => affectsUI(c, browser, read));
  const reviews = changes.filter((c) => reviewPath.test(c.path) && c.status !== 'D');
  if (!reviews.length && !ui.length) return 'No UI changes detected.';
  if (!reviews.length)
    throw new Error(
      `Screenshots missing for ${ui.length} UI file(s) including ${JSON.stringify(ui[0].path)}. Add docs/images/<slug>/ui-review.json and capture the screenshots.`,
    );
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
  checkNewPages(
    ui,
    plans.map((p) => p.config),
    read,
  );
  if (!plans.some((p) => p.config.before) && ui.some((c) => c.status !== 'A'))
    throw new Error(
      'An existing UI file changed. Include a before scene captured on the base build.',
    );
  const lines = ['## Visual review', ''];
  for (const { dir, config } of plans) {
    lines.push('### ' + dir.split('/').pop(), '');
    if (config.mockup) lines.push(`[Mockup review](${config.mockup})`, '');
    lines.push(
      '| State | Desktop light | Desktop dark | Mobile light | Mobile dark |',
      '| --- | --- | --- | --- | --- |',
    );
    lines.push(...(await screenshotRows(config, dir, source, fresh)));
    lines.push('');
  }
  return lines.join('\n');
}
