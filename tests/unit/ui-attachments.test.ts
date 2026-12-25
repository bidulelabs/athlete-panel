import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import {
  prepareAttachments,
  renderedImages,
  verifyAttachments,
  start,
  end,
} from '../../scripts/lib/ui-attachments';
import { currentPull, readPull, replaceReview, publishReview } from '../../scripts/lib/ui-publish';
import {
  devices,
  pairs,
  themes,
  viewports,
  screenshot,
  type Review,
} from '../../scripts/lib/ui-review';

const revisions = { base: '1'.repeat(40), head: '2'.repeat(40) };
const scene = { path: '/races', ready: 'h1' };
const config: Review = {
  synthetic: true,
  change: 'existing',
  interactive: true,
  major: false,
  after: scene,
  before: scene,
  interaction: scene,
  'before-interaction': scene,
  empty: scene,
  skipEmpty: true,
};
const plans = [{ dir: 'docs/images/501-races', config }];
const original = {
  number: 42,
  baseRefName: 'main',
  rendered: '',
  headRefOid: revisions.head,
  baseRefOid: revisions.base,
  body:
    'Notes from the owner\n\n' +
    start +
    '\nOld review\n' +
    end +
    '\n\n## Verification\nLocal checks.',
};

function response(pr: typeof original) {
  return JSON.stringify({
    state: 'open',
    number: pr.number,
    head: { sha: pr.headRefOid },
    base: { sha: pr.baseRefOid, ref: pr.baseRefName },
    body: pr.body,
    body_html: pr.rendered,
  });
}

async function fixture() {
  const local = new Map<string, Buffer>();
  for (const state of pairs.flat()) {
    if (!config[state]) continue;
    for (const device of devices)
      for (const theme of themes) {
        const size = viewports[device];
        const pixels = Buffer.alloc(size.width * size.height * 3);
        pixels.fill(15 + local.size, 0, pixels.length / 2);
        local.set(
          './.runtime/ui-review/' +
            revisions.head +
            '/' +
            plans[0].dir +
            '/' +
            screenshot(state, device, theme),
          await sharp(pixels, { raw: { ...size, channels: 3 } })
            .png()
            .toBuffer(),
        );
      }
  }
  const prepared = await prepareAttachments(plans, revisions, [], (file) => local.get(file)!);
  const remote = new Map<string, Buffer>();
  let block = prepared.block;
  for (const [index, path] of prepared.paths.entries()) {
    const url =
      'https://github.com/user-attachments/assets/00000000-ffff-0000-0000-' +
      String(index + 1).padStart(12, '0');
    block = block.replace(path, url);
    remote.set(url, local.get(path)!);
  }
  const body = replaceReview(original.body, block);
  return { prepared, remote, body, load: async (url: string) => remote.get(url)! };
}
afterEach(() => vi.unstubAllGlobals());

