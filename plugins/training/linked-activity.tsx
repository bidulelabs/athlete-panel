'use client';

import {
  activityProviderLabel,
  type Activity,
  type ActivityProvider,
  type Workout,
} from '@athlete-panel/contracts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  ErrorMessage,
  useAction,
} from '@athlete-panel/ui';
import { Unlink } from 'lucide-react';
import { createContext, type ComponentType } from 'react';

export const WorkoutActivityDialogContext = createContext<
  ComponentType<{
    activity: Activity;
    linkedWorkout: Workout;
    closeText: string;
    onClose: () => void;
  }>
>(() => {
  throw new Error('Viewing an imported activity requires WorkoutActivityDialogProvider.');
});

export function UnlinkActivityDialog({
  provider,
  automatic,
  exerciseResultsText,
  unlink,
  onUnlinked,
  onClose,
  restoreFocus,
}: {
  provider: ActivityProvider;
  automatic: boolean;
  exerciseResultsText: string;
  unlink: () => Promise<unknown>;
  onUnlinked: () => void;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const action = useAction();
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !action.busy) onClose();
      }}
    >
      <AlertDialogContent
        className="ui-confirm inspector-unlink-confirm"
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!action.busy) onClose();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <AlertDialogTitle>Unlink {activityProviderLabel(provider)} activity?</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="unlink-consequences">
            <p>
              This workout will return to <strong>Planned</strong>. Its logged results
              {exerciseResultsText}, effort, reason and notes will be cleared. The imported{' '}
              {activityProviderLabel(provider)} activity will be kept.
            </p>
            {automatic && (
              <p className="unlink-recovery">
                <strong>To restore a previous manual log</strong> Open Training plans → Recent
                changes and choose Undo on the automatic link first. Later edits can prevent Undo.
              </p>
            )}
          </div>
        </AlertDialogDescription>
        <ErrorMessage error={action.error} />
        <div className="ui-confirm-actions">
          <AlertDialogCancel disabled={action.busy}>Keep linked</AlertDialogCancel>
          <Button
            variant="danger"
            disabled={action.busy}
            onClick={() =>
              action.run(unlink, () => {
                onUnlinked();
                onClose();
              })
            }
          >
            <Unlink size={16} /> {action.busy ? 'Unlinking…' : 'Unlink activity'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
