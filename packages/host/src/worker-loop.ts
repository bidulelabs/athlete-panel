import type { ServerPlugin } from '../../plugin-sdk/src';
import { withServerPlugin, manifests } from './plugins';
import { connection } from './db';
import { AppError, errorDiagnostics } from './errors';
import { leaseRenewalIntervalMs, maxJobRunMs, type Job } from './jobs';

export const workerHeartbeatIntervalMs = 5_000;

export const workerHeartbeatDue = (now: number, lastHeartbeat: number) =>
  now - lastHeartbeat > workerHeartbeatIntervalMs;

async function whileEnabled(id: string, work: () => Promise<void>) {
  if (!manifests.some((m) => m.id === id && m.activation === 'managed')) return work();
  try {
    await withServerPlugin(id, work);
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'plugin_disabled')) throw error;
  }
}

/** Per-plugin scheduler state survives iterations, including failures. */
export function schedulerRunner(interval = 30_000) {
  const attempted = new Map<string, number>();
  const failed = new Set<string>();
  return async (plugins: Record<string, ServerPlugin>, now = Date.now()) => {
    for (const [id, plugin] of Object.entries(plugins)) {
      if (!plugin.schedule || now - (attempted.get(id) ?? -Infinity) < interval) continue;
      attempted.set(id, now);
      try {
        await whileEnabled(id, () => plugin.schedule!());
        failed.delete(id);
      } catch (error) {
        if (error instanceof AppError && error.code === 'maintenance') throw error;
        failed.add(id);
        console.error(JSON.stringify({ level: 'error', event: 'scheduler_failed', plugin: id }));
      }
    }
    return [...failed].sort();
  };
}

/**
 * Says "still mine" on the handler's behalf for as long as it runs, and stops for good once the
 * handler returns or `maxJobRunMs` passes. A renewal that comes back `false` means the claim is
 * already someone else's, so there is nothing left to hold and renewing again would only take it
 * back from them.
 *
 * Renewal failures are swallowed on purpose: a handler is mid-import, and a database blip here is
 * not a reason to tear it down. The worst a missed renewal costs is the run, which the lease was
 * going to cost anyway.
 */
export function leaseRenewal(
  job: Job,
  renew: (job: Job) => Promise<boolean>,
  interval = leaseRenewalIntervalMs,
  limit = maxJobRunMs,
) {
  let elapsed = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };
  timer = setInterval(() => {
    elapsed += interval;
    if (elapsed > limit) return stop();
    void renew(job)
      .then((held) => {
        if (!held) stop();
      })
      .catch(() => {});
  }, interval);
  // A worker waiting on a download should still exit when the process is asked to.
  timer.unref?.();
  return stop;
}
export async function dispatchJob(
  job: Job,
  plugins: Record<string, ServerPlugin>,
  fail: (job: Job, code: string, permanent?: boolean) => Promise<void>,
  renew?: (job: Job) => Promise<boolean>,
) {
  const operations = Object.hasOwn(plugins, job.plugin_id)
    ? plugins[job.plugin_id]?.jobs
    : undefined;
  const handler =
    operations && Object.hasOwn(operations, job.kind) ? operations[job.kind] : undefined;
  if (typeof handler !== 'function') return fail(job, 'missing_handler', true);
  const stopRenewing = renew ? leaseRenewal(job, renew) : undefined;
  try {
    await whileEnabled(job.plugin_id, async () => {
      if (manifests.some((m) => m.id === job.plugin_id && m.activation === 'managed')) {
        const [claim] =
          await connection()`select 1 from host.jobs where id=${job.id} and plugin_id=${job.plugin_id}
          and status='running' and lease_owner=${job.lease_owner} and lease_until>now()`;
        if (!claim) return;
      }
      await handler(job);
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'maintenance') throw error;
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'job_failed',
        plugin: job.plugin_id,
        job: job.id,
        kind: job.kind,
        ...errorDiagnostics(error),
      }),
    );
    await fail(job, 'handler_failed');
  } finally {
    stopRenewing?.();
  }
}
