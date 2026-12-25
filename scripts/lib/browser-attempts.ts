import type { FullResult, TestResult, TestStep } from '@playwright/test/reporter';

type Step = Pick<TestStep, 'category' | 'error'> & { steps: Step[] };
export type AttemptResult = Pick<TestResult, 'retry' | 'status' | 'duration' | 'error'> & {
  steps: Step[];
};

function hasFailedAssertion(steps: Step[], message: string): boolean {
  return steps.some(
    (step) =>
      (step.category === 'expect' && step.error?.message === message) ||
      hasFailedAssertion(step.steps, message),
  );
}

// A failure signature describes observed evidence, not the cause. Never copy a
// locator, exception, response, attachment, or arbitrary test title into summaries.
export function failureCategory(result: AttemptResult) {
  switch (result.status) {
    case 'passed':
    case 'skipped':
      return null;
    case 'interrupted':
      return 'interrupted';
    case 'failed':
      if (result.error?.message && hasFailedAssertion(result.steps, result.error.message))
        return 'assertion';
  }
  return 'unclassified';
}

type Attempt = {
  id: string;
  attempt: number;
  status: TestResult['status'];
  durationMs: number;
  category: ReturnType<typeof failureCategory>;
};

type BrowserReport = {
  project?: string;
  composition: string;
  shard?: string;
  commit: string | null;
  status: FullResult['status'];
  attempts: Attempt[];
};

export function browserSummary(report: BrowserReport) {
  const { attempts, status, project, composition, shard, commit } = report;
  const first = attempts.filter((row) => row.attempt === 1 && row.status !== 'skipped');
  const failed = first.filter((row) => row.category !== null);
  const passedOnRetry = new Set(
    attempts.filter((row) => row.attempt > 1 && row.status === 'passed').map((row) => row.id),
  );
  const recovered = failed.filter((row) => passedOnRetry.has(row.id));
  const issues = attempts.filter((row) => row.category !== null || row.attempt > 1);
  const table = (rows: Attempt[]) => [
    '| Test ID | Attempt | ms | Result | Failure |',
    '| --- | ---: | ---: | --- | --- |',
    ...rows.map((row) => {
      const result = row.attempt > 1 && row.status === 'passed' ? 'passed on retry' : row.status;
      return `| \`${row.id}\` | ${row.attempt} | ${row.durationMs} | ${result} | ${row.category ?? '—'} |`;
    }),
  ];
  return [
    `### ${project} · ${composition} · ${shard} · ${status}`,
    '',
    `Commit \`${commit}\` · ${failed.length}/${first.length} failed first attempts · ${recovered.length} recovered · ${attempts.filter((row) => row.status === 'skipped').length} skipped`,
    '',
    ...(issues.length ? table(issues) : []),
    '',
    '<details><summary>All attempts</summary>',
    '',
    ...table(attempts),
    '',
    '</details>',
    '',
  ].join('\n');
}
