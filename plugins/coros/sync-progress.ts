import type { CorosStatus } from '@athlete-panel/contracts';

type SyncProgress =
  | { state: 'idle' }
  | { state: 'waiting' | 'importing' | 'retrying'; text: string }
  | { state: 'done'; text: string };

const ACTIVE = new Set(['queued', 'running']);

export const syncActive = (status: CorosStatus) => !!status.job && ACTIVE.has(status.job.status);

/** What the Sync button reports, from the job status and when the owner last asked for a sync. */
export function syncProgress(status: CorosStatus, requestedAt: number | null): SyncProgress {
  const job = status.job;
  if (status.paused) return { state: 'idle' };
  if (job && syncActive(status)) {
    const what = job.kind === 'coros-history' ? 'history' : 'recent days';
    if (job.status === 'running')
      return { state: 'importing', text: `Importing ${job.label ?? what}…` };
    if (status.lastError)
      return { state: 'retrying', text: 'Import delayed. Another attempt is queued.' };
    return { state: 'waiting', text: `Sync of ${what} queued.` };
  }
  if (requestedAt === null || !status.lastSync || status.lastError || job?.status !== 'completed')
    return { state: 'idle' };
  if (new Date(status.lastSync).getTime() < requestedAt) return { state: 'idle' };
  return {
    state: 'done',
    text: `Sync finished. Saved totals · ${status.activities} activities, ${status.healthDays} health days.`,
  };
}
