import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { inspectGallery, inspectPng, maxBytes, type Plan } from './ui-evidence';
import { compactGallery, type Gallery } from './ui-gallery';
import { captureRoot, devices, pairs, screenshot, themes } from './ui-review';

export type Revisions = { base: string; head: string };
export const start = '<!-- athlete-panel-ui -->';
export const end = '<!-- /athlete-panel-ui -->';
const attachment =
  /!\[([^\]\n]+)\]\((https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\)/g;
const localImage =
  /!\[[^\]\n]+\]\((\.\/\.runtime\/ui-review\/[a-f0-9]+\/docs\/images\/[a-z0-9-]+\/[a-z-]+\.png)\)/g;
const proof = z
  .object({
    base: z.string().regex(/^[a-f0-9]{40}$/),
    head: z.string().regex(/^[a-f0-9]{40}$/),
    focus: z.array(z.string().regex(/^[a-z0-9-]+$/)).max(2),
    deltas: z.array(z.array(z.union([z.literal('resized'), z.number().min(0).max(1)])).max(12)),
  })
  .strict();

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fingerprint = (metadata: string, hashes: string[]) =>
  digest([metadata, ...hashes].join('\n'));

function changedFiles({ config }: Plan) {
  return pairs.flatMap(([before, after]) =>
    config[before]
      ? devices.flatMap((device) => themes.map((theme) => screenshot(after, device, theme)))
      : [],
  );
}

// The small receipt records selection inputs so CI can render the same table without
// uploading every theme and viewport. Only the displayed PNGs leave the workstation.
function render(data: z.infer<typeof proof>, plans: Plan[], warn?: (message: string) => void) {
  if (data.deltas.length !== plans.length) throw new Error('Review folders changed.');
  const galleries: Gallery[] = plans.map((plan, i) => {
    const files = changedFiles(plan);
    if (files.length !== data.deltas[i].length) throw new Error('Comparison states changed.');
    return { ...plan, differences: new Map(files.map((file, j) => [file, data.deltas[i][j]])) };
  });
  const markdown = compactGallery(galleries, './' + captureRoot(data.head), data.focus, warn);
  const paths = Array.from(markdown.matchAll(localImage), (match) => match[1]);
  if (!paths.length || paths.length > 50 || new Set(paths).size !== paths.length)
    throw new Error('Choose a representative set of 1–50 distinct attachments for GitHub CLI.');
  return { markdown, paths };
}

export function readCapture(path: string) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size > maxBytes ||
    realpathSync(path) !== resolve(realpathSync('.'), path)
  )
    throw new Error('Use regular screenshots under .runtime/ui-review.');
  return readFileSync(path);
}

export async function prepareAttachments(
  plans: Plan[],
  revisions: Revisions,
  focus: string[] = [],
  read: (path: string) => Buffer = readCapture,
  warn?: (message: string) => void,
) {
  const seen = new Map<string, string>();
  const hashes = new Map<string, string>();
  const deltas = [];
  for (const plan of plans) {
    const gallery = await inspectGallery(
      plan.config,
      plan.dir,
      (file) => {
        const path = './' + captureRoot(revisions.head) + '/' + file;
        try {
          const image = read(path);
          hashes.set(path, digest(image));
          return image;
        } catch {
          throw new Error(
            'Missing or unsafe capture ' + path + '. Run pnpm ui:capture for this commit.',
          );
        }
      },
      seen,
    );
    deltas.push(changedFiles(plan).map((file) => gallery.differences.get(file)!));
  }
  const data = proof.parse({ ...revisions, focus, deltas });
  const metadata = Buffer.from(JSON.stringify(data)).toString('base64');
  const { markdown, paths } = render(data, plans, warn);
  const hash = fingerprint(
    metadata,
    paths.map((path) => hashes.get(path)!),
  );
  const block = [start, `<!-- screenshots-v1 ${metadata} ${hash} -->`, '', markdown, '', end].join(
    '\n',
  );
  return { block, paths };
}

