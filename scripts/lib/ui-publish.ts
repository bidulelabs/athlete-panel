import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { blockRange, renderedImages, verifyAttachments, type Revisions } from './ui-attachments';
import type { Plan } from './ui-evidence';

const commit = z.string().regex(/^[0-9a-f]{40}$/);
const prSchema = z.object({
  number: z.number().int().positive(),
  state: z.literal('open'),
  head: z.object({ sha: commit }),
  base: z.object({ sha: commit, ref: z.string().min(1) }),
  body: z.string().nullable(),
  body_html: z.string().nullable(),
});
export function parsePull(json: string) {
  const pr = prSchema.parse(JSON.parse(json));
  return {
    number: pr.number,
    baseRefName: pr.base.ref,
    headRefOid: pr.head.sha,
    baseRefOid: pr.base.sha,
    body: pr.body ?? '',
    rendered: pr.body_html ?? '',
  };
}
export function currentPull(
  json: string,
  expected: { number: string | undefined; ref: string | undefined; base: string; head: string },
) {
  let current;
  try {
    current = parsePull(json);
  } catch {
    throw new Error('Cannot read the open PR and its rendered description. Retry verification.');
  }
  if (
    String(current.number) !== expected.number ||
    current.baseRefName !== expected.ref ||
    current.baseRefOid !== expected.base ||
    current.headRefOid !== expected.head
  )
    throw new Error('PR head or base changed. Check the latest verification run.');
  return current;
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
    latest.baseRefName !== original.baseRefName ||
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
  if (
    published.headRefOid !== revisions.head ||
    published.baseRefOid !== latest.baseRefOid ||
    published.baseRefName !== latest.baseRefName
  )
    throw new Error('PR changed during upload. Refresh the review.');
  return verifyAttachments(
    published.body,
    plans,
    revisions,
    load ?? renderedImages(published.rendered),
  );
}
