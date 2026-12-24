import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { committedScreens, uiSource } from './lib/ui-impact';
import { changesSince, checkEvidence } from './lib/ui-evidence';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { focus: { type: 'string', multiple: true } },
});
const [base = 'origin/main', head = 'HEAD'] = positionals;
const [selection, ...extra] = values.focus ?? [];
if (positionals.length > 2 || extra.length || selection === '')
  throw new Error('Usage: pnpm ui:check [base] [head] [--focus folder1,folder2]');
const commit = execFileSync(
  'git',
  ['rev-parse', '--verify', '--end-of-options', head + '^{commit}'],
  { encoding: 'utf8' },
).trim();
const repo = process.env.UI_HEAD_REPOSITORY || 'bidulelabs/athlete-panel';
if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo))
  throw new Error('Invalid UI_HEAD_REPOSITORY.');
const help = 'See docs/development.md#visual-review for the Playwright capture steps.';
try {
  const changes = changesSince(base, commit);
  const screens = changes.some((change) => uiSource(change.path))
    ? committedScreens(base, commit)
    : undefined;
  const result = await checkEvidence(
    changes,
    screens,
    `https://raw.githubusercontent.com/${repo}/${commit}`,
    { focus: selection?.split(','), warn: (message) => console.warn(message) },
  );
  console.log(result);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'UI verification failed.');
  console.error(help);
  if (process.env.GITHUB_ACTIONS)
    console.error(
      '::error title=Visual review required::Check the screenshots in this PR. ' + help,
    );
  process.exitCode = 1;
}
