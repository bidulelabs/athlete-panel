'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { Button, ReloadableRequestError, useWorkspace } from '@athlete-panel/ui';
import {
  operationContracts,
  type ImportProjection,
  type OperationInput,
  type ProposalDetails,
} from '@athlete-panel/contracts';

// A batch may have to wait for multiple originals and revalidate each time.
const applyTimeoutMs = 120_000;
type Apply = OperationInput<'agent-bridge', 'apply'>;
type ImportApply = OperationInput<'agent-bridge', 'import-apply'>;

export function useProposalApply() {
  const { requestWithTimeout } = useWorkspace();
  const request = useMemo(() => requestWithTimeout(applyTimeoutMs), [requestWithTimeout]);
  const [uncertain, setUncertain] = useState(false);

  async function checked<T extends { proposalId: string; receipt?: ImportProjection }>(
    input: Apply | ImportApply,
    response: Promise<T>,
  ) {
    try {
      const saved = await response;
      // Only a matching receipt can supply a change ID for Undo.
      if (
        saved.proposalId === input.id &&
        (!('version' in input) || saved.receipt?.version === input.version)
      )
        return saved;
    } catch (error) {
      const unanswered = error instanceof ReloadableRequestError && !error.rejectionReason;
      // The requester validates both sides. Invalid input never reached the server.
      const operation = 'version' in input ? 'import-apply' : 'apply';
      const invalidReceipt =
        error instanceof z.ZodError &&
        operationContracts['agent-bridge'][operation].input.safeParse(input).success;
      if (!unanswered && !invalidReceipt) throw error;
    }
    setUncertain(true);
    return null;
  }

  return {
    submit: (input: Apply) => checked(input, request('agent-bridge', 'apply', input)),
    submitImport: (input: ImportApply) =>
      checked(input, request('agent-bridge', 'import-apply', input)),
    uncertain,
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
