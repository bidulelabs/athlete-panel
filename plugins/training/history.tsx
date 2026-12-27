'use client';

import {
  operationContracts,
  responseError,
  type AuditEntry,
  type AuditSummary,
} from '@athlete-panel/contracts';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ErrorMessage,
  HistorySheet,
  dateTimeLabel,
  requestId,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import { ChevronDown, ChevronLeft, ChevronRight, History, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { entityNames, historyFields, historyRecords, recordName } from './history-summary';
import './history.css';

function HistoryEntry({
  entry,
  undone,
  busy,
  onUndo,
}: {
  entry: AuditSummary;
  undone: boolean;
  busy: boolean;
  onUndo: (entry: AuditSummary) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState<AuditEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!expanded || details) return;
    const controller = new AbortController();
    setError(null);
    void (async () => {
      const response = await fetch('/api/plugins/training/history-details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: entry.id }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(responseError(result, 'Could not load change details.'));
      const value = operationContracts.training['history-details'].output.parse(result);
      if (!controller.signal.aborted) setDetails(value);
    })().catch((cause: unknown) => {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Could not load change details.');
    });
    return () => controller.abort();
  }, [expanded, details, entry.id, retry]);
  const { data } = useWorkspace();
  const records = details ? historyRecords(details) : [];
  const units = data.profile?.units ?? 'metric';
  // Include historical plans so deleted or renamed plans still have useful context.
  const plans = [
    ...(details?.changes ?? []).flatMap((change) =>
      change.entity === 'plan' && (change.after ?? change.before)
        ? [change.after ?? change.before!]
        : [],
    ),
    ...data.plans,
  ];
  return (
    <li className="training-history-entry">
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <h3>{entry.title}</h3>
        <div className="training-history-meta">
          <time dateTime={entry.createdAt}>
            {dateTimeLabel(entry.createdAt, data.profile?.timezone)}
          </time>
          <span>
            {entry.affectedCount} {entry.affectedCount === 1 ? 'item' : 'items'}
          </span>
        </div>
        <div className="training-history-actions">
          {entry.affectedCount > 0 && (
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm">
                {expanded ? 'Hide details' : 'View details'}
                <ChevronDown size={15} className="training-history-chevron" />
              </Button>
            </CollapsibleTrigger>
          )}
          {undone ? (
            <Badge className="badge">Undone</Badge>
          ) : entry.undoable === false ? (
            <span className="muted-text">Undo unavailable</span>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onUndo(entry)}>
              <RotateCcw size={14} />
              Undo
            </Button>
          )}
        </div>
        <CollapsibleContent className="training-history-details">
          {!details && !error && <p role="status">Loading change details…</p>}
          {error && (
            <div>
              <ErrorMessage error={error} />
              <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
                Retry details
              </Button>
            </div>
          )}
          {records.map((record) => (
            <section key={`${record.entity}-${record.id}`} className="training-history-record">
              <h4>{recordName(record)}</h4>
              <p className="training-history-record-kind">
                {record.entity === 'health'
                  ? 'Health record'
                  : (entityNames[record.entity] ?? record.entity)}{' '}
                · {!record.before ? 'Added' : !record.after ? 'Deleted' : 'Updated'}
              </p>
              <dl>
                {record.entity === 'workout' &&
                  details?.workoutFileChanges?.includes(record.id) && (
                    <div>
                      <dt>File attachments</dt>
                      <dd>Updated</dd>
                    </div>
                  )}
                {historyFields(record, units, plans).map((field) => (
                  <div key={field.label}>
                    <dt>{field.label}</dt>
                    <dd>
                      {field.before === null || field.after === null ? (
                        'Updated'
                      ) : !record.before ? (
                        field.after
                      ) : !record.after ? (
                        field.before
                      ) : (
                        <>
                          <span className="training-history-before">
                            <span className="training-history-value-label">Before: </span>
                            {field.before}
                          </span>
                          <span>
                            <span className="training-history-value-label">After: </span>
                            {field.after}
                          </span>
                        </>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

type HistoryPage = { entries: AuditSummary[]; hasMore: boolean };

function HistoryPages({
  busy,
  onUndo,
}: {
  busy: boolean;
  onUndo: (entry: AuditSummary, done: () => void) => void;
}) {
  const { envelope, request } = useWorkspace();
  const [pages, setPages] = useState<HistoryPage[]>([]);
  const [restored, setRestored] = useState(new Set<string>());
  const load = useAction();
  const page = pages.at(-1) ?? { entries: envelope.changes, hasMore: envelope.hasOlderChanges };
  const before = page.entries.at(-1)?.id;
  const disabled = busy || load.busy;
  const older = () =>
    load.run(async () => {
      if (!before) return;
      const next = await request('training', 'history-page', { before });
      setPages((current) => [...current, next]);
    });
  return (
    <>
      {(pages.length > 0 || page.hasMore) && (
        <nav className="training-history-pages" aria-label="Change history pages">
          <Button
            variant="outline"
            size="sm"
            aria-label="Newer changes"
            disabled={disabled || !pages.length}
            onClick={() => {
              load.setError(null);
              setPages((current) => current.slice(0, -1));
            }}
          >
            <ChevronLeft size={16} /> Newer
          </Button>
          <span role="status">{load.busy ? 'Loading…' : `Page ${pages.length + 1}`}</span>
          <Button
            variant="outline"
            size="sm"
            aria-label="Older changes"
            disabled={disabled || !page.hasMore}
            onClick={older}
          >
            Older <ChevronRight size={16} />
          </Button>
        </nav>
      )}
      {load.error && <ErrorMessage error={load.error} />}
      {page.entries.length ? (
        <ol className="training-history-list" aria-label="Training change history">
          {page.entries.map((entry) => (
            <HistoryEntry
              key={entry.id}
              entry={entry}
              undone={Boolean(entry.undoneAt) || restored.has(entry.id)}
              busy={disabled}
              onUndo={(item) => onUndo(item, () => setRestored((ids) => new Set(ids).add(item.id)))}
            />
          ))}
        </ol>
      ) : (
        <div className="training-history-empty">
          <h3>{pages.length ? 'No older changes' : 'No changes yet'}</h3>
          {!pages.length && <p>Your training edits will appear here.</p>}
        </div>
      )}
    </>
  );
}

export function TrainingHistory() {
  const { request } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  async function undo(entry: AuditSummary, done: () => void) {
    if (
      await confirm(
        `Undo “${entry.title}”? This restores the entire change. If a later edit conflicts, nothing will be changed.`,
        'Undo change',
      )
    )
      void action.run(
        () => request('training', 'undo', { id: entry.id, idempotencyKey: requestId() }),
        done,
      );
  }
  return (
    <HistorySheet
      title="Recent changes"
      description="Review recent edits across your training."
      className="training-history-sheet"
      onOpen={() => action.setError(null)}
      notice={action.error && <ErrorMessage error={action.error} />}
      trigger={
        <Button variant="outline">
          <History size={16} aria-hidden="true" />
          Recent changes
        </Button>
      }
    >
      <HistoryPages busy={action.busy} onUndo={undo} />
    </HistorySheet>
  );
}
