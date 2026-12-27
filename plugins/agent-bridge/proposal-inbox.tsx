'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eye, FileCheck2, GitCompareArrows } from 'lucide-react';
import {
  Button,
  Badge,
  Checkbox,
  EmptyState,
  Input,
  NativeSelect,
  dateTimeLabel,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  historicalScope,
  planningScope,
  type InboxQuery,
  type ProposalSummary,
} from '@athlete-panel/contracts';
import {
  firstPage,
  total,
  useInboxPages,
  type ProposalFeed,
  type InboxSection,
} from './inbox-pages';
import { groupRevisions, inboxDates, inboxName, inboxTitle } from './inbox-model';
import { ProposalLoader, type ProposalReceipt } from './proposal-dialog';
import { RevisionComparison } from './revision-comparison';
import { RejectSelection } from './rejection';

type Actions = {
  review: (item: ProposalSummary) => void;
  compare: (item: ProposalSummary) => void;
  select: (items: ProposalSummary[], checked: boolean) => void;
  selected: Map<string, ProposalSummary>;
};
function ProposalRow({
  item,
  actions,
  latest = false,
}: {
  item: ProposalSummary;
  actions: Actions;
  latest?: boolean;
}) {
  const pending = item.status === 'pending';
  const name = inboxName(item);
  const selected = actions.selected.has(item.id);
  return (
    <div
      className="proposal-row agent-proposal-row"
      data-selected={selected}
      data-proposal={item.id}
    >
      {pending && !item.demoSample && (
        <label className="inbox-select">
          <Checkbox
            aria-label={'Select ' + name}
            checked={selected}
            onCheckedChange={(checked) => actions.select([item], checked === true)}
          />
        </label>
      )}
      <div className="agent-row-copy">
        <p className="agent-row-meta">
          <span>{inboxDates(item)}</span>
          {item.demoSample && <Badge className="badge">Sample</Badge>}
          {latest && <span className="inbox-latest">Latest revision</span>}
          {!pending && <Badge className="badge">{item.undoneAt ? 'Undone' : item.status}</Badge>}
        </p>
        <strong className="agent-summary-preview" title={item.summary}>
          {inboxTitle(item)}
        </strong>
        {inboxTitle(item) !== item.summary && <span className="sr-only">{item.summary}</span>}
        <p className="agent-row-info">
          <span>
            {item.affectedCount} change{item.affectedCount === 1 ? '' : 's'}
          </span>
          <span>Submitted {dateTimeLabel(item.createdAt)}</span>
        </p>
      </div>
      <div className="agent-row-actions">
        {!!item.replaces?.length && (
          <Button
            variant="ghost"
            aria-label={'Compare with previous · ' + name}
            onClick={() => actions.compare(item)}
          >
            <GitCompareArrows size={16} />
            Compare with previous
          </Button>
        )}
        <Button
          variant="outline"
          data-review={pending ? item.id : undefined}
          aria-label={pending ? 'Review ' + name : undefined}
          onClick={() => actions.review(item)}
        >
          <Eye size={16} aria-hidden="true" />
          {pending ? 'Review' : 'View details'}
        </Button>
      </div>
    </div>
  );
}

function Pages({
  list,
  active = false,
}: {
  list: ReturnType<typeof useInboxPages>;
  active?: boolean;
}) {
  const { page, busy, error, paged } = list;
  return (
    <>
      {paged && (
        <p role="status">
          Showing {page.items.length} of {list.total}
        </p>
      )}
      {page.nextBefore && (
        <Button variant="outline" disabled={busy} onClick={() => void list.more()}>
          {busy ? 'Loading…' : active ? 'Load older pending proposals' : 'Load older'}
        </Button>
      )}
      {busy && !page.items.length && <p role="status">Loading proposals…</p>}
      {error && (
        <div role="alert">
          {error}{' '}
          <Button variant="outline" onClick={() => void list.retry()}>
            Retry list
          </Button>
        </div>
      )}
    </>
  );
}
function ProposalArchive({
  section,
  title,
  count,
  feed,
  actions,
}: {
  section: InboxSection;
  title: string;
  count: number;
  feed: ProposalFeed;
  actions: Actions;
}) {
  const [open, setOpen] = useState(false);
  const list = useInboxPages(feed, { section }, open);
  if (!count) return null;
  return (
    <details className="agent-archive" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {title} · {count}
      </summary>
      {list.page.items.map((p) => (
        <ProposalRow key={p.id} item={p} actions={actions} />
      ))}
      <Pages list={list} />
    </details>
  );
}

