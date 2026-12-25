import type { TestCase, TestResult } from '@playwright/test/reporter';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { browserSummary, failureCategory } from '../../scripts/lib/browser-attempts';
import { attempt } from '../../scripts/playwright-timings';

const fixture = {
  project: 'desktop',
  composition: 'default',
  shard: '2/4',
  commit: 'a'.repeat(40),
};

function row(id: string, retry: number, status: TestResult['status'], assertion = false) {
  const test = { id, title: 'private', location: { file: resolve('tests/e2e/example.spec.ts') } };
  const error = { message: 'private locator' };
  const result = {
    retry,
    status,
    duration: 52,
    error,
    steps: assertion
      ? [{ category: 'test.step', steps: [{ category: 'expect', error, steps: [] }] }]
      : [],
  };
  return attempt(test as TestCase, result);
}

describe('browser attempt evidence', () => {
  it('keeps repeated assertions and first-attempt failures that recovered, without private text', () => {
    const attempts = [
      row('persistent', 0, 'failed', true),
      row('persistent', 1, 'failed', true),
      row('flaky', 0, 'failed', true),
      row('flaky', 1, 'passed'),
      row('skipped', 0, 'skipped'),
      row('clean', 0, 'passed'),
    ];
    const summary = browserSummary({ ...fixture, status: 'failed', attempts });
    expect(summary).toContain('desktop · default · 2/4 · failed');
    expect(summary).toContain(fixture.commit);
    expect(summary).toContain('2/3 failed first attempts · 1 recovered · 1 skipped');
    expect(summary).toContain('`persistent` | 2 | 52 | failed | assertion');
    expect(summary).toContain('`flaky` | 1 | 52 | failed | assertion');
    expect(summary).toContain('`flaky` | 2 | 52 | passed on retry');
    expect(summary).toContain('`clean` | 1 | 52 | passed');
    expect(summary).not.toContain('private');
  });

  it('distinguishes runner interruption and leaves unknown failures and timeouts unclassified', () => {
    expect(row('timeout', 0, 'timedOut').category).toBe('unclassified');
    expect(row('unknown', 0, 'failed').category).toBe('unclassified');
    expect(row('cancelled', 0, 'interrupted').category).toBe('interrupted');
    expect(row('passed', 0, 'passed', true).category).toBeNull();
    expect(
      failureCategory({
        status: 'failed',
        retry: 0,
        duration: 1,
        error: { message: 'unknown failure after a caught assertion' },
        steps: [{ category: 'expect', error: { message: 'caught' }, steps: [] }],
      }),
    ).toBe('unclassified');
  });

  it('links actual artifacts, labels provider setup separately and makes missing evidence explicit', () => {
    const workflow = readFileSync('.github/workflows/verify.yml', 'utf8');
    const script = workflow
      .split('name: Link browser diagnostics')[1]
      .split('run: |\n')[1]
      .split('\n\n')[0];
    const dir = mkdtempSync(resolve(tmpdir(), 'attempts-'));
    const summary = (extra: Record<string, string>) => {
      const file = resolve(dir, 'summary-' + Object.keys(extra).join('-'));
      execFileSync('bash', ['-e', '-c', script], {
        env: {
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          GITHUB_STEP_SUMMARY: file,
          GITHUB_SHA: fixture.commit,
          PROJECT: fixture.project,
          COMPOSITION: fixture.composition,
          SHARD: fixture.shard,
          ...extra,
        },
      });
      return readFileSync(file, 'utf8');
    };
    try {
      expect(summary({ PROVIDER_FAILURE: 'true' })).toContain(
        'Provider setup failed before testing desktop',
      );
      expect(summary({ INTERRUPTED: 'true' })).toContain('Runner interrupted');
      expect(summary({})).toContain('Cause unclassified');
      const linked = summary({
        TIMINGS: 'https://example.test/timings',
        DIAGNOSTICS: 'https://example.test/traces',
      });
      expect(linked).toContain('[Attempt data](https://example.test/timings)');
      expect(linked).toContain('[Playwright report and traces](https://example.test/traces)');
      expect(linked).not.toContain('unclassified');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
