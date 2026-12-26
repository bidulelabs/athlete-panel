'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, ErrorMessage, useAction, useWorkspace, requestId } from '@athlete-panel/ui';
import {
  raceImportLimits,
  type ImportProjection,
  type ImportView,
  type ProposalDetails,
  type ImportChoice,
} from '@athlete-panel/contracts';
import {
  ImportRow,
  canSelect,
  ready,
  emptyChoice,
  keeping,
  noRecordingChange,
  type Choice,
} from './import-row';
import { RejectSelection } from './rejection';
import { ProposalFooter, useProposalApply } from './proposal-apply';
import type { ProposalReceipt } from './proposal-dialog';

const groups = {
  new: 'New',
  matched: 'Matched',
  attention: 'Needs attention',
  skipped: 'Skipped',
  unchanged: 'Unchanged',
};
const order = (row: ImportView) => Object.keys(groups).indexOf(row.group);
const number = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's');
const sorted = (rows: ImportView[]) => [...rows].sort((a, b) => order(a) - order(b));
type Choices = Record<string, Choice>;
function initial(rows: ImportView[], prior?: ImportProjection, selected?: Choices): Choices {
  return Object.fromEntries(
    rows.map((row) => {
      const ref = row.request.ref;
      const before = prior?.rows.find((r) => r.request.ref === ref);
      const choice = selected?.[ref];
      if (!choice || !canSelect(row))
        return [ref, { ...emptyChoice(row), included: !selected && ready(row) }];
      if (JSON.stringify(before) === JSON.stringify(row)) return [ref, choice];
      return [
        ref,
        {
          ...emptyChoice(row),
          included: choice.included,
          keepFields: choice.keepFields.filter((k) => row.changed.includes(k)),
        },
      ];
    }),
  );
}
function selections(rows: ImportView[], choices: Choices) {
  const selected: ImportChoice[] = [];
  const counts = { selected: 0, creations: 0, links: 0, downloads: 0, results: 0 };
  const missing: string[] = [];
  for (const row of rows) {
    const c = choices[row.request.ref];
    if (!c?.included) continue;
    const { included: _, ...choice } = c;
    selected.push(choice);
    const link = !noRecordingChange(c, row);
    const result = !keeping(c, row);
    const create = !!row.request.create;
    if (
      (row.identity === 'confirm' && !choice.confirmIdentity) ||
      (result && !choice.confirmFacts) ||
      row.conflicts.some(
        (k) => !choice.keepFields.includes(k) && !choice.replaceFields.includes(k),
      ) ||
      (!link && !create && !result)
    )
      missing.push(row.request.ref);
    counts.creations += Number(create);
    counts.links += Number(link);
    counts.results += Number(result);
    counts.downloads += Number(
      c.includeTrack && (row.track === 'download' || row.track === 'attempt'),
    );
  }
  counts.selected = selected.length;
  return { selected, counts, missing };
}

