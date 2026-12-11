'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Alert,
  Button,
  dateLabel,
  ErrorMessage,
  Field,
  Input,
  localDate,
  Modal,
  SubmitButton,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { keyExpiryMessage } from './page-status';

// One channel per browser tab. Other open Calendar and Garmin pages reload owner status.
let keyChanges: BroadcastChannel | undefined;
function keyChangesChannel() {
  if (typeof BroadcastChannel !== 'undefined')
    return (keyChanges ??= new BroadcastChannel('athlete-panel-garmin-key-changes'));
}
export function notifyKeyChange() {
  keyChangesChannel()?.postMessage(null);
}

export function KeyExpiryField({
  value,
  onChange,
  disabled,
  readOnly = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  readOnly?: boolean;
}) {
  return (
    <Field label="Key expiry date (optional)" hint="Use the date shown in Garmin Connect.">
      <Input
        type="date"
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

// Recheck at minute boundaries (including local midnight) and when a suspended tab returns.
function subscribeToDate(notify: () => void) {
  let timer: number;
  function schedule() {
    timer = window.setTimeout(
      () => {
        notify();
        schedule();
      },
      60_000 - (Date.now() % 60_000),
    );
  }
  schedule();
  document.addEventListener('visibilitychange', notify);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', notify);
  };
}

function DatedReminder({
  expiryDate,
  timezone,
  children,
}: {
  expiryDate: string;
  timezone?: string;
  children?: ReactNode;
}) {
  const today = useSyncExternalStore(
    subscribeToDate,
    () => localDate(new Date(), timezone),
    () => '',
  );
  const message = today && keyExpiryMessage(expiryDate, today);
  if (!message) return null;
  return (
    <Alert role="status" aria-label="Garmin key expiry" className="garmin-expiry-notice">
      <span>
        <strong>Garmin API key</strong> · {message} (
        <time dateTime={expiryDate}>{dateLabel(expiryDate, { dateStyle: 'long' })}</time>)
      </span>
      {children}
    </Alert>
  );
}

export function KeyExpiryReminder({ children }: { children?: ReactNode }) {
  const {
    envelope: { garmin },
    data,
    refresh,
  } = useWorkspace();
  useEffect(() => {
    const channel = keyChangesChannel();
    const reload = () => void refresh();
    channel?.addEventListener('message', reload);
    return () => channel?.removeEventListener('message', reload);
  }, [refresh]);
  if (!garmin.connected || !garmin.keyExpiryDate) return null;
  return (
    <DatedReminder expiryDate={garmin.keyExpiryDate} timezone={data.profile?.timezone}>
      {children}
    </DatedReminder>
  );
}

export function CalendarKeyExpiryReminder() {
  const { navigate } = useWorkspace();
  return (
    <KeyExpiryReminder>
      <Button variant="link" asChild>
        <a
          href="/garmin"
          onClick={(event) => {
            if (
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            navigate(event.currentTarget.pathname);
          }}
        >
          Manage Garmin key
        </a>
      </Button>
    </KeyExpiryReminder>
  );
}

export function KeyExpiryEditor({
  keyGeneration,
  savedDate,
}: {
  keyGeneration: string;
  savedDate?: string | null;
}) {
  const { request } = useWorkspace();
  const action = useAction();
  const [draft, setDraft] = useState<{ keyGeneration: string; date: string } | null>(null);
  const keyChanged = draft !== null && draft.keyGeneration !== keyGeneration;
  return (
    <>
      <Button
        variant="link"
        className="garmin-expiry-edit"
        onClick={() => {
          action.setError(null);
          setDraft({ keyGeneration, date: savedDate ?? '' });
        }}
      >
        {savedDate ? 'Edit key expiry date' : 'Add key expiry date'}
      </Button>
      <Modal
        open={draft !== null}
        onClose={() => {
          if (!action.busy) setDraft(null);
        }}
        title="Key expiry date"
      >
        <form
          className="dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft || keyChanged) return;
            void action.run(
              () =>
                request('garmin', 'set-key-expiry', {
                  keyGeneration: draft.keyGeneration,
                  keyExpiryDate: draft.date || null,
                }),
              () => {
                notifyKeyChange();
                setDraft(null);
              },
            );
          }}
        >
          <KeyExpiryField
            value={draft?.date ?? ''}
            onChange={(date) => setDraft((current) => current && { ...current, date })}
            disabled={action.busy}
            readOnly={keyChanged}
          />
          {keyChanged ? (
            <Alert className="callout" role="status">
              <p>
                The Garmin key was replaced. This draft is for the previous key. Close it to edit
                the new key’s expiry date.
              </p>
            </Alert>
          ) : (
            <ErrorMessage error={action.error} />
          )}
          <div className="dialog-actions">
            <Button
              type="button"
              variant="outline"
              disabled={action.busy}
              onClick={() => setDraft(null)}
            >
              {keyChanged ? 'Close' : 'Cancel'}
            </Button>
            <SubmitButton busy={action.busy} disabled={keyChanged}>
              {savedDate ? 'Save key expiry date' : 'Add key expiry date'}
            </SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}
