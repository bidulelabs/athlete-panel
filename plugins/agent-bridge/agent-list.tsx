'use client';
import { useState, type ReactNode, type Ref } from 'react';
import type { AgentArchivePageInfo } from '@athlete-panel/contracts';
import { Button, ErrorMessage, useAction } from '@athlete-panel/ui';

type ListPage<T> = AgentArchivePageInfo & { items: T[] };

export function useAgentList<T extends { id: string }>(
  items: T[],
  page: AgentArchivePageInfo,
  loadPage: (before: string) => Promise<ListPage<T>>,
) {
  const action = useAction();
  const [more, setMore] = useState<(ListPage<T> & { firstPage: AgentArchivePageInfo }) | null>(
    null,
  );
  // A workspace refresh replaces the first page after an owner action. Discard
  // continuations (including in-flight reads) from the previous snapshot.
  const continuation = more?.firstPage === page ? more : null;
  const firstIds = new Set(items.map((item) => item.id));
  const older = (continuation?.items ?? []).filter((item) => !firstIds.has(item.id));
  const { nextBefore } = continuation ?? page;
  // An active grant can expire while paging and appear in both datasets.
  const visible = [...items, ...older];
  return {
    items: visible,
    total: visible.length + (continuation?.remaining ?? page.remaining),
    paged: Boolean(page.nextBefore),
    busy: action.busy,
    error: action.error,
    loadOlder: nextBefore
      ? () =>
          action.run(async () => {
            const next = await loadPage(nextBefore);
            setMore({ ...next, firstPage: page, items: [...older, ...next.items] });
          })
      : undefined,
  };
}

export function AgentList<T extends { id: string }>({
  list,
  archiveTitle,
  renderRow,
  summaryRef,
}: {
  list: ReturnType<typeof useAgentList<T>>;
  archiveTitle?: string;
  renderRow: (item: T) => ReactNode;
  summaryRef?: Ref<HTMLElement>;
}) {
  if (!list.total) return null;
  const rows = (
    <>
      {list.items.map(renderRow)}
      {list.paged && (
        <p role="status">
          Showing {list.items.length} of {list.total}
        </p>
      )}
      {list.loadOlder && (
        <Button variant="outline" disabled={list.busy} onClick={list.loadOlder}>
          {list.busy ? 'Loading…' : archiveTitle ? 'Load older' : 'Load older pending proposals'}
        </Button>
      )}
      <ErrorMessage error={list.error} />
    </>
  );
  if (!archiveTitle) return <div className="agent-pending-proposals">{rows}</div>;
  return (
    <details className="agent-archive">
      <summary ref={summaryRef}>
        {archiveTitle} · {list.total}
      </summary>
      {rows}
    </details>
  );
}
