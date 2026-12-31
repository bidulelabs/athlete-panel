import { expect, it } from 'vitest';
import { type ActivitySources, type PluginInfo } from '@athlete-panel/contracts';
import { activitySourceRows } from '../../plugins/athlete/activity-source-model';

const garmin = { connected: false, paused: false, lastError: null };
const empty: ActivitySources = { selected: [], appleHealth: null };
const managed: NonNullable<PluginInfo['managed']> = {
  activated: false,
  managerAvailable: true,
  phase: 'idle',
  operationId: '00000000-0000-4000-8000-000000000001',
};
function provider(id: string, more: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id,
    name: id,
    description: id,
    version: '1.0.0',
    enabled: true,
    desiredEnabled: true,
    category: 'data-integration',
    sports: [],
    activation: 'managed',
    managed: { ...managed, activated: true },
    required: false,
    dependencies: [],
    pending: false,
    stagedEnabled: null,
    ...more,
  };
}

it('distinguishes an unused provider from a disabled one and omits unavailable code', () => {
  const rows = activitySourceRows(
    [
      provider('garmin'),
      provider('coros', { enabled: false, managed }),
      provider('igpsport', { enabled: false }),
      provider('apple-health', { enabled: false, managed: undefined }),
    ],
    empty,
    garmin,
  );
  expect(rows.map((r) => [r.source.id, r.action])).toEqual([
    ['garmin', 'Set up'],
    ['coros', 'Set up'],
    ['igpsport', 'Re-enable'],
  ]);
});
it('shows only the current server action while activation or recovery is pending', () => {
  const row = (change: Partial<typeof managed>) =>
    activitySourceRows(
      [provider('coros', { enabled: false, managed: { ...managed, ...change } })],
      { ...empty, selected: ['coros'] },
      garmin,
    )[0];
  expect(row({ phase: 'migrating' })).toMatchObject({ action: 'Details', status: 'Setting up…' });
  expect(row({ phase: 'queued', managerAvailable: false })).toMatchObject({
    action: 'Details',
    status: 'Waiting for server',
  });
  expect(row({ phase: 'review' })).toMatchObject({ action: 'Review', status: 'Review request' });
  expect(row({ phase: 'failed-permissions' })).toMatchObject({
    action: 'Review',
    status: 'Needs attention',
  });
});
it('distinguishes setup, validation and file-only access from connected accounts', () => {
  const selected: ActivitySources['selected'] = ['garmin', 'apple-health', 'coros', 'igpsport'];
  const rows = activitySourceRows(
    selected.map((id) => provider(id)),
    {
      ...empty,
      selected,
      connected: ['garmin', 'apple-health'],
      fileImports: ['coros'],
    },
    { ...garmin, connected: true, verified: false },
  );
  expect(rows.map((r) => [r.action, r.status])).toEqual([
    ['Manage', 'Key saved'],
    ['Manage', 'Waiting for iPhone test'],
    ['Manage', 'File import'],
    ['Continue', 'Setup incomplete'],
  ]);
});
it('prioritizes paused sync over file import and keeps legacy Garmin connections manageable', () => {
  const [watch, bike] = activitySourceRows(
    [provider('garmin'), provider('igpsport')],
    {
      ...empty,
      selected: ['garmin', 'igpsport'],
      fileImports: ['igpsport'],
      paused: ['igpsport'],
      connected: ['garmin', 'igpsport'],
    },
    { ...garmin, connected: true, verified: true },
  );
  expect(watch.status).toBe('Connected');
  expect(bike.status).toBe('Imports paused');
  expect(
    activitySourceRows(
      [provider('garmin')],
      { ...empty, selected: ['garmin'] },
      { ...garmin, connected: true },
    )[0].action,
  ).toBe('Manage');
});
