import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { committedScreens, uiSource } from './lib/ui-impact';
import { changesSince, reviewPlans } from './lib/ui-evidence';
import { prepareAttachments, renderedImages, verifyAttachments } from './lib/ui-attachments';
import { currentPull, publishReview, readPull } from './lib/ui-publish';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    focus: { type: 'string' },
    publish: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    ci: { type: 'boolean' },
  },
});
function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function validateOptions() {
  if (
    positionals.length > (values.publish ? 1 : 2) ||
    values.focus === '' ||
    (values.publish && values.ci) ||
    (!values.publish && values['dry-run'])
  )
    throw new Error(
      'Usage: pnpm ui:check [base] [head] or pnpm ui:publish PR [--dry-run] [--focus folder1,folder2]',
    );
  if (values.publish && process.env.GITHUB_ACTIONS)
    throw new Error('Publish reviewed screenshots from a local checkout only.');
}

function reviewContext() {
  const pr = values.publish ? readPull(positionals[0]) : undefined;
  const base = pr?.baseRefOid ?? positionals[0] ?? 'origin/main';
  const head = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    (positionals[1] ?? 'HEAD') + '^{commit}',
  );
  if (pr && head !== pr.headRefOid)
    throw new Error('Check out the current pushed PR commit first.');
  const revisions = { head, base: git('merge-base', '--', base, head) };
  return { pr, base, head, revisions };
}

async function review() {
  validateOptions();
  const { pr, base, head, revisions } = reviewContext();
  const current = values.ci
    ? currentPull(readFileSync(process.env.UI_PULL_PATH!, 'utf8'), {
        number: process.env.UI_PR_NUMBER,
        ref: process.env.GITHUB_BASE_REF,
        base,
        head,
      })
    : undefined;
  const changes = changesSince(base, head);
  const screens = changes.some((change) => uiSource(change.path))
    ? committedScreens(base, head)
    : undefined;
  const plans = reviewPlans(changes, screens);
  if (!plans.length) return 'No UI changes detected.';
  if (current) {
    return verifyAttachments(current.body, plans, revisions, renderedImages(current.rendered));
  }
  const prepared = await prepareAttachments(
    plans,
    revisions,
    values.focus?.split(','),
    undefined,
    console.warn,
  );
  if (pr && !values['dry-run'])
    return publishReview(positionals[0], pr, prepared, plans, revisions);
  return prepared.block;
}

try {
  const result = await review();
  console.log(result);
  if (values.ci && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'UI verification failed.');
  console.error('See docs/development.md#visual-review for the Playwright capture steps.');
  if (process.env.GITHUB_ACTIONS)
    console.error(
      '::error title=Visual review required::Check screenshots and run pnpm ui:publish on the PR head.',
    );
  process.exitCode = 1;
}