it('round trips the generated Markdown through gh attachments and verifies the exact PNGs', async () => {
  const { prepared, remote, body, load } = await fixture();
  expect(prepared.paths).toHaveLength(6);
  expect(prepared.block).toContain('20 screenshots checked locally');
  expect(prepared.block).not.toContain('<img');
  expect(body).not.toContain('.runtime');
  expect(body).not.toContain('Old review');
  expect(body).toMatch(/^Notes from the owner/);
  expect(body).toMatch(/Local checks\.$/);
  const run = vi
    .fn()
    .mockReturnValueOnce('--attach file')
    .mockReturnValueOnce(response(original))
    .mockReturnValueOnce('ok')
    .mockReturnValueOnce(response({ ...original, body }));
  await expect(
    publishReview('42', original, prepared, plans, revisions, run, load),
  ).resolves.toContain('Verified 6');
  expect(run.mock.calls[2]).toEqual([
    [
      'pr',
      'edit',
      '42',
      '--body-file',
      '-',
      ...prepared.paths.flatMap((path) => ['--attach', path]),
    ],
    replaceReview(original.body, prepared.block),
  ]);
  await expect(
    verifyAttachments(body.replaceAll('\n', '\r\n'), plans, revisions, load),
  ).resolves.toContain('Verified 6');
  const [a, b] = [...remote.keys()];
  await expect(verifyAttachments(body.replace(a, b), plans, revisions, load)).rejects.toThrow(
    'Incomplete',
  );
  await expect(
    verifyAttachments(body, plans, revisions, async (url) => load(url === a ? b : url)),
  ).rejects.toThrow('contents differ');
  await expect(
    verifyAttachments(body, plans, revisions, async () => Buffer.from('login')),
  ).rejects.toThrow('expected a PNG');
});
it('rejects wrong revisions, missing, duplicate, remote and edited images before fetching', async () => {
  const { body, prepared } = await fixture();
  const fetch = vi.fn();
  for (const edited of [
    '',
    body + body,
    body.replace('Before', 'Different'),
    body.replace('https://github.com', 'https://other.invalid'),
    body.replace('![', '['),
    prepared.block,
  ])
    await expect(verifyAttachments(edited, plans, revisions, fetch)).rejects.toThrow();
  for (const key of ['head', 'base'])
    await expect(
      verifyAttachments(body, plans, { ...revisions, [key]: '0'.repeat(40) }, fetch),
    ).rejects.toThrow('Stale');
  expect(fetch).not.toHaveBeenCalled();
});
it('does not follow arbitrary redirects or accept an oversized attachment', async () => {
  const { body } = await fixture();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.redirect('https://example.test/invalid'))
    .mockResolvedValueOnce(new Response('x', { headers: { 'content-length': '99999999' } }));
  vi.stubGlobal('fetch', fetch);
  await expect(verifyAttachments(body, plans, revisions)).rejects.toThrow('redirect');
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(verifyAttachments(body, plans, revisions)).rejects.toThrow('oversized');
});
it('stops before writing on stale PR text, a different head or an old CLI', async () => {
  const { prepared } = await fixture();
  for (const update of [
    { body: 'edited' },
    { headRefOid: revisions.base },
    { baseRefOid: revisions.head },
    { baseRefName: 'new-target' },
  ]) {
    const run = vi
      .fn()
      .mockReturnValueOnce('--attach')
      .mockReturnValueOnce(response({ ...original, ...update }));
    await expect(publishReview('42', original, prepared, plans, revisions, run)).rejects.toThrow(
      'changed',
    );
    expect(run).toHaveBeenCalledTimes(2);
  }
  await expect(
    publishReview('42', original, prepared, plans, revisions, () => 'old'),
  ).rejects.toThrow('Upgrade');
  expect(() => readPull('--help')).toThrow('number');
  expect(() => replaceReview('## Visual review\nHandwritten', 'new')).toThrow('Mark');
  expect(() => replaceReview('Notes\n' + start, 'new')).toThrow('complete');
  expect(replaceReview('Notes', 'new')).toBe('Notes\n\nnew');
});

it('verifies GitHub CDN redirects without forwarding credentials', async () => {
  const { body, remote } = await fixture();
  const fetch = vi.fn();
  const cdn = 'https://github-production-user-asset-6210df.s3.amazonaws.com/example';
  for (const bytes of remote.values()) {
    fetch.mockResolvedValueOnce(Response.redirect(cdn));
    fetch.mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
  }
  vi.stubGlobal('fetch', fetch);
  await expect(verifyAttachments(body, plans, revisions)).resolves.toContain('Verified 6');
  expect(fetch).toHaveBeenCalledTimes(12);
  expect(fetch.mock.calls[1]).toEqual([
    new URL(cdn),
    { redirect: 'manual', signal: expect.any(AbortSignal) },
  ]);
});

it('does not retry or report success after a partial upload', async () => {
  const { prepared } = await fixture();
  const run = vi
    .fn()
    .mockReturnValueOnce('--attach')
    .mockReturnValueOnce(response(original))
    .mockImplementationOnce(() => {
      throw new Error('partial upload');
    });
  await expect(publishReview('42', original, prepared, plans, revisions, run)).rejects.toThrow(
    'Inspect the PR',
  );
  expect(run).toHaveBeenCalledTimes(3);
});

it('resolves CLI uploads by asset ID and ignores lookalike or unrelated image sources', async () => {
  const asset = '00000000-ffff-0000-0000-000000000001';
  const canonical = 'https://github.com/user-attachments/assets/' + asset;
  const src =
    'https://private-user-images.githubusercontent.com/100/456-' + asset + '.png?jwt=example.test';
  const fetch = vi.fn().mockImplementation(async () => new Response('png'));
  vi.stubGlobal('fetch', fetch);
  for (const url of [
    canonical,
    src,
    src.replace('.com/', '.com.example/'),
    src.replace(asset, 'abcdef'),
    src.replace('https:', 'http:'),
  ]) {
    const load = renderedImages(
      '<h2>Visual review</h2><table><tr><th>View</th><th>New feature</th></tr>' +
        '<tr><td>Desktop</td><td><img src="' +
        url +
        '" alt="example"></td></tr></table>',
      '| View | New feature |\n| --- | --- |\n| Desktop | ![example](path) |',
    );
    if (url === src || url === canonical) {
      await load(canonical, 0, 'example');
      expect(fetch.mock.lastCall?.[0]).toBe(url);
    } else await expect(load(canonical, 0, 'example')).rejects.toThrow('rendered PR');
  }
});

