import type { CorosStatus } from '@athlete-panel/contracts';
import { describe, expect, it } from 'vitest';
import { syncProgress } from '../../plugins/coros/sync-progress';

const status = (overrides: Partial<CorosStatus>): CorosStatus => ({
  connected: true,
  email: 'athlete@example.com',
  region: 'eu',
  paused: false,
  earliestDate: '2025-12-16',
  lastSync: '2026-12-16T10:00:00.000Z',
  lastError: null,
  historyDone: true,
  sleep: { connected: true, lastSync: null, lastError: null },
  activities: 33,
  healthDays: 80,
  job: null,
  ...overrides,
});
const job = (state: string, label: string | null = null) => ({
  kind: 'coros-recent',
  status: state,
  label,
});
const clicked = Date.parse('2026-12-16T11:00:00.000Z');

describe('COROS Sync now progress', () => {
  it('follows the job from queued to running', () => {
    expect(syncProgress(status({ job: job('queued') }), clicked).state).toBe('waiting');
    expect(
      syncProgress(status({ job: job('running', '2026-11-17 – 2026-12-16') }), clicked),
    ).toEqual({
      state: 'importing',
      text: 'Importing 2026-11-17 – 2026-12-16…',
    });
    expect(
      syncProgress(status({ job: job('queued'), lastError: 'COROS import failed.' }), clicked)
        .state,
    ).toBe('retrying');
  });

  it('keeps a partial timestamp from reporting a failed or paused sync as finished', () => {
    const lastSync = '2026-12-16T11:00:05.000Z';
    for (const change of [
      { job: job('failed') },
      { job: null },
      { job: job('running'), paused: true },
      { job: job('completed'), lastError: 'Failed window' },
    ]) {
      expect(syncProgress(status({ ...change, lastSync }), clicked).state).toBe('idle');
    }
  });

  it('reports the end only for a sync asked on this page', () => {
    const finished = status({ job: job('completed'), lastSync: '2026-12-16T11:00:05.000Z' });
    expect(syncProgress(finished, clicked).state).toBe('done');
    expect(syncProgress(finished, null).state).toBe('idle');
    expect(syncProgress(status({ job: job('completed') }), clicked).state).toBe('idle');
  });
});
