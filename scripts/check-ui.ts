import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { checkBoundaries } from './lib/import-boundaries';
import { changesSince, checkEvidence } from './lib/ui-evidence';

const [base = 'origin/main', head = 'HEAD'] = process.argv.slice(2);
const commit = execFileSync(
  'git',
  ['rev-parse', '--verify', '--end-of-options', head + '^{commit}'],
  { encoding: 'utf8' },
).trim();
const repo = process.env.UI_HEAD_REPOSITORY ?? 'bidulelabs/athlete-panel';
if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo))
  throw new Error('Invalid UI_HEAD_REPOSITORY.');
const help = 'See docs/development.md#visual-review for the Playwright capture steps.';
try {
  const changes = changesSince(base, commit);
  const browser = new Set<string>();
  if (
    changes.some((c) =>
      /^(?:(?:personal-)?plugins|apps\/web|instance)\/.*\.[cm]?[jt]s$/.test(c.path),
    )
  )
    checkBoundaries(process.cwd(), (path) => browser.add(path));
  const result = await checkEvidence(
    changes,
    browser,
    `https://raw.githubusercontent.com/${repo}/${commit}`,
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