it('checks the live PR number, base name, base tip and head even before a no-UI result', () => {
  const expected = { number: '42', ref: 'main', ...revisions };
  expect(currentPull(response(original), expected).body).toBe(original.body);
  for (const change of [
    { number: 41 },
    { baseRefName: 'stack-parent' },
    { baseRefOid: '3'.repeat(40) },
    { headRefOid: '4'.repeat(40) },
  ])
    expect(() => currentPull(response({ ...original, ...change }), expected)).toThrow('changed');
  for (const json of [
    '',
    '{}',
    response(original).replace('open', 'closed'),
    response(original).replace('body_html', 'missing'),
  ])
    expect(() => currentPull(json, expected)).toThrow('Cannot read');
});

it('requires the matching ordered gallery in the rendered PR even when its URLs appear elsewhere', async () => {
  const { body, remote } = await fixture();
  const markdown = [...body.matchAll(/!\[([^\]]+)\]\((https:[^)]+)\)/g)];
  const cells = markdown.map(([, alt, url]) => `<td><a><img src="${url}" alt="${alt}"></a></td>`);
  expect(cells).toHaveLength(6);
  const title = '<h2 dir="auto">Visual review</h2>';
  const heading = '<h3>Races · /races</h3>';
  const table = (...rows: string[]) =>
    '<table role="table"><thead><tr><th>View</th><th>Before</th><th>After</th></tr></thead>' +
    '<tbody>' +
    rows.join('') +
    '</tbody></table>';
  const row = (label: string, index: number) =>
    '<tr><td>' + label + '</td>' + cells[index] + cells[index + 1] + '</tr>';
  const desktop = row('Desktop · light', 0);
  const mobile = row('Mobile · light', 2);
  const interaction = row('Desktop · light · Interaction', 4);
  const main = table(desktop, mobile);
  const fold = (content: string) =>
    '<details><summary>More views · Races · /races</summary>' + content + '</details>';
  const more = fold(table(interaction));
  const gallery = title + heading + main + more;
  const elsewhere = '<h2>Other notes</h2>' + main + table(interaction);
  const fetch = vi.fn(async (url: string) => new Response(new Uint8Array(remote.get(url)!)));
  vi.stubGlobal('fetch', fetch);

  const fenced = body.replace(start, '~~~\n' + start).replace(end, end + '\n~~~');
  const hidden = fenced + '\n\n## Other notes\n\n' + markdown.map(([image]) => image).join('\n');
  for (const html of [
    '<pre><code>## Visual review</code></pre>' + elsewhere,
    title + elsewhere,
    title + fold(table(desktop, mobile, interaction)),
    title + heading + fold(main + more),
    title + heading + main + fold(more),
    title + heading + main + more.replace('<details>', '<details open>'),
    title + heading + table(desktop) + fold(table(mobile, interaction)),
    title + heading + main + table(interaction),
    title + heading + main + more.replace('More views', 'Other'),
    title + heading + main + more + more,
    title + heading + main + more + cells[0],
    gallery + gallery,
    fold(gallery) + elsewhere,
    title + cells.join('') + elsewhere,
    gallery.replace(cells[0] + cells[1], cells[1] + cells[0]) + elsewhere,
    gallery.replace('Races · Before', 'Other') + elsewhere,
  ]) {
    await expect(verifyAttachments(body, plans, revisions, html)).rejects.toThrow('rendered PR');
  }
  await expect(
    verifyAttachments(hidden, plans, revisions, title + fold(main + table(interaction))),
  ).rejects.toThrow('rendered PR');
  await expect(verifyAttachments(hidden, plans, revisions, gallery)).rejects.toThrow('rendered PR');
  const shortClose = body.replace(start, '~~~~\n~~~\n' + start);
  await expect(verifyAttachments(shortClose, plans, revisions, gallery)).rejects.toThrow(
    'rendered PR',
  );
  await expect(
    verifyAttachments(body + '\n## Visual review', plans, revisions, gallery),
  ).rejects.toThrow('rendered PR');
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    verifyAttachments(
      '~~~sh\ntrue\n~~~\n' + body,
      plans,
      revisions,
      elsewhere + gallery + elsewhere,
    ),
  ).resolves.toContain('Verified 6');
});