const hosts = new Set([
  'github-production-user-asset-6210df.s3.amazonaws.com',
  'user-images.githubusercontent.com',
  'private-user-images.githubusercontent.com',
]);
async function download(url: string): Promise<Buffer> {
  const options = { redirect: 'manual', signal: AbortSignal.timeout(15000) } as const;
  let response = await fetch(url, options);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const target = new URL(response.headers.get('location') ?? '');
    if (
      target.protocol !== 'https:' ||
      target.port ||
      target.username ||
      target.password ||
      !hosts.has(target.hostname)
    )
      throw new Error('Unexpected GitHub attachment redirect.');
    response = await fetch(target, options);
  }
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get('content-length')) > maxBytes
  )
    throw new Error('Unavailable or oversized GitHub attachment.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('PNG exceeds 8 MiB');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// GitHub strips the managed Markdown comments. Only consider the tables
// under the rendered heading, including the gallery's own folded views.
function galleryImages(html: string) {
  const title = /<h2\b[^>]*>\s*Visual review\s*<\/h2>/i.exec(html);
  if (!title) return [];
  const before = html.slice(0, title.index);
  if ((before.match(/<details\b/gi)?.length ?? 0) > (before.match(/<\/details>/gi)?.length ?? 0))
    return [];
  const section = html.slice(title.index + title[0].length).split(/<h[12]\b/i, 1)[0];
  return Array.from(section.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)).flatMap(
    ([, table]) => table.match(/<img\b[^>]*>/gi) ?? [],
  );
}

// GitHub can use temporary signed sources even for public CLI uploads.
// Match their stable asset IDs and never log the signed URLs.
export function renderedImages(html: string) {
  const images = galleryImages(html);
  return async (url: string, index: number, alt: string) => {
    const tag = images[index] ?? '';
    const src = tag.match(/\ssrc="(https:\/\/[^"]+)"/i)?.[1];
    const label = tag.match(/\salt="([^"]*)"/i)?.[1];
    const signed = src?.match(
      /^https:\/\/private-user-images\.githubusercontent\.com\/\d+\/\d+-([a-f0-9-]+)\.png\?jwt=[A-Za-z0-9._-]+$/,
    );
    const asset = url.match(/^https:\/\/github\.com\/user-attachments\/assets\/([a-f0-9-]+)$/)?.[1];
    if (!src || !asset || (src !== url && signed?.[1] !== asset) || label !== alt)
      throw new Error(
        'Screenshot missing or misplaced in the rendered PR. Check the published gallery.',
      );
    return download(src);
  };
}

export function blockRange(body: string) {
  const first = body.indexOf(start),
    last = body.indexOf(end);
  if (first < 0 && last < 0) return;
  if (
    first < 0 ||
    last < first ||
    first !== body.lastIndexOf(start) ||
    last !== body.lastIndexOf(end)
  )
    throw new Error('Expected exactly one complete managed visual review section.');
  return [first, last + end.length] as const;
}

export async function verifyAttachments(
  body: string,
  plans: Plan[],
  revisions: Revisions,
  load: (url: string, index: number, alt: string) => Promise<Buffer> = download,
) {
  const normalized = body.replaceAll('\r\n', '\n');
  const range = blockRange(normalized);
  if (!range)
    throw new Error('Missing GitHub screenshot attachments. Run pnpm ui:publish for this PR.');
  const section = normalized.slice(...range);
  const receipt = section
    .split('\n')[1]
    ?.match(/^<!-- screenshots-v1 ([A-Za-z0-9+/=]+) ([0-9a-f]{64}) -->$/);
  if (!receipt) throw new Error('Missing screenshot receipt.');
  const [, metadata, expected] = receipt;
  const data = proof.parse(JSON.parse(Buffer.from(metadata, 'base64').toString()));
  if (data.head !== revisions.head || data.base !== revisions.base)
    throw new Error('Stale visual review. Recapture and publish for the latest commits.');
  const { markdown, paths } = render(data, plans);
  const images: { url: string; alt: string }[] = [];
  const restored = section.replace(attachment, (_, alt: string, url: string) => {
    const path = paths[images.length];
    images.push({ url, alt });
    return `![${alt}](${path})`;
  });
  if (
    images.length !== paths.length ||
    new Set(images.map(({ url }) => url)).size !== paths.length ||
    restored !== [start, receipt[0], '', markdown, '', end].join('\n')
  )
    throw new Error(
      'Incomplete or edited screenshot gallery. Republish the required GitHub attachments.',
    );
  const hashes: string[] = [];
  for (const [i, { url, alt }] of images.entries()) {
    const image = await load(url, i, alt);
    await inspectPng(image, /-mobile-(light|dark)\.png$/.test(paths[i]) ? 'mobile' : 'desktop');
    hashes.push(digest(image));
  }
  if (fingerprint(metadata, hashes) !== expected)
    throw new Error('Screenshot contents differ from the checked gallery.');
  return `Verified ${images.length} GitHub attachments from ${plans.length} review folders at ${data.head}.`;
}
