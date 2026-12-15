'use client';
import { useEffect, useState } from 'react';
import { type CoachingHistoryRow, coachingDecisionLabels } from '@athlete-panel/contracts';
import { Button, ErrorMessage, useAction, useWorkspace, dateTimeLabel } from '@athlete-panel/ui';

export function CoachingHistory() {
  const { request, envelope, publicDemo } = useWorkspace();
  const enabled = envelope.plugins.some((p) => p.id === 'agent-bridge' && p.enabled);
  const [items, setItems] = useState<CoachingHistoryRow[]>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const action = useAction();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void request('agent-bridge', 'coaching-history', {})
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch(() => {
        if (active) setError('Could not load coaching history.');
      });
    return () => {
      active = false;
    };
  }, [request, enabled, attempt]);
  if (!enabled) return null;
  return (
    <section className="coaching-history" aria-label="Coaching history">
      <h2>Coaching history</h2>
      <p>
        Assistants with permission can see the last ten visible decisions.{' '}
        {publicDemo
          ? 'Coaching history is shared and read-only in the demo. You can review your own proposals in Agent workspace.'
          : 'Hiding a decision excludes it from future reads. It stays in the original proposal.'}
      </p>
      <ErrorMessage error={error ?? action.error} />
      {error ? (
        <Button
          variant="outline"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </Button>
      ) : !items ? (
        <p role="status">Loading…</p>
      ) : !items.length ? (
        <p>No coaching decisions yet.</p>
      ) : (
        items.map((row) => (
          <details key={row.proposalId}>
            <summary>
              {dateTimeLabel(row.appliedAt)} · {row.decision.objective} ·{' '}
              {row.undone ? 'Undone' : row.hidden ? 'Hidden' : 'Visible'}
            </summary>
            {(Object.keys(coachingDecisionLabels) as (keyof typeof coachingDecisionLabels)[]).map(
              (key) =>
                row.decision[key] && (
                  <p key={key}>
                    <strong>{coachingDecisionLabels[key]}</strong> · {row.decision[key]}
                  </p>
                ),
            )}
            {!publicDemo && <a href={`/agent?proposal=${row.proposalId}`}>View proposal</a>}
            {!row.undone && (
              <Button
                type="button"
                variant="outline"
                disabled={action.busy || publicDemo}
                onClick={() =>
                  void action.run(
                    () =>
                      request('agent-bridge', 'decision-visibility', {
                        proposalId: row.proposalId,
                        hidden: !row.hidden,
                      }),
                    () =>
                      setItems((rows) =>
                        rows?.map((i) =>
                          i.proposalId === row.proposalId ? { ...i, hidden: !i.hidden } : i,
                        ),
                      ),
                  )
                }
              >
                {row.hidden ? 'Share again' : 'Hide from assistants'}
              </Button>
            )}
          </details>
        ))
      )}
    </section>
  );
}
