import type { TestCase } from '@playwright/test/reporter';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertCoverage, balance, readTimings } from '../../scripts/lib/browser-shards';
import { attempt } from '../../scripts/playwright-timings';

const history = { demoMs: 40, files: { a: 50, b: 40, c: 20, d: 10, e: 10 } };

describe('browser scheduling', () => {
  it('reserves shard one for demo work, orders ties and keeps files together', () => {
    const files = ['e', 'b', 'd', 'a', 'b', 'c', 'd'];
    const plan = balance(files, history, 3);
    expect(plan).toEqual([
      { files: ['c'], durationMs: 60 },
      { files: ['a', 'e'], durationMs: 60 },
      { files: ['b', 'd'], durationMs: 50 },
    ]);
    expect(balance(files.reverse(), history, 3)).toEqual(plan);
  });

  it('weights new and renamed files from live history, omitting deleted files', () => {
    const files = ['a', 'c', 'd', 'new', 'renamed'];
    const plan = balance(files, history, 2)!;
    expect(plan.flatMap((job) => job.files).sort()).toEqual(files);
    expect(plan.reduce((sum, job) => sum + job.durationMs, 0)).toBe(160);
    expect(balance(files.reverse(), history, 2)).toEqual(plan);
  });

  it('uses the native split for a missing, corrupt or irrelevant timing file', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'shards-'));
    const path = resolve(dir, 'history.json');
    try {
      expect(readTimings(path)).toBeUndefined();
      for (const bad of ['{', '{}', 'null', '[]']) {
        writeFileSync(path, bad);
        expect(readTimings(path)).toBeUndefined();
      }
      for (const mobile of [undefined, { demoMs: 42, files: {} }]) {
        writeFileSync(path, JSON.stringify({ version: 1, projects: { desktop: history, mobile } }));
        expect(readTimings(path)).toBeUndefined();
      }
      for (const value of [-1, 0, '10', null, 2_000_000]) {
        const mobile = { ...history, files: { a: value, b: 5 } };
        writeFileSync(path, JSON.stringify({ version: 1, projects: { desktop: history, mobile } }));
        expect(readTimings(path)).toBeUndefined();
      }
      expect(balance(['a', 'b'], undefined, 2)).toBeUndefined();
      expect(balance(['x', 'y'], history, 2)).toBeUndefined();
      expect(balance(['a', 'b'], history, 5)).toBeUndefined();
      expect(balance(['a', 'b'], { ...history, demoMs: 100 }, 2)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects duplicate, missing, unexpected and empty selections', () => {
    const ids = ['a', 'b'];
    assertCoverage(ids, [['b'], ['a']]);
    for (const groups of [[['a'], ['a']], [['a']], [['a'], ['c']], [['a', 'b'], []]]) {
      expect(() => assertCoverage(ids, groups)).toThrow('test IDs');
    }
    expect(() => assertCoverage(['a', 'a'], [['a'], ['b']])).toThrow('test IDs');
  });

  it('records each attempt under a stable ID without attaching titles, errors or output', () => {
    const test = {
      id: 'opaque',
      title: 'private',
      location: { file: resolve('tests/e2e/path.spec.ts') },
    } as TestCase;
    const failure = {
      retry: 0,
      status: 'failed' as const,
      duration: 42,
      error: { message: 'private' },
      steps: [],
    };
    const first = attempt(test, failure);
    expect(first).toEqual({
      id: 'opaque',
      file: 'path.spec.ts',
      attempt: 1,
      status: 'failed',
      category: 'unclassified',
      durationMs: 42,
    });
    expect(attempt(test, { ...failure, retry: 1, status: 'passed' })).toEqual({
      ...first,
      attempt: 2,
      status: 'passed',
      category: null,
    });
  });
});

it('keeps shard eight and propagates a Playwright failure when timings are absent', () => {
  // A real Playwright assertion and retry, without a browser, server or database.
  mkdirSync('.runtime', { recursive: true });
  const cwd = mkdtempSync(resolve('.runtime/shards-'));
  try {
    const suite = resolve(cwd, 'tests/e2e');
    mkdirSync(suite, { recursive: true });
    const config = {
      projects: [{ name: 'desktop' }],
      testDir: suite,
      retries: 1,
      reporter: [[resolve('scripts/playwright-timings.ts')]],
    };
    writeFileSync(
      resolve(cwd, 'playwright.config.cjs'),
      'module.exports = ' + JSON.stringify(config),
    );
    for (let i = 1; i <= 8; i++) {
      writeFileSync(
        resolve(suite, i + '.spec.cjs'),
        "const { test, expect } = require('@playwright/test'); test('control', () => expect(1).toBe(2));",
      );
    }
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        resolve('scripts/browser-shards.ts'),
        'desktop',
        'default',
        '8/8',
        'balanced',
      ],
      { cwd, env: { NODE_ENV: 'test', PATH: process.env.PATH }, encoding: 'utf8' },
    );
    expect(child.status, child.stderr).toBe(1);
    expect(child.stderr).toContain('Using native Playwright sharding');
    const report = readFileSync(resolve(cwd, '.runtime/browser-timings/default.json'), 'utf8');
    expect(JSON.parse(report)).toMatchObject({
      strategy: 'current',
      shard: '8/8',
      status: 'failed',
      retries: 1,
      attempts: [
        { file: '8.spec.cjs', attempt: 1, status: 'failed' },
        { file: '8.spec.cjs', attempt: 2, status: 'failed' },
      ],
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
