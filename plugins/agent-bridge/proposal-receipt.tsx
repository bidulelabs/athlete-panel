'use client';
import { useState } from 'react';
import { CalendarDays, CheckCircle2, RotateCcw, X } from 'lucide-react';
import {
  Button,
  calendarAddressForDate,
  ErrorMessage,
  requestId,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import type { ProposalReceipt } from './proposal-dialog';

export function AppliedProposal({
  receipt,
  onDismiss,
  onReview,
}: {
  receipt: ProposalReceipt;
  onDismiss: () => void;
  onReview: (id: string) => void;
}) {
  const { request, navigate } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const [undone, setUndone] = useState(false);
  return (
    <section className="proposal-receipt" aria-label="Proposal result">
      <div className="proposal-receipt-heading">
        <CheckCircle2 size={20} aria-hidden="true" />
        <div role="status">
          <strong>{undone ? 'Proposal undone' : 'Proposal applied'}</strong>
          <p>
            {undone
              ? 'All changes in this proposal were undone.'
              : `Saved ${receipt.count} change${receipt.count === 1 ? '' : 's'}: ${receipt.summary}.${receipt.deletedFiles ? ' Permanently deleted ' + receipt.deletedFiles + ' file' + (receipt.deletedFiles === 1 ? '' : 's') + '. This proposal cannot be undone.' : receipt.undoable ? '' : ' Remove a past effort from the Course tab of its race.'}`}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Dismiss proposal result"
          onClick={onDismiss}
        >
          <X size={18} />
        </Button>
      </div>
      <ErrorMessage error={action.error} />
      <div className="proposal-receipt-actions">
        {receipt.proposalId && (
          <Button variant="outline" onClick={() => onReview(receipt.proposalId!)}>
            View race decisions
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() =>
            navigate(receipt.from ? calendarAddressForDate(receipt.from) : '/calendar')
          }
        >
          <CalendarDays size={16} />
          Open calendar
        </Button>
        {!undone && receipt.undoable && (
          <Button
            variant="ghost"
            disabled={action.busy}
            onClick={async () => {
              if (
                await confirm(
                  'Undo this entire proposal? Undo will be refused if affected records have changed since.',
                )
              )
                void action.run(
                  () =>
                    request('agent-bridge', 'undo', {
                      id: receipt.id,
                      idempotencyKey: requestId(),
                    }),
                  () => setUndone(true),
                );
            }}
          >
            <RotateCcw size={16} />
            {action.busy ? 'Undoing…' : 'Undo proposal'}
          </Button>
        )}
      </div>
    </section>
  );
}
