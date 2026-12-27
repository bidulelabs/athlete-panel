'use client';

import { loginPasswordIssue, type OwnerPasswordInput } from '@athlete-panel/contracts';
import type { FormEvent } from 'react';
import { ErrorMessage, Field, Modal, SubmitButton, useAction } from '../primitives';
import { withSessionCookieLock } from '../session-cookie';
import { Input } from './input';
import { Button } from './button';

type PasswordFormProps = { onSaved: () => void } & (
  { mode: 'setup' } | { mode: 'change'; onCancel: () => void }
);

export function OwnerPasswordForm(props: PasswordFormProps) {
  const action = useAction();
  const setup = props.mode === 'setup';
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void action.run(async () => {
      const newPassword = String(fields.get('newPassword'));
      const issue = loginPasswordIssue(newPassword);
      if (issue) throw new Error(issue);
      if (newPassword !== fields.get('confirmation'))
        throw new Error('The new passwords don’t match. Enter them again.');
      const credential = String(fields.get('credential'));
      const input: OwnerPasswordInput = setup
        ? { setupCode: credential.trim(), newPassword }
        : { currentPassword: credential, newPassword };
      const response = await withSessionCookieLock('exclusive', () =>
        fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
      ).catch(() => null);
      const result = await response?.json().catch(() => null);
      if (!response?.ok || result?.ok !== true)
        throw new Error(
          result?.error?.message ??
            'Couldn’t confirm the change. Reconnect and try signing in with your new password.',
        );
    }, props.onSaved);
  }

  const form = (
    <form method="post" className={setup ? undefined : 'dialog-body'} onSubmit={submit}>
      <Field label={setup ? 'Setup code' : 'Current password'}>
        <Input
          name="credential"
          type="password"
          required
          maxLength={256}
          readOnly={action.busy}
          autoComplete={setup ? 'one-time-code' : 'current-password'}
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <Field label="New password" hint="Use 12–256 characters.">
        <Input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          maxLength={256}
          readOnly={action.busy}
        />
      </Field>
      <Field label="Confirm new password">
        <Input
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          maxLength={256}
          readOnly={action.busy}
        />
      </Field>
      <ErrorMessage error={action.error} />
      {props.mode === 'setup' ? (
        <SubmitButton busy={action.busy} className="button primary full-width">
          Create password and continue
        </SubmitButton>
      ) : (
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={props.onCancel} disabled={action.busy}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy}>Change password</SubmitButton>
        </div>
      )}
    </form>
  );
  if (props.mode === 'setup') return form;
  return (
    <Modal
      open
      onClose={() => {
        if (!action.busy) props.onCancel();
      }}
      blockDismiss={action.busy}
      title="Change password"
      description="You’ll stay signed in here. Other devices will be signed out. Saved offline calendars can remain readable for up to 7 days."
    >
      {form}
    </Modal>
  );
}
