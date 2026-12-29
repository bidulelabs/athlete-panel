import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { assertCoverage, balance, readTimings, type Device } from './lib/browser-shards';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const timings = readTimings('scripts/browser-timings.json');
const omitted = ['printable-week.spec.ts', 'cycling-zwo-export.spec.ts', 'trainer-control.spec.ts'];
const demo = 'create, edit, log completion|public demo';
const selection = {
  default: [],
  'without-printable-week': omitted.map((file) => 'tests/e2e/' + file),
  'public-demo': ['tests/e2e/workspace.spec.ts', '--grep', demo],
};

function collect(
  project: string,
  args: string[] = [],
  env: Record<string, string | undefined> = {},
) {
  const json = execFileSync(
    process.execPath,
    [cli, 'test', '--list', '--reporter=json', '--project=' + project, ...args],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } },
  );
  const report: JSONReport = JSON.parse(json);
  function tests(suite: JSONReportSuite): { file: string; id: string; title: string }[] {
    return [...suite.specs, ...(suite.suites ?? []).flatMap(tests)];
  }
  return report.suites.flatMap(tests);
}

function manifest(project: string, index: number, files: string[]) {
  mkdirSync('.runtime/browser-lists', { recursive: true });
  const path = `.runtime/browser-lists/${project}-${index}.txt`;
  writeFileSync(path, files.join('\n') + '\n');
  return ['--test-list=' + path];
}

function shardArgs(
  project: string,
  composition: keyof typeof selection,
  index: number,
  count: number,
  plan?: ReturnType<typeof balance>,
) {
  return plan
    ? manifest(project, index - 1, plan[index - 1].files)
    : [`--shard=${index}/${count}`, ...selection[composition]];
}

function audit(project: Device) {
  const all = collect(project);
  const files = all.map((test) => test.file);
  const ids = all.map((test) => test.id);
  const selected = (args: string[]) => collect(project, args).map((test) => test.id);
  // Compare the proposed UI scope to full discovery without changing what CI runs.
  const recap = all.filter((test) => test.file === 'year-recap.spec.ts');
  const smoke = all.filter(
    ({ file, title }) =>
      file === 'workspace.spec.ts' &&
      /^create, edit, log completion and reload a manual workout in (dark|light)$/.test(title),
  );
  if (!recap.length || smoke.length !== 2)
    throw new Error('Missing recap or workspace smoke tests.');
  const focused = selected([
    'tests/e2e/year-recap.spec.ts',
    'tests/e2e/workspace.spec.ts',
    '--grep',
    'year-recap\\.spec\\.ts|create, edit, log completion',
  ]);
  assertCoverage(
    [...recap, ...smoke].map((test) => test.id),
    [focused],
  );
  console.log(project, focused.length, 'candidate recap and workspace IDs');
  for (const count of [4, 8]) {
    const current = Array.from({ length: count }, (_, i) =>
      selected(shardArgs(project, 'default', i + 1, count)),
    );
    assertCoverage(ids, current);
    console.log(project, ids.length, 'unique IDs, native', count, 'shards');
    if (count === 4) continue;
    const plan = balance(files, timings?.[project], count);
    if (!plan) {
      console.warn(project, count, 'shards, no valid history. Verified native fallback only.');
      continue;
    }
    const balanced = plan.map((_, i) =>
      selected(shardArgs(project, 'default', i + 1, count, plan)),
    );
    assertCoverage(ids, balanced);
    console.log(project, ids.length, 'unique IDs, balanced', count, 'shards');
  }
  for (const composition of ['public-demo', 'without-printable-week'] as const) {
    // Keep this contract independent of the CLI file and grep arguments.
    const expected =
      composition === 'public-demo'
        ? all.filter(
            ({ file, title }) =>
              file === 'workspace.spec.ts' &&
              (title.includes('public demo') ||
                title.startsWith('create, edit, log completion and reload a manual workout')),
          )
        : ['printable-week', 'cycling-zwo-export', 'trainer-control'].flatMap((plugin) => {
            const suite = all.filter(({ file }) => file === plugin + '.spec.ts');
            if (!suite.length) throw new Error('Missing omitted-plugin suite: ' + plugin);
            return suite;
          });
    const env =
      composition === 'public-demo'
        ? { E2E_PUBLIC_DEMO: 'true' }
        : {
            PRINTABLE_WEEK_OMITTED: 'true',
            ZWO_EXPORT_OMITTED: 'true',
            TRAINER_CONTROL_OMITTED: 'true',
          };
    const actual = collect(project, shardArgs(project, composition, 1, 1), env);
    assertCoverage(
      expected.map((test) => test.id),
      [actual.map((test) => test.id)],
    );
    console.log(project, composition, expected.length, 'unique IDs');
  }
  return all;
}

function check() {
  // Listing never launches browsers or touches storage. Supply inert loopback
  // values even when run from a shell configured for a personal instance.
  process.env.PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:1';
  process.env.E2E_DATABASE_URL = 'postgres://127.0.0.1:1/discovery_test';
  process.env.E2E_PASSWORD = 'synthetic-only';
  const desktop = audit('desktop');
  audit('mobile');
  const iphone = collect('offline-iphone');
  // IDs are project-specific. Compare the WebKit titles to the default file
  // as well as comparing its own sharded and unsharded collections.
  assertCoverage(
    desktop.filter((t) => t.file === 'offline-calendar.spec.ts').map((t) => t.title),
    [iphone.map((t) => t.title)],
  );
  assertCoverage(
    iphone.map((t) => t.id),
    [collect('offline-iphone', shardArgs('offline-iphone', 'default', 1, 1)).map((t) => t.id)],
  );
  console.log('offline-iphone', iphone.length, 'unique IDs');
}

function request() {
  const [project, composition, shard, requested] = z
    .tuple([
      z.enum(['desktop', 'mobile', 'offline-iphone']),
      z.enum(['default', 'without-printable-week', 'public-demo']),
      z.string().regex(/^[1-8]\/[148]$/),
      z.enum(['current', 'balanced']),
    ])
    .parse(process.argv.slice(2));
  const [index, count] = shard.split('/').map(Number);
  const special = project === 'offline-iphone' || composition !== 'default';
  // The offline matrix entry inherits the PR strategy but always runs as 1/1.
  const useTimings = !special && requested === 'balanced';
  if (
    index > count ||
    (useTimings && count !== 8) ||
    (count === 1) !== special ||
    (project === 'offline-iphone' && composition !== 'default')
  ) {
    throw new Error('Invalid project, composition or shard combination.');
  }
  return {
    project,
    composition,
    shard,
    index,
    count,
    useTimings,
  };
}

function run() {
  const { project, composition, shard, index, count, useTimings } = request();
  const plan =
    useTimings && project !== 'offline-iphone'
      ? balance(
          collect(project).map((test) => test.file),
          timings?.[project],
          count,
        )
      : undefined;
  if (useTimings && !plan) {
    console.warn('Missing or invalid timing history. Using native Playwright sharding.');
  }
  const args = shardArgs(project, composition, index, count, plan);
  const child = spawnSync(process.execPath, [cli, 'test', '--project=' + project, ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      BROWSER_PROJECT: project,
      BROWSER_COMPOSITION: composition,
      BROWSER_SHARD: shard,
      BROWSER_STRATEGY: plan ? 'balanced' : 'current',
      BROWSER_START_MS: process.env.BROWSER_START_MS ?? String(Date.now()),
    },
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

if (process.argv[2] === 'check') check();
else run();
