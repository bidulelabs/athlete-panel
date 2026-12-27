import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { z } from 'zod';
import { browserSummary, failureCategory, type AttemptResult } from './lib/browser-attempts';

export function attempt(test: TestCase, result: AttemptResult) {
  return {
    id: test.id,
    file: relative('tests/e2e', test.location.file).split(sep).join('/'),
    attempt: result.retry + 1,
    status: result.status,
    category: failureCategory(result),
    durationMs: result.duration,
  } as const;
}

// Allowlist only scheduling data. Errors, attachments, titles, environment
// values and browser output stay out of the timing artifact.
export default class Timings implements Reporter {
  private attempts: ReturnType<typeof attempt>[] = [];
  private firstTest?: number;

  onTestBegin(_test: TestCase, result: TestResult) {
    this.firstTest ??= result.startTime.getTime();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    this.attempts.push(attempt(test, result));
  }

  onEnd(result: FullResult) {
    const composition = z
      .enum(['default', 'public-demo', 'without-printable-week'])
      .parse(process.env.BROWSER_COMPOSITION);
    const queue = Number(process.env.BROWSER_QUEUE_MS);
    const start = Number(process.env.BROWSER_START_MS);
    const files: Record<string, number> = {};
    for (const row of this.attempts) {
      files[row.file] = (files[row.file] ?? 0) + row.durationMs;
    }
    const report = {
      version: 1,
      project: process.env.BROWSER_PROJECT,
      composition,
      commit: process.env.GITHUB_SHA ?? null,
      shard: process.env.BROWSER_SHARD,
      strategy: process.env.BROWSER_STRATEGY,
      queueMs: Number.isFinite(queue) && queue >= 0 ? queue : null,
      startupMs:
        this.firstTest && start > 0 && start <= this.firstTest ? this.firstTest - start : null,
      durationMs: result.duration,
      status: result.status,
      retries: this.attempts.filter((row) => row.attempt > 1).length,
      files,
      attempts: this.attempts,
    };
    mkdirSync('.runtime/browser-timings', { recursive: true });
    writeFileSync(`.runtime/browser-timings/${composition}.json`, JSON.stringify(report));
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, browserSummary(report));
    if (process.env.GITHUB_OUTPUT && report.retries > 0)
      appendFileSync(process.env.GITHUB_OUTPUT, 'retried=true\n');
    console.log(
      `Browser ${report.project} ${composition} ${report.shard} ${report.strategy}: ${report.durationMs}ms, ${report.retries} retries`,
    );
  }
}
