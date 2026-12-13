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
