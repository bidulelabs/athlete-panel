'use client';

import {
  activityProviderLabel,
  type Activity,
  type ActivityProvider,
  type Completion,
  type Workout,
} from '@athlete-panel/contracts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  dateLabel,
  distance,
  ErrorMessage,
  useAction,
} from '@athlete-panel/ui';
import { ChevronDown, ChevronRight, Eye, Link2, Unlink } from 'lucide-react';
import { createContext, useId, type ComponentType, type RefObject } from 'react';
import { completionDuration } from './completion-state';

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

export function LinkedActivityBlock({
  provider,
  automatic,
  onView,
  onUnlink,
  unlinkDisabled,
  unlinkButton,
}: {
  provider: ActivityProvider;
  automatic: boolean;
  onView: () => void;
  onUnlink: () => void;
  unlinkDisabled: boolean;
  unlinkButton: RefObject<HTMLButtonElement | null>;
}) {
  const heading = useId();
  const hint = useId();
  return (
    <section className="inspector-linked-activity" aria-labelledby={heading}>
      <h3 id={heading}>
        <Link2 size={16} aria-hidden="true" />
        {activityProviderLabel(provider)} linked
      </h3>
      {automatic && <p>Linked automatically by day and sport.</p>}
      <div className="inspector-link-buttons">
        <Button variant="outline" onClick={onView}>
          <Eye size={16} /> View imported activity{' '}
          <ChevronRight className="view-chevron" size={16} />
        </Button>
        <Button
          ref={unlinkButton}
          variant="outline"
          className="inspector-unlink"
          disabled={unlinkDisabled}
          aria-describedby={hint}
          onClick={onUnlink}
        >
          <Unlink size={16} /> Unlink activity
        </Button>
      </div>
      <p className="unlink-hint" id={hint}>
        Unlinking returns the workout to Planned.
      </p>
    </section>
  );
}

export function LinkedResults({
  completion,
  activity,
  units,
}: {
  completion: Completion;
  activity?: Activity;
  units?: string;
}) {
  return (
    <>
      <dl className="inspector-details inspector-recorded-values">
        <div>
          <dt>Duration</dt>
          <dd>
            {completion.durationSeconds == null
              ? 'Unavailable'
              : completionDuration(completion.durationSeconds)}
          </dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>
            {completion.distanceMeters == null
              ? 'Unavailable'
              : distance(completion.distanceMeters, units)}
          </dd>
        </div>
      </dl>
      <details className="inspector-measurements">
        <summary>
          More measurements <ChevronDown size={16} />
        </summary>
        <dl className="inspector-details">
          <div>
            <dt>Performed date</dt>
            <dd>{dateLabel(completion.performedDate)}</dd>
          </div>
          <div>
            <dt>Perceived effort</dt>
            <dd>{completion.rpe == null ? 'Unavailable' : `${completion.rpe} / 10`}</dd>
          </div>
          {completion.source === 'garmin' && (
            <>
              <div>
                <dt>Normalized power</dt>
                <dd>
                  {activity?.normalizedPowerWatts == null
                    ? 'Unavailable'
                    : `${activity.normalizedPowerWatts} W`}
                </dd>
              </div>
              <div>
                <dt>Training stress score (TSS)</dt>
                <dd>{activity?.trainingStressScore ?? 'Unavailable'}</dd>
              </div>
              <div>
                <dt>Intensity factor</dt>
                <dd>{activity?.intensityFactor ?? 'Unavailable'}</dd>
              </div>
            </>
          )}
        </dl>
      </details>
    </>
  );
}

export function UnlinkActivityDialog({
  provider,
  automatic,
  exerciseResultsText,
  unlink,
  onClose,
  restoreFocus,
}: {
  provider: ActivityProvider;
  automatic: boolean;
  exerciseResultsText: string;
  unlink: () => Promise<unknown>;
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
            onClick={() => action.run(unlink, onClose)}
          >
            <Unlink size={16} /> {action.busy ? 'Unlinking…' : 'Unlink activity'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
