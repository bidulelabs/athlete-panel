import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { blockRange, renderedImages, verifyAttachments, type Revisions } from './ui-attachments';
import type { Plan } from './ui-evidence';

const prSchema = z.object({
  state: z.literal('open'),
  head: z.object({ sha: z.string() }),
  base: z.object({ sha: z.string() }),
  body: z.string().nullable(),
  body_html: z.string().nullable(),
});
export function parsePull(json: string) {
  const pr = prSchema.parse(JSON.parse(json));
  return {
    headRefOid: pr.head.sha,
    baseRefOid: pr.base.sha,
    body: pr.body ?? '',
    rendered: pr.body_html ?? '',
  };
}
type Pull = ReturnType<typeof parsePull>;
export const github = (args: string[], input?: string) =>
  execFileSync('gh', args, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
export function readPull(number: string, run = github) {
  if (!/^[1-9]\d*$/.test(number)) throw new Error('Provide a pull request number.');
  return parsePull(
    run([
      'api',
      'repos/{owner}/{repo}/pulls/' + number,
      '-H',
      'Accept: application/vnd.github.full+json',
    ]),
  );
}

export function replaceReview(body: string, block: string) {
  const range = blockRange(body);
  if (range) return body.slice(0, range[0]) + block + body.slice(range[1]);
  if (/^## Visual review\s*$/im.test(body))
    throw new Error(
      'Mark the existing Visual review with the start and end comments from the PR template before replacing it.',
    );
  return body.trimEnd() + '\n\n' + block;
}

export async function publishReview(
  number: string,
  original: Pull,
  prepared: { block: string; paths: string[] },
  plans: Plan[],
  revisions: Revisions,
  run = github,
  load?: (url: string) => Promise<Buffer>,
) {
  if (!run(['pr', 'edit', '--help']).includes('--attach'))
    throw new Error('Upgrade GitHub CLI to a version with gh pr edit --attach.');
  const latest = readPull(number, run);
  if (
    original.headRefOid !== revisions.head ||
    latest.headRefOid !== original.headRefOid ||
    latest.baseRefOid !== original.baseRefOid ||
    latest.body !== original.body
  )
    throw new Error(
      'PR changed during capture validation. Review the current commits and description before retrying.',
    );
  const body = replaceReview(latest.body, prepared.block);
  if (body.length + prepared.paths.length * 100 > 65536)
    throw new Error('Shorten the PR description before publishing.');
  try {
    run(
      [
        'pr',
        'edit',
        number,
        '--body-file',
        '-',
        ...prepared.paths.flatMap((path) => ['--attach', path]),
      ],
      body,
    );
  } catch {
    throw new Error('GitHub may have attached only some images. Inspect the PR before retrying.');
  }
  const published = readPull(number, run);
  if (published.headRefOid !== revisions.head || published.baseRefOid !== latest.baseRefOid)
    throw new Error('PR changed during upload. Refresh the review.');
  return verifyAttachments(
    published.body,
    plans,
    revisions,
    load ?? renderedImages(published.rendered),
  );
}
