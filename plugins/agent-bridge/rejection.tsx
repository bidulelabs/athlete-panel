'use client';
import { useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  ErrorMessage,
  dateTimeLabel,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import type { ProposalSummary } from '@athlete-panel/contracts';
import { inboxDates, inboxTitle } from './inbox-model';

export function RejectSelection({
  items,
  onClose,
  onRejected,
  restoreFocus,
}: {
  restoreFocus: () => void;
  items: ProposalSummary[];
  onClose: () => void;
  onRejected: () => void;
}) {
  const { request } = useWorkspace();
  const readOnly = items.some((item) => item.demoSample);
  const [key] = useState(requestId);
  const action = useAction();
  const submitting = useRef(false);
  const completed = useRef(false);
  async function confirm() {
    if (readOnly || submitting.current) return;
    submitting.current = true;
    try {
      await action.run(
        () =>
          request('agent-bridge', 'reject-proposals', {
            ids: items.map((p) => p.id),
            idempotencyKey: key,
          }),
        () => {
          completed.current = true;
          onRejected();
        },
      );
    } finally {
      submitting.current = false;
    }
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !action.busy) onClose();
      }}
    >
      <AlertDialogContent
        className="ui-confirm inbox-confirm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!completed.current) restoreFocus();
        }}
        onKeyDownCapture={(event) => {
          // The review dialog underneath may still own the document-level
          // handler during the first frame after opening this confirmation.
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!submitting.current && !action.busy) onClose();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (action.busy) event.preventDefault();
        }}
      >
        <AlertDialogTitle>
          Reject {items.length} proposal{items.length === 1 ? '' : 's'}?
        </AlertDialogTitle>
        <AlertDialogDescription>
          These proposals will move to Past proposals. You can still read them. Rejection cannot be
          undone.
        </AlertDialogDescription>
        <ul tabIndex={0} aria-label="Proposals to reject">
          {items.map((p) => (
            <li key={p.id}>
              <strong>{inboxTitle(p)}</strong>
              <p>
                {inboxDates(p)} · {p.affectedCount} change{p.affectedCount === 1 ? '' : 's'}
              </p>
              <p>
                {dateTimeLabel(p.createdAt)} · {p.id.slice(0, 8)}
              </p>
            </li>
          ))}
        </ul>
        <ErrorMessage error={action.error} />
        <div className="ui-confirm-actions">
          <AlertDialogCancel disabled={action.busy}>Cancel</AlertDialogCancel>
          <Button
            variant="danger"
            disabled={action.busy || readOnly}
            onClick={() => void confirm()}
          >
            {action.busy ? 'Rejecting…' : 'Confirm rejection'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
