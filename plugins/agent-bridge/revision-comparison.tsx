'use client';
import { useEffect, useState } from 'react';
import { Button, Modal, NativeSelect, dateTimeLabel, useWorkspace } from '@athlete-panel/ui';
import type { ProposalDetails, ProposalSummary } from '@athlete-panel/contracts';
import { compareRevisions, inboxTitle } from './inbox-model';
import { proposalRows } from './proposal-diff';
import { namesById } from './proposal-weeks';

function Comparison({
  previous,
  current,
}: {
  previous: ProposalDetails;
  current: ProposalDetails;
}) {
  const { data } = useWorkspace();
  const changes = compareRevisions(previous, current);
  const mixed = !!previous.raceImport !== !!current.raceImport;
  const names = namesById(data, [...previous.changes, ...current.changes]);
  const [limit, setLimit] = useState(30);
  return (
    <>
      {[previous, current].map((p, i) => (
        <section key={p.id}>
          <h3>
            {i ? 'This revision' : 'Previous'} · {inboxTitle(p)}
          </h3>
          <p>
            {p.raceImport
              ? p.raceImport.rows.length +
                (p.raceImport.rows.length === 1 ? ' race row' : ' race rows')
              : (p.reviewActions?.length ?? p.changes.length) + ' changes'}{' '}
            · {dateTimeLabel(p.createdAt)}
          </p>
          <p>{p.summary}</p>
        </section>
      ))}
      <h3>
        {mixed
          ? 'Individual edits and grouped races'
          : changes.length
            ? 'Differences · ' + changes.length
            : 'Same proposed edits'}
      </h3>
      <p>
        {mixed
          ? 'These formats are shown separately. Review the submitted changes in each proposal.'
          : current.raceImport
            ? 'Submitted race rows are matched by race or draft reference. Open the receipt for owner decisions.'
            : 'Items are matched by record ID. An omitted edit is absent from this revision.'}
      </p>
      {changes.slice(0, limit).map(({ before, after, label, fields, values: raceValues }, i) => {
        const change = after ?? before!;
        const values =
          raceValues ??
          proposalRows(
            before && after
              ? { ...after, before: before.after, beforeEffectiveDate: before.afterEffectiveDate }
              : change,
            data.profile?.units,
            names,
          );
        return (
          <details key={i}>
            <summary>{label}</summary>
            {values.length ? (
              values.map((row, j) => (
                <div className="revision-values" key={j}>
                  <strong>{row.field}</strong>
                  <span>
                    {mixed && raceValues ? (
                      current.raceImport ? (
                        row.after
                      ) : (
                        row.before
                      )
                    ) : (
                      <>
                        {row.before} → {row.after}
                      </>
                    )}
                  </span>
                </div>
              ))
            ) : (
              <p>{fields.join(', ') || 'The starting record changed.'}</p>
            )}
          </details>
        );
      })}
      {changes.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + 30)}>
          Show more differences
        </Button>
      )}
    </>
  );
}

export function RevisionComparison({
  item,
  onClose,
}: {
  item: ProposalSummary;
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  const [parent, setParent] = useState(item.replaces![0]!);
  const [pair, setPair] = useState<ProposalDetails[]>([]);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setPair([]);
    setError(false);
    void Promise.all(
      [parent, item.id].map((id) => request('agent-bridge', 'details', { id })),
    ).then(
      (result) => {
        if (active) setPair(result);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [request, item.id, parent, attempt]);
  return (
    <Modal title="Compare with previous" open onClose={onClose} focusHeading wide>
      <div className="dialog-body revision-comparison">
        {item.replaces!.length > 1 && (
          <NativeSelect
            aria-label="Previous proposal"
            value={parent}
            onChange={(e) => setParent(e.target.value)}
          >
            {item.replaces!.map((id, i) => (
              <option key={id} value={id}>
                Previous proposal {i + 1} · {id.slice(0, 8)}
              </option>
            ))}
          </NativeSelect>
        )}
        {error ? (
          <div role="alert">
            Could not load both proposals.{' '}
            <Button variant="outline" onClick={() => setAttempt(attempt + 1)}>
              Retry comparison
            </Button>
          </div>
        ) : pair[0]?.id === parent && pair[1] ? (
          <Comparison key={parent} previous={pair[0]} current={pair[1]} />
        ) : (
          <p role="status">Loading revisions…</p>
        )}
      </div>
    </Modal>
  );
}
