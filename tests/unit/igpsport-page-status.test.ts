import { describe, expect, it } from 'vitest';
import { igpsportStatusSchema, type IgpsportStatus } from '@athlete-panel/contracts';
import {
  connectionLabel,
  credentialLabel,
  runLabel,
  unimportedLabel,
} from '../../plugins/igpsport/page-status';
import { workspaceGroups, importPagePaths } from '../../packages/ui/src/workspace-groups';

const empty: IgpsportStatus = igpsportStatusSchema.parse({
  connected: false,
  accountLabel: null,
  paused: false,
  lastSyncAt: null,
  importedFrom: null,
  importedTo: null,
  knownRides: 0,
  unimportedRides: 0,
  syncing: false,
  lastRun: null,
  error: null,
});

const connected: IgpsportStatus = igpsportStatusSchema.parse({
  ...empty,
  connected: true,
  accountLabel: 'rider@example.test',
  lastSyncAt: '2026-10-24T09:00:00.000Z',
  importedFrom: '2026-01-04',
  importedTo: '2026-10-24',
  knownRides: 118,
  lastRun: {
    imported: 3,
    updated: 1,
    skipped: 8,
    failed: 0,
    issues: [],
    finishedAt: '2026-10-24T09:00:00.000Z',
  },
});

describe('the iGPSPORT page states', () => {
  it('describes an account that was never connected', () => {
    expect(connectionLabel(empty)).toBe('Not connected');
    expect(credentialLabel(empty)).toBe('None');
    expect(runLabel(empty)).toBeNull();
    expect(unimportedLabel(empty)).toBeNull();
  });

  it('states plainly that the password is kept, because connecting always keeps it', () => {
    expect(connectionLabel(connected)).toBe('rider@example.test');
    expect(credentialLabel(connected)).toBe('Account password, encrypted on this server');
    expect(runLabel(connected)).toBe('3 imported · 1 updated · 8 unchanged · 0 failed');
  });

  it('marks a paused import without losing the account it belongs to', () => {
    expect(connectionLabel({ ...connected, paused: true })).toBe('Paused · rider@example.test');
    expect(connectionLabel({ ...connected, paused: true, accountLabel: null })).toBe(
      'Paused · connected',
    );
    expect(connectionLabel({ ...connected, accountLabel: null })).toBe('Connected');
  });

  it('points a failed ride at the route that needs no account', () => {
    expect(unimportedLabel({ ...connected, unimportedRides: 1 })).toBe(
      '1 ride could not be imported from the account. Import those over USB below.',
    );
    expect(unimportedLabel({ ...connected, unimportedRides: 4 })).toContain('4 rides');
  });
});

describe('the import pages in navigation', () => {
  it('groups iGPSPORT under Settings beside the other import pages', () => {
    const pages = [
      { path: '/calendar', title: 'Calendar' },
      { path: '/settings', title: 'Settings' },
      { path: '/garmin', title: 'Garmin import' },
      { path: '/igpsport', title: 'iGPSPORT', pluginId: 'igpsport' },
    ];
    const { primary, footer } = workspaceGroups(pages, '/igpsport');
    expect(importPagePaths).toContain('/igpsport');
    expect(primary.map((group) => group.title)).toEqual(['Calendar']);
    const settings = footer.find((group) => group.title === 'Settings');
    expect(settings?.active).toBe(true);
    expect(settings?.children.map((child) => child.path)).toEqual([
      '/settings',
      '/plugins',
      '/garmin',
      '/igpsport',
    ]);
    // A page nobody selected never reaches the grouping, so no stray entry appears.
    expect(footer.some((group) => group.title === 'iGPSPORT')).toBe(false);
  });
});
