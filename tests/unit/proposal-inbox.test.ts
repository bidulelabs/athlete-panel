import { expect, it } from 'vitest';
import type { ProposalSummary, ProposalDetails } from '@athlete-panel/contracts';
import {
  compareRevisions,
  groupRevisions,
  inboxTitle,
} from '../../plugins/agent-bridge/inbox-model';

function row(id: string, predecessors?: string[]): ProposalSummary {
  return {
    id,
    predecessors,
    createdAt: '2026-12-13T12:00:00Z',
    digest: id,
    summary: 'Same week',
    status: 'pending',
    dateBounds: { from: '2026-12-13', to: '2026-12-20' },
    affectedCount: 1,
    warnings: [],
  };
}

it('retains independent branches and attaches a shared ancestor just once across a page boundary', () => {
  const a = row('a'),
    b = row('b', ['a']),
    c = row('c', ['a']),
    d = row('d', ['a', 'b']),
    independent = row('other');
  expect(groupRevisions([d, c, independent])).toHaveLength(3);
  expect(groupRevisions([d, c, independent, b, a])).toEqual([
    { item: d, earlier: [b, a] },
    { item: c, earlier: [] },
    { item: independent, earlier: [] },
  ]);
  expect(groupRevisions([b, a])).toEqual([{ item: b, earlier: [a] }]);
  expect(inboxTitle({ summary: '  Legacy   title ' })).toBe('Legacy title');
  expect(inboxTitle({ summary: 'Original', title: 'New title' })).toBe('New title');
});

it('compares the proposed values of the same record and skips unchanged edits', () => {
  function details(title: string): ProposalDetails {
    return {
      ...row(title),
      changes: ['same', 'changed'].map((id) => ({
        entity: 'plan',
        id,
        before: null,
        after: {
          id,
          revision: 1,
          title: id === 'same' ? 'First' : title,
          description: '',
          startDate: '2026-12-13',
        },
      })),
    };
  }
  expect(compareRevisions(details('Base'), details('Base'))).toEqual([]);
  const result = compareRevisions(details('Base'), details('Build'));
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    fields: ['title'],
    before: { after: { title: 'Base' } },
    after: { after: { title: 'Build' } },
  });
});

it('compares proposed races, recordings, track requests, sources and omissions across both inbox formats', () => {
  const raceId = 'c73dbd58-4ffe-43d2-8bda-8a70ff1cf915';
  const base = {
    title: 'River 10K',
    date: '2024-07-14',
    group: 'matched' as const,
    decision: 'selected' as const,
    operations: [],
    dependencies: [],
    reasons: [],
    identity: 'clear' as const,
    track: 'none' as const,
    changed: [],
    conflicts: [],
    request: {
      ref: '8aa5ce6d-02a6-4385-b600-c6abe54c228c',
      raceId,
      evidence: 'Owner supplied',
      link: { activityId: 'run-1', route: 'none' as const },
      result: { source: 'owner' as const, values: { officialSeconds: 3300, overallRank: 5 } },
    },
  };
  const proposal = (rows: NonNullable<ProposalDetails['raceImport']>['rows']): ProposalDetails => ({
    ...row('race proposal'),
    changes: [],
    raceImport: {
      rows,
      counts: { links: 1, results: 1, downloads: 0, selected: 1, creations: 0 },
      refreshed: false,
      windows: [],
      contextDigest: 'a'.repeat(64),
    },
  });
  const a = proposal([base]);
  const unchanged = proposal([
    { ...base, request: { ...base.request, ref: 'another-ref' }, decision: 'applied' },
  ]);
  expect(compareRevisions(a, unchanged)).toEqual([]);
  const changed = proposal([
    {
      ...base,
      request: {
        ...base.request,
        skip: true,
        link: { activityId: 'run-2', route: 'tryGarmin' },
        result: {
          values: { officialSeconds: 3310 },
          source: {
            provider: 'Organizer',
            kind: 'organizer',
            url: 'https://timing.example.test/river',
            eventName: base.title,
            date: base.date,
            checkedOn: base.date,
            runnerRef: '123',
            variant: '10 km',
          },
        },
      },
    },
  ]);
  const [delta] = compareRevisions(a, changed);
  expect(delta?.label).toBe('Changed · River 10K · 2024-07-14');
  expect(delta?.values).toEqual(
    expect.arrayContaining([
      { field: 'Recording', before: 'run-1', after: 'run-2' },
      { field: 'Inclusion', before: 'Propose', after: 'Skip' },
      { field: 'GPS', before: 'Link only', after: 'Try Garmin for GPS' },
      { field: 'Result source', before: 'Owner supplied', after: 'Organizer' },
      { field: 'Official time', before: '0:55:00', after: '0:55:10' },
      { field: 'Overall place', before: '5', after: 'Not proposed' },
    ]),
  );
  const other = proposal([{ ...base, request: { ...base.request, raceId: 'different-race' } }]);
  expect(compareRevisions(a, other).map((d) => d.label.split(' ')[0])).toEqual([
    'Added',
    'Omitted',
  ]);
  const standalone: ProposalDetails = {
    ...row('prior'),
    changes: [
      {
        entity: 'plan',
        id: 'plan',
        before: null,
        after: { id: 'plan', revision: 1, title: 'Road', description: '', startDate: '2024-07-14' },
      },
    ],
  };
  for (const [prev, next] of [
    [standalone, a],
    [a, standalone],
  ] as const) {
    const [imported, single] = compareRevisions(prev, next);
    expect(imported?.label).toContain('Import row');
    expect(single?.label).toContain('Individual edit');
  }
});