// Mount before the rows so layout cleanup captures the old position before
// React inserts new DOM nodes, including asynchronously replayed pages.
function ScrollAnchor({ feed, items }: { feed: ProposalFeed; items: ProposalSummary[] }) {
  const anchor = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    if (anchor.current && window.scrollY > 0) {
      const row = document.querySelector('[data-proposal="' + anchor.current.id + '"]');
      if (row) window.scrollBy(0, row.getBoundingClientRect().top - anchor.current.top);
    }
    return () => {
      const rows = document.querySelectorAll<HTMLElement>('[data-proposal]');
      const row = Array.from(rows).find((el) => el.getBoundingClientRect().top >= 0);
      anchor.current = row
        ? { id: row.dataset.proposal!, top: row.getBoundingClientRect().top }
        : null;
    };
  }, [feed, items]);
  return null;
}

function useInboxArrival(feed: ProposalFeed, count: number) {
  const pending = feed.proposals.filter((p) => p.status === 'pending');
  const head = pending[0];
  const [seen, setSeen] = useState({ head, count });
  const index = pending.findIndex((p) => p.id === seen.head?.id);
  // The old head can disappear at the same time as a new arrival. Do not
  // count older drafts promoted from later pages as new submissions.
  const since = seen.head?.createdAt;
  const arrivals =
    index >= 0
      ? index
      : Math.max(count - seen.count, pending.filter((p) => !since || p.createdAt > since).length);
  useEffect(() => {
    if (!arrivals && (seen.count !== count || seen.head?.id !== head?.id)) setSeen({ head, count });
  }, [head, count, arrivals]);
  return { arrivals, markSeen: () => setSeen({ head, count }) };
}

// Reconcile by ID across search results and unloaded pages. Keep the exact
// confirmation snapshot unchanged. The server independently checks every ID.
function useSelection(feed: ProposalFeed) {
  const { request } = useWorkspace();
  const [selected, setSelected] = useState(new Map<string, ProposalSummary>());
  useEffect(() => {
    if (!selected.size) return;
    let live = true;
    const first = firstPage(feed, 'pending')!;
    const active = new Set(first.items.map((p) => p.id));
    const unknown = [...selected.keys()].filter((id) => !active.has(id));
    if (!unknown.length) return;
    async function validate() {
      if (first.remaining) {
        for (let i = 0; i < unknown.length; i += 50) {
          const page = await request('agent-bridge', 'proposal-inbox', {
            section: 'pending',
            ids: unknown.slice(i, i + 50),
          });
          if (!live) return;
          for (const p of page.items) active.add(p.id);
        }
      }
      if (unknown.some((id) => !active.has(id))) {
        setSelected((current) => {
          const next = new Map(current);
          for (const id of unknown) if (!active.has(id)) next.delete(id);
          return next;
        });
      }
    }
    // On a failed read preserve selection and retry with the next poll.
    void validate().catch(() => {});
    return () => {
      live = false;
    };
  }, [feed]);
  return [selected, setSelected] as const;
}

