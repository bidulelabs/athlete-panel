'use client';
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import {
  Button,
  ErrorMessage,
  MarkdownContent,
  ReloadableRequestError,
  Textarea,
  useAction,
  useDraftNavigation,
  useWorkspace,
  useWorkspaceDraft,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import type { Workout } from '@athlete-panel/contracts';
import { useEditReview } from './edit-review';

function initial(workout: Workout) {
  return { workout, rpe: workout.completion?.rpe ?? null, notes: workout.completion?.notes ?? '' };
}

// Keep the reviewed revision outside the responsive panel. A background refresh
// must never silently rebase a note onto a different recording.
export function useSessionFeedback(
  workout: Workout,
  pin: ((workout: Workout | null) => void) | undefined,
  onSaved: (workout: Workout, id: string | null) => void,
) {
  const formId = useId();
  const [editingNote, editNote] = useState(false);
  const action = useAction();
  const { disconnected } = useWorkspace();
  const [draft, setDraft] = useState<ReturnType<typeof initial>>();
  const state = draft ?? initial(workout);
  const base = state.workout;
  const completion = base.completion;
  const dirty = !!draft;
  // The strength dialog can close while the inspector still owns the draft.
  useWorkspaceDraft(dirty);
  useDraftNavigation(() => dirty, action.busy);
  function change(next: typeof state) {
    const original = initial(base);
    const changed = next.rpe !== original.rpe || next.notes !== original.notes;
    setDraft(changed ? next : undefined);
    pin?.(changed ? base : null);
    action.setError(null);
  }
  function reset() {
    editNote(false);
    setDraft(undefined);
    pin?.(null);
    action.setError(null);
  }
  const { submit, review, close } = useEditReview(
    base,
    action,
    reset,
    () => {
      if (!completion) throw new Error('Review the saved workout first.');
      return [
        {
          action: 'workout.complete',
          id: base.id,
          expectedRevision: base.revision,
          values: {
            status: completion.status,
            performedDate: completion.performedDate,
            rpe: state.rpe,
            notes: state.notes,
          },
        },
      ];
    },
    onSaved,
  );
  const available = !!completion && completion.status !== 'skipped';
  return {
    dirty,
    busy: action.busy,
    reviewing: !!review,
    close,
    fields: available && (
      <section className="session-feedback">
        {review}
        <WorkspaceDraftForm activeDraft={false} id={formId} onSubmit={submit} hidden={!!review}>
          {!workout.exercises?.length && <h3>Your feedback</h3>}
          <fieldset disabled={action.busy}>
            <EffortChoices value={state.rpe} onChange={(rpe) => change({ ...state, rpe })} />{' '}
            {completion?.notes && !editingNote ? (
              <div>
                <div className="note-heading">
                  <strong>Personal note</strong>
                  <Button
                    variant="link"
                    type="button"
                    onClick={() => {
                      editNote(true);
                      requestAnimationFrame(() =>
                        document.getElementById(formId + '-notes')?.focus(),
                      );
                    }}
                  >
                    Edit note
                  </Button>
                </div>
                <MarkdownContent className="completion-notes" source={completion.notes} />
              </div>
            ) : (
              <>
                <label htmlFor={formId + '-notes'}>
                  Personal note <span>Optional</span>
                </label>
                <Textarea
                  id={formId + '-notes'}
                  rows={3}
                  maxLength={20000}
                  value={state.notes}
                  onChange={(e) => change({ ...state, notes: e.target.value })}
                  placeholder="How did it feel?"
                />
              </>
            )}
          </fieldset>
        </WorkspaceDraftForm>
      </section>
    ),
    actions: available && !review && (
      <>
        <Button
          form={formId}
          type="submit"
          disabled={
            !dirty || action.busy || disconnected || action.error instanceof ReloadableRequestError
          }
        >
          <Check size={16} />{' '}
          {action.busy ? 'Saving…' : action.error ? 'Retry feedback' : 'Save feedback'}
        </Button>
      </>
    ),
    error: !review && action.error ? <ErrorMessage error={action.error} /> : null,
  };
}

export function EffortChoices({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
}) {
  return (
    <fieldset className="effort-field">
      {' '}
      <legend>
        Session effort · RPE <span>{value == null ? 'Not rated' : value + ' / 10'}</span>
      </legend>
      <div className="effort-choices">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <Button
            type="button"
            key={n}
            variant="outline"
            aria-pressed={n === value}
            aria-label={'Effort ' + n + ' of 10'}
            onClick={() => onChange(n === value ? null : n)}
          >
            {n}
          </Button>
        ))}
      </div>
      <div className="effort-key">
        <span>1 · Very easy</span>
        <span>10 · Maximal</span>
      </div>
    </fieldset>
  );
}
