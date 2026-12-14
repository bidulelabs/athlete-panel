import { useEffect, useRef, useState } from 'react';
import type { InboxQuery, ProposalSummary, AgentArchivePageInfo } from '@athlete-panel/contracts';
import { useWorkspace } from '@athlete-panel/ui';

export type ProposalPage = AgentArchivePageInfo & { items: ProposalSummary[] };
export type InboxSection = InboxQuery['section'];
export type ProposalFeed = NonNullable<ReturnType<typeof useWorkspace>['proposalFeed']>;
export function firstPage(feed: ProposalFeed, section: InboxSection): ProposalPage | undefined {
  if (section === 'pending')
    return {
      ...feed.pendingProposalsPage,
      items: feed.proposals.filter((p) => p.status === 'pending'),
    };
  if (section === 'past')
    return {
      ...feed.agentArchives.pastProposals,
      items: feed.proposals.filter((p) => p.status === 'applied' || p.status === 'rejected'),
    };
}
export function total(page: ProposalPage) {
  return page.items.length + page.remaining;
}
const empty: ProposalPage = { items: [], remaining: 0, nextBefore: null };

// Keep only explicitly opened pages. A new first page invalidates keyset
// boundaries, so replay loaded continuations from the new cursor in order.
export function useInboxPages(feed: ProposalFeed, query: InboxQuery, open = true) {
  const { request, checkProposals, read } = useWorkspace();
  const { section, filter, search } = query;
  const initial = !search && (!filter || filter === 'all') ? firstPage(feed, section) : undefined;
  const queryKey = JSON.stringify([section, filter, search]);
  const version = JSON.stringify([
    feed.proposals.map((p) => [p.id, p.status, p.undoneAt]),
    feed.proposalInbox,
    feed.pendingProposalsPage,
    feed.agentArchives.pastProposals,
  ]);
  // Undo can change only a later archive row. The full workspace read changes
  // after a mutation and stays stable during navigation polls.
  const pastRead = section === 'past' ? read : undefined;
  const [saved, setSaved] = useState<{
    queryKey: string;
    version: string;
    page: ProposalPage;
    depth: number;
  }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const cached = saved?.queryKey === queryKey ? saved : undefined;
  const depth = cached?.depth ?? 1;
  // Keep the mounted rows until their replacement is ready. In particular
  // the keyboard trigger on the page boundary must not unmount mid-read.
  const page = cached?.page ?? initial ?? empty;
  async function fetchPage(before?: string) {
    if (initial && before) {
      return section === 'past'
        ? request('agent-bridge', 'past-proposals', { before })
        : request('agent-bridge', 'pending-proposals', { before });
    }
    return request('agent-bridge', 'proposal-inbox', { section, filter, search, before });
  }
  const retryAppend = useRef(false);
  async function load(append: boolean) {
    retryAppend.current = append;
    const seq = ++sequence.current;
    setBusy(true);
    setError('');
    try {
      let result = append ? page : (initial ?? (await fetchPage()));
      let count = append ? depth : 1;
      const tail = !append && cached && cached.version !== version ? page.items.at(-1) : undefined;
      const tailNode = tail && document.querySelector('[data-proposal="' + tail.id + '"]');
      const bounds = tailNode?.getBoundingClientRect();
      // A new first row can displace the focused or visible last row onto
      // the next page. Fetch at most one extra continuation in that case.
      const keepTail =
        tail &&
        bounds &&
        ((bounds.bottom > 0 && bounds.top < innerHeight) ||
          tailNode?.contains(document.activeElement));
      const target = depth + Number(append);
      while (
        result.nextBefore &&
        (count < target ||
          (count === target && keepTail && !result.items.some((item) => item.id === tail.id)))
      ) {
        const next = await fetchPage(result.nextBefore);
        if (sequence.current !== seq) return;
        const seen = new Set(result.items.map((p) => p.id));
        result = {
          ...next,
          items: [...result.items, ...next.items.filter((p) => !seen.has(p.id))],
        };
        count++;
      }
      if (sequence.current === seq) {
        setSaved({ queryKey, version, page: result, depth: count });
        if (append && initial && total(initial) !== total(result)) void checkProposals?.();
      }
    } catch (e) {
      if (sequence.current === seq)
        setError(e instanceof Error ? e.message : 'Unable to read proposals.');
    } finally {
      if (sequence.current === seq) setBusy(false);
    }
  }
  useEffect(() => {
    setError('');
    setBusy(false);
    if (open) void load(false);
    return () => {
      sequence.current++;
    };
  }, [version, queryKey, open, pastRead]);
  return {
    page,
    busy,
    error,
    more: () => load(true),
    retry: () => load(retryAppend.current),
    total: total(page),
    paged: !!page.nextBefore || depth > 1,
  };
}
