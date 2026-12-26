'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, ReloadableRequestError, useWorkspace } from '@athlete-panel/ui';
import type { ProposalDetails } from '@athlete-panel/contracts';

// A batch may have to wait for multiple originals and revalidate each time.
const applyTimeoutMs = 120_000;

export function useProposalApply() {
  const { requestWithTimeout } = useWorkspace();
  const request = useMemo(() => requestWithTimeout(applyTimeoutMs), [requestWithTimeout]);
  const [uncertain, setUncertain] = useState(false);
  return {
    request,
    uncertain,
    recover(error: unknown) {
      if (!(error instanceof ReloadableRequestError) || error.rejectionReason) return false;
      setUncertain(true);
      return true;
    },
    reviewAgain: () => setUncertain(false),
  };
}

type RecoveryProps = {
  proposal: ProposalDetails;
  onDecision: (saved: ProposalDetails) => void;
  onReview: () => void;
};

export function ProposalFooter({
  children,
  uncertain,
  applying,
  downloads,
  ...recovery
}: RecoveryProps & {
  children: ReactNode;
  uncertain: boolean;
  applying: boolean;
  downloads: boolean;
}) {
  if (uncertain) return <ApplyRecovery {...recovery} />;
  return (
    <div
      className={
        recovery.proposal.raceImport
          ? 'proposal-review-footer import-footer'
          : 'proposal-review-footer'
      }
    >
      {applying && (
        <p role="status" className="proposal-review-state">
          {downloads
            ? 'Applying changes. Garmin downloads can take several minutes. Keep this review open.'
            : 'Applying changes. Keep this review open while the server saves them.'}
        </p>
      )}
      {children}
    </div>
  );
}

function ApplyRecovery({ proposal, onDecision, onReview }: RecoveryProps) {
  const { request, refresh, proposalFeed } = useWorkspace();
  const [status, setStatus] = useState<'checking' | 'pending' | 'unknown'>('checking');
  const [retry, setRetry] = useState(0);
  const { id, digest } = proposal;
  useEffect(() => {
    let active = true;
    // The inbox can be filtered, paged or older than the write. Use its polls
    // only as a signal to check again if the first read raced the commit.
    setStatus('checking');
    void request('agent-bridge', 'details', { id })
      .then((saved) => {
        if (!active) return;
        if (saved.id !== id || saved.digest !== digest) setStatus('unknown');
        else if (saved.status === 'pending') setStatus('pending');
        else {
          onDecision(saved);
          void refresh();
        }
      })
      .catch(() => {
        if (active) setStatus('unknown');
      });
    return () => {
      active = false;
    };
  }, [id, digest, onDecision, request, refresh, proposalFeed, retry]);

  return (
    <div className="proposal-review-footer">
      <p role="status">
        {status === 'checking'
          ? 'Checking the saved proposal…'
          : status === 'pending'
            ? 'This proposal is still pending. The server may still be working. Reload to check again before retrying.'
            : 'Could not confirm whether this proposal was applied. Reload to check its saved status.'}
      </p>
      <div className="dialog-actions">
        {status === 'pending' && (
          <Button variant="outline" onClick={onReview}>
            Review again
          </Button>
        )}
        <Button disabled={status === 'checking'} onClick={() => setRetry((v) => v + 1)}>
          Reload saved data
        </Button>
      </div>
    </div>
  );
}
