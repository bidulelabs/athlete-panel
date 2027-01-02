'use client';

import { activityProviderLabel, sportSelectionLabel, type Workout } from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  ReloadableRequestError,
  requestId,
  sportLabel,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import { LoaderCircle, PenLine } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { completionDuration } from './completion-state';
import { todayInTimeZone } from './dates';
import { markCompletedCommand } from './mark-completed';

// The inspector can close, reopen or switch workouts during a request. Only keep
// in-flight IDs across mounts. Receipts and errors belong to the initiating view.
const pending = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}

function savedCompletionText({ completion }: Workout) {
  if (!completion) return '';
  const source =
    completion.source === 'manual' ? 'Manual' : activityProviderLabel(completion.source);
  const measured =
    completion.status === 'skipped'
      ? null
      : completion.durationSeconds == null
        ? 'Duration unknown'
        : completionDuration(completion.durationSeconds);
  return ['Saved', sportLabel(completion.status), measured, source].filter(Boolean).join(' · ');
}

function useCompletionWrite(id: string, inspectorBusy: boolean) {
  const { disconnected, backgroundSave } = useWorkspace();
  const action = useAction();
  const logButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const busy = useSyncExternalStore(
    subscribe,
    () => pending.has(id),
    () => false,
  );
  const saving = busy || action.busy || backgroundSave.busy;
  // A mounted inspector can still open a draft offline. The form waits for reconnection.
  const draftLocked = inspectorBusy || saving || action.error instanceof ReloadableRequestError;
  const writeLocked = draftLocked || disconnected;

  useLayoutEffect(() => {
    if (!restoreFocus.current || saving) return;
    restoreFocus.current = false;
    const active = document.activeElement;
    if (active !== document.body && active?.getAttribute('role') !== 'dialog') return;
    const log = logButton.current;
    const retry =
      action.error &&
      log?.closest('.inspector-completion')?.querySelector<HTMLButtonElement>('button:enabled');
    (retry || log)?.focus({ preventScroll: true });
  }, [saving, action.error]);

  function run(write: () => Promise<void>) {
    if (writeLocked || pending.has(id)) return;
    pending.add(id);
    notify();
    void action.run(async () => {
      try {
        await write();
      } catch (error) {
        if (!(error instanceof ReloadableRequestError)) throw error;
        throw new ReloadableRequestError(
          error.rejectionReason
            ? 'This workout changed. Reload saved data before recording it.'
            : error.message,
          async () => {
            await error.reload();
            restoreFocus.current = true;
            action.setError(null);
          },
          error.rejectionReason,
        );
      } finally {
        restoreFocus.current = true;
        pending.delete(id);
        notify();
      }
    });
  }

  return {
    busy,
    draftLocked,
    writeLocked,
    logButton,
    run,
    error: action.error,
    setError: action.setError,
  };
}

type Receipt = {
  id: string;
  revision: number;
  text: string;
  auditId: string | null;
  firstLog?: boolean;
  sportCorrection?: boolean;
};

