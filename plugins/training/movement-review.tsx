import { useState } from 'react';
import { Button, Field, Textarea, Modal } from '@athlete-panel/ui';
import { movementResults } from './movement-list';
import { recordedSetsText, weightUsedText } from './strength-loads';

export function MovementReview({
  check,
  rows,
  imperial,
  locate,
}: {
  check: () => boolean | undefined;
  rows: ReturnType<typeof movementResults>;
  imperial: boolean;
  locate: (index: number) => void;
}) {
  return (
    <details
      className="session-disclosure"
      onToggle={(e) => {
        if (e.currentTarget.open) check();
      }}
    >
      <summary>Check individual sets</summary>
      {rows.map(({ label, current, id, load, edited }, i) => (
        <Button type="button" variant="ghost" key={id} onClick={() => locate(i)}>
          <strong>{label}</strong>
          <small>
            {current
              ? recordedSetsText(current, imperial) +
                (!current.details && load ? ' · ' + weightUsedText(load, imperial) : '')
              : !edited && load
                ? weightUsedText(load, imperial)
                : 'No sets'}
          </small>
        </Button>
      ))}
    </details>
  );
}

export function MovementNote({
  initial,
  name,
  close,
  append,
}: {
  name: string;
  initial?: string;
  close: () => void;
  append: (line: string) => boolean;
}) {
  const [text, change] = useState(initial ?? '');
  const [error, setError] = useState(false);
  const [skipped, skip] = useState(false);
  return (
    <Modal
      open
      onClose={close}
      className="session-note-dialog"
      guardClose
      hasUnsavedChanges={() => text !== (initial ?? '') || skipped}
      title={initial === undefined ? 'Add to session notes' : 'Edit session note'}
      description={name}
    >
      <form
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (initial !== undefined) {
            if (append(text)) close();
            else setError(true);
            return;
          }
          if (!skipped && !text.trim()) return;
          if (
            append(
              name + ' — ' + [skipped ? 'Skipped' : '', text.trim()].filter(Boolean).join(' · '),
            )
          )
            close();
          else setError(true);
        }}
      >
        {initial === undefined && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={skipped}
              onChange={(event) => skip(event.target.checked)}
            />
            Skipped this exercise
          </label>
        )}
        <Field
          label={
            initial !== undefined
              ? 'Personal note'
              : skipped
                ? 'Reason (optional)'
                : 'Substitution or note'
          }
        >
          <Textarea
            value={text}
            onChange={(e) => change(e.target.value)}
            required={initial === undefined && !skipped}
            rows={3}
          />
        </Field>
        <p className="form-footnote">Save the workout after reviewing your sets.</p>
        {error && <p role="alert">Shorten the session notes to fit this entry.</p>}
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={initial === undefined && !skipped && !text.trim()}>
            {initial === undefined ? 'Add note' : 'Keep note'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
