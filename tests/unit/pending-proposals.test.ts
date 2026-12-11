import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProposalSummary } from '@athlete-panel/contracts';
import { pendingProposalCount } from '@athlete-panel/ui/pending-proposals';
import { WorkspaceFrame } from '@athlete-panel/ui/workspace-frame';

function proposal(status: ProposalSummary['status'], number: number): ProposalSummary {
  return {
    id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    status,
    digest: 'digest',
    createdAt: '2026-12-01T08:00:00.000Z',
    summary: `Proposal ${number}`,
    warnings: [],
    affectedCount: 1,
    dateBounds: { from: null, to: null },
  };
}

const noMorePages = { remaining: 0, nextBefore: null };

describe('pending proposal count', () => {
  it('counts only the pending proposals of the first page', () => {
    expect(
      pendingProposalCount({
        proposals: [proposal('pending', 1), proposal('applied', 2), proposal('rejected', 3)],
        pendingProposalsPage: noMorePages,
      }),
    ).toBe(1);
  });

  it('adds the pending proposals that are not on the first page', () => {
    expect(
      pendingProposalCount({
        proposals: [proposal('pending', 1), proposal('pending', 2)],
        pendingProposalsPage: { remaining: 3, nextBefore: proposal('pending', 2).id },
      }),
    ).toBe(5);
  });

  it('is zero when nothing waits', () => {
    expect(
      pendingProposalCount({
        proposals: [proposal('applied', 1)],
        pendingProposalsPage: noMorePages,
      }),
    ).toBe(0);
  });
});

describe('Agent workspace link in the navigation', () => {
  const pages = [
    { path: '/calendar', title: 'Calendar' },
    { path: '/agent', title: 'Agent workspace' },
  ];
  const navigation = (pendingProposals?: number, pluginsPending = false) =>
    renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        pages,
        path: '/calendar',
        navigate: () => {},
        pendingProposals,
        pluginsPending,
        children: null,
      }),
    );
  const agentItem = (markup: string) =>
    markup.match(/<li[^>]*>(?:(?!<\/li>).)*Agent workspace.*?<\/li>/)![0];

  it('shows a dot and a description when proposals wait', () => {
    const item = agentItem(navigation(2));
    expect(item).toContain('class="nav-dot"');
    expect(item).toContain('aria-describedby="proposals-waiting"');
    expect(item).toContain(
      '<span id="proposals-waiting" class="sr-only">2 proposals waiting for review</span>',
    );
  });

  it('says proposal in the singular for one', () => {
    expect(agentItem(navigation(1))).toContain('1 proposal waiting for review');
  });

  it('shows nothing when no proposal waits', () => {
    for (const markup of [navigation(0), navigation()]) {
      const item = agentItem(markup);
      expect(item).not.toContain('nav-dot');
      expect(item).not.toContain('waiting for review');
      expect(item).not.toContain('aria-describedby');
    }
  });

  it('does not put the dot on other links', () => {
    expect(navigation(2).match(/nav-dot/g)).toHaveLength(1);
  });

  it('leaves the Plugins dot as it was', () => {
    const markup = navigation(0, true);
    expect(markup).toContain('nav-dot');
    expect(agentItem(markup)).not.toContain('nav-dot');
  });
});
