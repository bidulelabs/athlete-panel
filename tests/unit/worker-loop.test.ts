import { expect, it, vi } from 'vitest';
import { AppError, errorDiagnostics } from '../../packages/host/src/errors';
import {
  dispatchJob,
  leaseRenewal,
  schedulerRunner,
  workerHeartbeatDue,
  workerHeartbeatIntervalMs,
} from '../../packages/host/src/worker-loop';
import { operationalHealth } from '../../packages/ui/src/operational-status';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { leaseRenewalIntervalMs, type Job } from '../../packages/host/src/jobs';

it('keeps bounded error identifiers without logging messages or arbitrary thrown data', () => {
  const dbError = Object.assign(new Error('private query'), { code: '23505' });
  expect(errorDiagnostics(dbError)).toEqual({ type: 'Error', code: '23505' });
  expect(errorDiagnostics(new AppError('rate_limited', 'private message'))).toEqual({
    type: 'Error',
    code: 'rate_limited',
  });
  for (const code of ['', 'private@example.test', 'x'.repeat(65), 23505]) {
    expect(errorDiagnostics(Object.assign(new TypeError(), { code }))).toEqual({
      type: 'TypeError',
    });
  }
  expect(errorDiagnostics(Object.assign(new Error(), { name: 'private value' }))).toEqual({
    type: 'Error',
  });
  expect(errorDiagnostics({ name: 'Private', code: 'secret' })).toEqual({ type: 'Unknown' });
});

it('isolates schedulers, limits failed attempts and recovers degraded state', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const broken = vi
      .fn()
      .mockRejectedValueOnce(new Error('private upstream value'))
      .mockResolvedValue(undefined);
    const other = vi.fn().mockResolvedValue(undefined);
    const run = schedulerRunner();
    const plugins: Record<string, ServerPlugin> = {
      broken: { operations: {}, schedule: broken },
      other: { operations: {}, schedule: other },
    };
    expect(await run(plugins, 0)).toEqual(['broken']);
    const handler = vi.fn();
    await dispatchJob(
      { plugin_id: 'other', kind: 'work' } as Job,
      { other: { ...plugins.other!, jobs: { work: handler } } },
      vi.fn(),
    );
    expect(handler).toHaveBeenCalledOnce();
    expect(other).toHaveBeenCalledOnce();
    expect(await run(plugins, 29999)).toEqual(['broken']);
    expect(broken).toHaveBeenCalledOnce();
    expect(await run(plugins, 30000)).toEqual([]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private upstream');
  } finally {
    log.mockRestore();
  }
});

it('settles absent handlers and unexpected failures through the fenced fallback', async () => {
  const fail = vi.fn();
  const job = { plugin_id: 'plugin', kind: 'constructor' } as Job;
  await dispatchJob(job, { plugin: { operations: {}, jobs: {} } }, fail);
  expect(fail).toHaveBeenLastCalledWith(job, 'missing_handler', true);
  const throwing = {
    operations: {},
    jobs: {
      work: async () => {
        throw new Error('secret');
      },
    },
  };
  const work = { ...job, kind: 'work', id: 'job-id' };
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await dispatchJob(work, { plugin: throwing }, fail);
    expect(fail).toHaveBeenLastCalledWith(work, 'handler_failed');
    expect(log.mock.calls.map(([line]) => JSON.parse(line as string))).toEqual([
      {
        level: 'error',
        event: 'job_failed',
        plugin: 'plugin',
        job: 'job-id',
        kind: 'work',
        type: 'Error',
      },
    ]);
  } finally {
    log.mockRestore();
  }
});

it('beats every few seconds, far inside the window after which the worker is reported stale', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  expect(workerHeartbeatDue(now, 0)).toBe(true);
  expect(workerHeartbeatDue(now, now - workerHeartbeatIntervalMs)).toBe(false);
  expect(workerHeartbeatDue(now, now - workerHeartbeatIntervalMs - 1)).toBe(true);
  const worker = (lastSeen: number) => ({
    worker: { id: 'w', state: 'healthy', lastSeen: new Date(lastSeen).toISOString() },
  });
  expect(operationalHealth(worker(now - 10 * workerHeartbeatIntervalMs), now).workerWarning).toBe(
    false,
  );
  expect(operationalHealth(worker(now - 91_000), now).workerWarning).toBe(true);
});

it('keeps the claim alive while a handler runs, and lets it go when the handler returns', async () => {
  vi.useFakeTimers();
  try {
    const renew = vi.fn().mockResolvedValue(true);
    let release = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const job = { plugin_id: 'plugin', kind: 'import', lease_owner: 'worker' } as Job;
    const dispatched = dispatchJob(
      job,
      { plugin: { operations: {}, jobs: { import: () => slow } } },
      vi.fn(),
      renew,
    );

    // A download longer than one lease: the claim is renewed rather than quietly lost.
    await vi.advanceTimersByTimeAsync(leaseRenewalIntervalMs * 4);
    expect(renew).toHaveBeenCalledTimes(4);
    expect(renew).toHaveBeenLastCalledWith(job);

    release();
    await dispatched;
    // Nothing holds the lease open once the work is done; the handler settles it itself.
    await vi.advanceTimersByTimeAsync(leaseRenewalIntervalMs * 3);
    expect(renew).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});

it("stops promising a job that is no longer this worker's, and gives up on a wedged handler", async () => {
  vi.useFakeTimers();
  try {
    const job = { plugin_id: 'plugin', kind: 'import', lease_owner: 'worker' } as Job;

    // Another worker took the claim back. Renewing again would take it away from them.
    const lost = vi.fn().mockResolvedValue(false);
    leaseRenewal(job, lost, 1000, 60_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(lost).toHaveBeenCalledOnce();

    // A database blip is not a reason to tear down an import that is still running.
    const failing = vi.fn().mockRejectedValue(new Error('connection reset'));
    leaseRenewal(job, failing, 1000, 60_000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(failing).toHaveBeenCalledTimes(3);

    // The promise has an end: past the cap the lease is allowed to lapse so the job comes back.
    const wedged = vi.fn().mockResolvedValue(true);
    leaseRenewal(job, wedged, 1000, 5000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(wedged).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
  }
});