export function useInspectorCompletion(workout: Workout, inspectorBusy: boolean) {
  const { data, request, backgroundSave } = useWorkspace();
  const { id, revision } = workout;
  const write = useCompletionWrite(id, inspectorBusy);
  const confirm = useConfirm();
  const [saved, setSaved] = useState<Receipt | null>(null);
  const receipt = saved?.id === id && saved.revision === revision ? saved : null;
  // Reuse the key after a lost response if reloading finds the same workout version.
  const key = useMemo(requestId, [id, revision]);
  const command = markCompletedCommand(
    workout,
    data.plans,
    todayInTimeZone(data.profile?.timezone),
  );

  function onSaved(after: Workout, auditId: string | null) {
    setSaved({
      id: after.id,
      revision: after.revision,
      text: savedCompletionText(after),
      auditId,
      firstLog: !workout.completion,
    });
  }

  function onSportSaved(after: Workout, auditId: string | null) {
    setSaved({
      id: after.id,
      revision: after.revision,
      text: `Sport saved · ${sportSelectionLabel(after)}`,
      auditId,
      sportCorrection: true,
    });
  }

  function complete() {
    if (!command) return;
    write.run(async () => {
      const result = await request('training', 'mutate', {
        commands: [command],
        idempotencyKey: key,
      });
      const change = result.changes.find((item) => item.id === id && item.entity === 'workout');
      if (change?.entity === 'workout' && change.after) onSaved(change.after, result.id);
    });
  }

  async function undo() {
    const auditId = receipt?.auditId;
    if (
      !auditId ||
      !(await confirm(
        receipt.sportCorrection
          ? `Restore the previous sport for “${workout.title}”? Your recorded results will stay the same.`
          : `Undo the last log for “${workout.title}”? This restores the workout and its results before that save.`,
        'Undo change',
      ))
    )
      return;
    write.run(async () => {
      const result = await request('training', 'undo', { id: auditId, idempotencyKey: key }).catch(
        (error: unknown) => {
          // A newer log can invalidate the history entry while this inspector is open.
          if (!(error instanceof Error) || error instanceof ReloadableRequestError) throw error;
          throw new ReloadableRequestError(error.message, backgroundSave.reload);
        },
      );
      const change = result.changes.find((item) => item.id === id && item.entity === 'workout');
      if (change?.entity === 'workout' && change.after)
        setSaved({ id, revision: change.after.revision, text: 'Change undone', auditId: null });
      else setSaved(null);
    });
  }

  function startLog() {
    setSaved(null);
    write.setError(null);
  }
  return {
    busy: write.busy,
    draftLocked: write.draftLocked,
    writeLocked: write.writeLocked,
    preferQuick: workout.sportSubgroup === 'mobility' && !workout.exercises?.length,
    command,
    receipt,
    error: write.error,
    logButton: write.logButton,
    onSaved,
    onSportSaved,
    startLog,
    complete,
    undo,
  };
}

export function InspectorCompletion({
  state,
  strength,
  linked,
  onFeedback,
  completed,
  onLog,
  feedback,
}: {
  state: ReturnType<typeof useInspectorCompletion>;
  strength?: boolean;
  linked?: boolean;
  onFeedback?: () => void;
  completed: boolean;
  onLog: () => void;
  feedback?: Pick<
    ReturnType<typeof import('./session-feedback').useSessionFeedback>,
    'actions' | 'error' | 'dirty' | 'busy'
  >;
}) {
  const { busy, draftLocked, writeLocked, command, receipt, error, logButton } = state;
  const logSecondary = command ? state.preferQuick : !strength && !!feedback?.actions;
  const footer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = footer.current!;
    const inspector = element.closest<HTMLElement>('.inspector');
    if (!inspector) return;
    const measure = () =>
      inspector.style.setProperty('--completion-height', element.offsetHeight + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      inspector.style.removeProperty('--completion-height');
    };
  }, []);
  return (
    <div ref={footer} className="inspector-completion">
      <ErrorMessage error={error} />
      {feedback?.error}
      <div className="completion-feedback">
        <span className="completion-receipt" role="status" aria-atomic="true">
          {busy ? 'Saving…' : receipt?.text}
        </span>
        {receipt?.auditId && (
          <Button variant="link" disabled={writeLocked || feedback?.dirty} onClick={state.undo}>
            Undo
          </Button>
        )}
      </div>
      <div className="completion-actions">
        {command && (
          <Button
            variant={state.preferQuick ? 'default' : 'outline'}
            aria-busy={busy}
            disabled={writeLocked}
            onClick={state.complete}
          >
            {busy && <LoaderCircle className="spin" aria-hidden="true" />}
            Complete as planned
          </Button>
        )}
        {strength && feedback?.actions && (
          <Button variant="outline" onClick={onFeedback}>
            {feedback.dirty ? 'Resume feedback' : 'Feedback'}
          </Button>
        )}
        {(!linked || strength) && (
          <Button
            variant={logSecondary ? 'outline' : 'default'}
            ref={logButton}
            disabled={draftLocked || feedback?.busy}
            onClick={() => {
              state.startLog();
              onLog();
            }}
          >
            {!logSecondary && !completed && <PenLine aria-hidden="true" />}
            {completed
              ? strength && feedback?.actions
                ? 'Edit log'
                : 'Edit completion'
              : 'Log workout'}
          </Button>
        )}
        {!strength && feedback?.actions}
      </div>
    </div>
  );
}