export function ImportDialog({
  proposal,
  onDecision,
  onClose,
  onApplied,
  onReject,
}: {
  proposal: ProposalDetails;
  onDecision: (saved: ProposalDetails) => void;
  onClose: () => void;
  onApplied: (receipt: ProposalReceipt) => void;
  onReject?: () => void;
}) {
  const { request, envelope } = useWorkspace();
  const raceAnalysisEnabled = envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled);
  const action = useAction();
  const apply = useProposalApply();
  const pending = proposal.status === 'pending';
  const { id, digest } = proposal;
  const [current, setCurrent] = useState<ImportProjection | undefined>(
    pending ? undefined : proposal.raceImport,
  );
  const [choices, setChoices] = useState<Choices>({});
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string>();
  const [reject, setReject] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(pending);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<ImportProjection>();
  const body = useRef<HTMLDivElement>(null);
  const versionKey = useRef('');
  const prior = useRef<ImportProjection | undefined>(undefined);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    setLoading(true);
    setError('');
    setPreview(undefined);
    void request('agent-bridge', 'import-inspect', { id, digest })
      .then((data) => {
        if (!active) return;
        const previous = prior.current;
        setChoices((existing) => initial(data.rows, previous, previous ? existing : undefined));
        prior.current = data;
        setCurrent(data);
        if (!previous) setOpen(sorted(data.rows).find(ready)?.request.ref);
        else setNotice('Evidence refreshed. Check any changed rows, then preview again.');
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pending, id, digest, retry, request]);
  const data = preview ?? current;
  const busy = action.busy || loading;
  const readOnly = !pending || !!preview;
  const rows = sorted(data?.rows ?? []);
  const { page: size } = raceImportLimits;
  const pages = Math.ceil(rows.length / size);
  const shown = rows.slice(page * size, (page + 1) * size);
  const choice = selections(rows, choices);
  const counts =
    !pending && proposal.status !== 'applied'
      ? { selected: 0, links: 0, creations: 0, downloads: 0, results: 0 }
      : readOnly && data
        ? data.counts
        : choice.counts;
  const attention = rows.filter(
    (r) => r.group === 'attention' && !(readOnly ? r.chosen : choices[r.request.ref]?.included),
  ).length;
  const refresh = () => {
    setLoading(true);
    action.setError(null);
    setNotice('');
    setRetry((v) => v + 1);
  };
  // Move focus with the rendered page. A callback in the next animation frame
  // can steal the user's next keystroke on a fast page change.
  const [focus, requestFocus] = useState<{ field?: string }>();
  useLayoutEffect(() => {
    const region = body.current;
    if (!focus || !region) return;
    if (focus.field) {
      const row = region.querySelector('#row-' + focus.field);
      const target =
        row?.querySelector<HTMLElement>('[data-unanswered]') ??
        row?.querySelector<HTMLElement>('summary');
      if (target) {
        target.focus();
        return;
      }
    }
    region.focus({ preventScroll: true });
    region.scrollTo(0, 0);
  }, [focus]);
  const move = (next: number, ref?: string, answer = false) => {
    setPage(next);
    setOpen(ref);
    requestFocus({ field: answer ? ref : undefined });
  };
  const submit = () => {
    if (!current || busy) return;
    const input = { id, digest, contextDigest: current.contextDigest, selected: choice.selected };
    void action.run(async () => {
      setNotice('');
      try {
        if (!preview?.version) {
          const validated = await request('agent-bridge', 'import-preview', input);
          versionKey.current = requestId();
          setPreview(validated);
          move(0, sorted(validated.rows).find((r) => r.chosen)?.request.ref);
        } else {
          const saved = await apply.request('agent-bridge', 'import-apply', {
            ...input,
            version: preview.version,
            idempotencyKey: versionKey.current,
          });
          onApplied({
            id: saved.id,
            summary: number(saved.receipt.counts.selected, 'race'),
            undoable: true,
            count: counts.creations + counts.links + counts.results,
            proposalId: id,
          });
          onClose();
        }
      } catch (reason) {
        if (preview && apply.recover(reason)) return;
        setPreview(undefined);
        setNotice(
          'Your selection is still here. Refresh the evidence or edit it and preview again.',
        );
        move(0);
        throw reason;
      }
    });
  };
  const bulk = (include: boolean) => {
    const next = { ...choices };
    for (const row of rows) {
      if (include && !ready(row)) continue;
      const ref = row.request.ref;
      next[ref] = {
        ...next[ref]!,
        included: include,
        ...(!include && { confirmFacts: false, confirmIdentity: false, includeTrack: false }),
      };
    }
    setChoices(next);
  };
  if (!data)
    return (
      <div className="dialog-body">
        {loading && <p role="status">Checking race evidence…</p>}
        {error && (
          <>
            <ErrorMessage error={error} />
            <Button onClick={refresh}>Retry review</Button>
          </>
        )}
      </div>
    );
  return (
    <>
      {reject && (
        <RejectSelection
          items={[
            { ...proposal, affectedCount: rows.length, dateBounds: { from: null, to: null } },
          ]}
          onClose={() => setReject(false)}
          onRejected={onClose}
          restoreFocus={() =>
            document.querySelector<HTMLButtonElement>('.proposal-reject')?.focus()
          }
        />
      )}
      <div
        ref={body}
        className="dialog-body proposal-review-body import-review"
        role="region"
        aria-label="Race import"
        tabIndex={0}
      >
        <h3>
          {!pending
            ? proposal.undoneAt
              ? 'Import undone'
              : 'Race import · ' + proposal.status
            : preview
              ? 'Confirm ' + number(counts.selected, 'selected race')
              : (proposal.title ?? 'Choose races to import')}
        </h3>
        <p>
          {preview
            ? 'Only these changes will be saved. Editing the selection requires another preview.'
            : proposal.summary}
        </p>
        {pending && (
          <p role="status">
            {counts.selected} of {rows.length} selected · {attention}{' '}
            {attention === 1 ? 'needs' : 'need'} attention
          </p>
        )}
        {!pending && proposal.status !== 'applied' && (
          <p>No changes were saved. Request a fresh proposal to continue.</p>
        )}
        {data.refreshed && pending && (
          <p role="status">
            Evidence changed since submission. Review current recordings and results.
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        <ErrorMessage error={error || action.error} />
        {(error || action.error) && (
          <Button disabled={busy} onClick={refresh}>
            Refresh evidence
          </Button>
        )}
        <div className="import-counts" aria-label="Whole import">
          <strong>{number(counts.creations, 'new race')}</strong>
          <strong>{number(counts.links, 'recording link')}</strong>
          <strong>{number(counts.downloads, 'download')}</strong>
          <strong>{number(counts.results, 'result')}</strong>
        </div>
        {pending && !!counts.downloads && (
          <p>
            After approval, Garmin will send the selected originals. GPS and available measurements
            stay on your server.
          </p>
        )}
        {pending && !!proposal.predecessors?.length && (
          <p>
            Approval supersedes up to {proposal.predecessors.length} earlier proposals, including
            their excluded rows.
          </p>
        )}
        {!readOnly && (
          <div className="import-actions">
            <Button disabled={busy} variant="outline" onClick={() => bulk(true)}>
              Select ready races{pages > 1 ? ' on all pages' : ''}
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => bulk(false)}>
              Clear selection
            </Button>
            {pages > 1 && (
              <p className="import-note">
                Counts and actions include every page. Official facts need individual confirmation.
              </p>
            )}
          </div>
        )}
        {!readOnly && !counts.selected && (
          <p role="status">No races selected. Include at least one change to preview.</p>
        )}
        {pages > 1 && (
          <div className="import-actions" aria-label="Review pages">
            <Button variant="outline" disabled={!page || busy} onClick={() => move(page - 1)}>
              Previous
            </Button>
            <span>
              Page {page + 1} of {pages}
            </span>
            <Button
              variant="outline"
              disabled={page + 1 === pages || busy}
              onClick={() => move(page + 1)}
            >
              Next
            </Button>
          </div>
        )}
        <div inert={busy}>
          {shown.map((r, i) => {
            const ref = r.request.ref;
            const change = (patch: Partial<Choice>) => {
              setChoices((existing) => ({
                ...existing,
                [ref]: {
                  ...existing[ref]!,
                  ...patch,
                  ...(patch.included === false && {
                    confirmFacts: false,
                    confirmIdentity: false,
                    includeTrack: false,
                  }),
                },
              }));
              if (patch.included) setOpen(ref);
            };
            return (
              <div key={ref} id={'row-' + ref}>
                {shown[i - 1]?.group !== r.group && (
                  <h4>
                    {groups[r.group]} · {shown.filter((v) => v.group === r.group).length}
                    {pages > 1 ? ' on this page' : ''}
                  </h4>
                )}
                <ImportRow
                  raceAnalysisEnabled={raceAnalysisEnabled}
                  row={r}
                  choice={
                    readOnly
                      ? { ...(r.chosen ?? emptyChoice(r)), included: !!r.chosen }
                      : choices[ref]!
                  }
                  readOnly={readOnly}
                  update={change}
                  open={open === ref}
                  undone={!!proposal.undoneAt}
                  onToggle={() => setOpen(open === ref ? undefined : ref)}
                />
              </div>
            );
          })}
        </div>
        {data.windows.length > 1 && (
          <p className="import-note">
            Checked {data.windows.length} complete matching windows. Approval saves the selected set
            together.
          </p>
        )}
      </div>
      <ProposalFooter
        proposal={proposal}
        onDecision={onDecision}
        uncertain={apply.uncertain}
        onReview={() => {
          apply.reviewAgain();
          refresh();
        }}
        applying={!!preview && action.busy}
        downloads={counts.downloads > 0}
      >
        {pending && !preview && !!choice.missing.length && (
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() => {
              const ref = choice.missing[0]!;
              move(Math.floor(rows.findIndex((r) => r.request.ref === ref) / size), ref, true);
            }}
          >
            Check {number(choice.missing.length, 'selected race')}
          </Button>
        )}
        <div className="dialog-actions">
          {pending ? (
            <>
              <Button
                className="button proposal-reject"
                variant="ghost"
                disabled={busy}
                onClick={onReject ?? (() => setReject(true))}
              >
                Reject proposal
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={
                  preview
                    ? () => {
                        setPreview(undefined);
                        move(0);
                      }
                    : onClose
                }
              >
                {preview ? 'Edit selection' : 'Review later'}
              </Button>
              <Button
                className="button primary"
                disabled={busy || !!error || !counts.selected || !!choice.missing.length}
                onClick={submit}
              >
                {busy
                  ? preview
                    ? 'Applying…'
                    : 'Checking races…'
                  : preview
                    ? 'Approve selected changes'
                    : 'Preview selected changes'}
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>Close</Button>
          )}
        </div>
      </ProposalFooter>
    </>
  );
}