export function ProposalInbox({ onApplied }: { onApplied: (receipt: ProposalReceipt) => void }) {
  const { envelope, proposalFeed, checkProposals, proposalRefreshFailed } = useWorkspace();
  const feed = proposalFeed ?? envelope;
  const count = total(firstPage(feed, 'pending')!);
  const [filter, setFilter] = useState<InboxQuery['filter']>('all');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 220);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useInboxPages(feed, { section: 'pending', filter, search });
  const items = list.page.items;
  const groups = groupRevisions(items);
  const [expanded, setExpanded] = useState(new Set<string>());
  const visible = groups.flatMap(({ item, earlier }) =>
    expanded.has(item.id) ? [item, ...earlier] : [item],
  );
  const [selected, setSelected] = useSelection(feed);
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<ProposalSummary>();
  const [compare, setCompare] = useState<ProposalSummary>();
  const [reject, setReject] = useState<ProposalSummary[]>();
  const trigger = useRef<HTMLElement | null>(null);
  function confirmRejection(rows: ProposalSummary[]) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReject(rows);
  }
  const heading = useRef<HTMLHeadingElement>(null);
  const [focusAfter, setFocusAfter] = useState<number>();
  const { arrivals, markSeen } = useInboxArrival(feed, count);
  const filtering = !!text || filter !== 'all' || !!search;
  const clear = () => {
    setText('');
    setFilter('all');
    setSearch('');
  };
  function select(rows: ProposalSummary[], checked: boolean) {
    const next = new Map(selected);
    for (const p of rows)
      if (checked) next.set(p.id, p);
      else next.delete(p.id);
    if (next.size > 100) {
      setMessage('Select up to 100 proposals at a time.');
      return;
    }
    setMessage('');
    setSelected(next);
  }
  function finish(decided: ProposalSummary[], notice: string) {
    setFocusAfter(
      Math.max(
        0,
        visible.findIndex((p) => decided.some((item) => item.id === p.id)),
      ),
    );
    select(decided, false);
    setMessage(notice);
    setReject(undefined);
    setReview(undefined);
  }
  useEffect(() => {
    if (focusAfter === undefined || list.busy) return;
    const frame = requestAnimationFrame(() => {
      const buttons = document.querySelectorAll<HTMLButtonElement>('[data-review]');
      const target = buttons[Math.min(focusAfter, buttons.length - 1)] ?? heading.current;
      target?.focus();
      setFocusAfter(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusAfter, list.busy, items.length]);
  const actions: Actions = {
    review: setReview,
    compare: setCompare,
    select,
    selected,
  };
  const visibleIds = new Set(visible.map((p) => p.id));
  const hiddenCount = [...selected.keys()].filter((id) => !visibleIds.has(id)).length;
  const selectable = visible.filter((item) => !item.demoSample);
  const scope = selectable.slice(0, 100 - hiddenCount);
  const all = scope.length > 0 && scope.every((p) => selected.has(p.id));
  function closeReview() {
    setReview(undefined);
    if (!review || review.status !== 'pending') return;
    const descendant = groups.find((g) => g.earlier.some((p) => p.id === review.id));
    const targetId = descendant?.item.id;
    requestAnimationFrame(() => {
      if (!document.querySelector('[data-review="' + review.id + '"]')) {
        (
          document.querySelector<HTMLButtonElement>('[data-review="' + targetId + '"]') ??
          heading.current
        )?.focus();
      }
    });
  }
  return (
    <div className="proposal-inbox">
      <ScrollAnchor feed={feed} items={items} />
      <div className="inbox-toolbar">
        <h2 tabIndex={-1} ref={heading}>
          Needs review · {count}
        </h2>
        {count > 0 && (
          <div className="inbox-fields">
            <Input
              type="search"
              aria-label="Search proposals"
              maxLength={120}
              placeholder="Search"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <NativeSelect
              aria-label="Filter proposals"
              value={filter}
              onChange={(e) => setFilter(e.target.value as InboxQuery['filter'])}
            >
              <option value="all">All drafts</option>
              <option value="revisions">Revisions</option>
              <option value="originals">Originals</option>
            </NativeSelect>
          </div>
        )}
      </div>
      {proposalRefreshFailed && (
        <div role="alert">
          Could not refresh proposals.{' '}
          <Button variant="outline" onClick={() => void checkProposals?.()}>
            Retry refresh
          </Button>
        </div>
      )}
      {arrivals > 0 && (
        <div className="inbox-notice" role="status">
          {arrivals} new proposal{arrivals === 1 ? '' : 's'}{' '}
          <Button
            variant="outline"
            onClick={() => {
              clear();
              markSeen();
              heading.current?.focus();
              heading.current?.scrollIntoView({ block: 'center' });
            }}
          >
            Show latest
          </Button>
        </div>
      )}
      {message && (
        <p className="inbox-message" role="status">
          {message}
        </p>
      )}
      {(selectable.length > 0 || selected.size > 0) && (
        <div className="inbox-controls">
          {selectable.length > 0 && (
            <label className="inbox-select">
              <Checkbox
                checked={all}
                disabled={!scope.length}
                onCheckedChange={(v) => select(scope, v === true)}
              />
              {scope.length === selectable.length && selectable.length !== visible.length
                ? `Select my ${scope.length} visible draft${scope.length === 1 ? '' : 's'}`
                : scope.length === selectable.length
                  ? 'Select all ' + selectable.length + ' visible'
                  : scope.length
                    ? 'Select first ' + scope.length + ' of ' + selectable.length + ' visible'
                    : '100 selected across filters'}
            </label>
          )}
          {selected.size > 0 && (
            <>
              <span role="status">{selected.size} selected</span>
              <Button variant="ghost" onClick={() => setSelected(new Map())}>
                Clear selection
              </Button>
              <Button
                variant="destructive"
                onClick={() => confirmRejection([...selected.values()])}
              >
                Reject selected
              </Button>
            </>
          )}
        </div>
      )}
      {filtering && (
        <div className="inbox-controls">
          <span role="status">{list.busy ? 'Searching…' : list.total + ' matching proposals'}</span>
          <Button variant="ghost" onClick={clear}>
            Clear search and filters
          </Button>
        </div>
      )}
      {count === 0 ? (
        <EmptyState title="No proposals awaiting review" icon={<FileCheck2 size={26} />}>
          {envelope.grants.some(
            (grant) =>
              !grant.revoked &&
              Date.parse(grant.expiresAt) > Date.now() &&
              (planningScope(grant) ||
                historicalScope(grant)?.raceMatching?.propose ||
                historicalScope(grant)?.raceHistory?.managePastRaces ||
                historicalScope(grant)?.raceHistory?.raceFeedback?.propose ||
                historicalScope(grant)?.raceHistory?.raceResults?.propose),
          )
            ? 'Ask your agent to propose a training adjustment.'
            : 'Connect an agent with proposal access to suggest training changes.'}
        </EmptyState>
      ) : (
        <div className="agent-pending-proposals">
          {!items.length && !list.busy && !list.error && <p>No matching proposals.</p>}
          {groups.map(({ item, earlier }) => (
            <div key={item.id} className="inbox-group">
              <ProposalRow
                item={item}
                actions={actions}
                latest={!!item.replaces?.length && !filtering}
              />
              {earlier.length > 0 && (
                <>
                  <Button
                    variant="ghost"
                    className="earlier-revisions"
                    aria-expanded={expanded.has(item.id)}
                    onClick={() => {
                      const next = new Set(expanded);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      setExpanded(next);
                    }}
                  >
                    {expanded.has(item.id) ? 'Hide' : 'Show'} {earlier.length} earlier revision
                    {earlier.length === 1 ? '' : 's'}
                  </Button>
                  {expanded.has(item.id) && (
                    <div className="inbox-earlier">
                      {earlier.map((p) => (
                        <ProposalRow key={p.id} item={p} actions={actions} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          <Pages list={list} active />
        </div>
      )}
      <ProposalArchive
        section="expired"
        title="Expired"
        count={feed.proposalInbox?.expired ?? 0}
        feed={feed}
        actions={actions}
      />
      <ProposalArchive
        section="superseded"
        title="Superseded"
        count={feed.proposalInbox?.superseded ?? 0}
        feed={feed}
        actions={actions}
      />
      <ProposalArchive
        section="past"
        title="Past proposals"
        count={total(firstPage(feed, 'past')!)}
        feed={feed}
        actions={actions}
      />
      {review && (
        <ProposalLoader
          key={review.id}
          id={review.id}
          onClose={closeReview}
          onReject={(current) => confirmRejection([current ?? review])}
          onApplied={(receipt) => {
            onApplied(receipt);
            finish([review], '');
          }}
        />
      )}
      {compare && <RevisionComparison item={compare} onClose={() => setCompare(undefined)} />}
      {reject && (
        <RejectSelection
          items={reject}
          restoreFocus={() => {
            const target = trigger.current;
            if (target?.isConnected && !target.matches(':disabled'))
              target.focus({ preventScroll: true });
            else
              (
                document.querySelector<HTMLElement>('.proposal-review-dialog h2') ?? heading.current
              )?.focus();
          }}
          onClose={() => setReject(undefined)}
          onRejected={() =>
            finish(
              reject,
              reject.length +
                ' proposal' +
                (reject.length === 1 ? '' : 's') +
                ' rejected. View in Past proposals.',
            )
          }
        />
      )}
    </div>
  );
}
