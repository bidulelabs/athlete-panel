'use client';

import { Button, ErrorMessage, useAction, useConfirm } from '@athlete-panel/ui';
import { Check } from 'lucide-react';
import { useState } from 'react';

export function SignOutOtherDevices() {
  const confirm = useConfirm();
  const action = useAction();
  const [signedOut, setSignedOut] = useState(false);
  async function signOutOtherDevices() {
    if (
      !(await confirm(
        'Sign out every other browser and phone? This device stays signed in. A saved offline calendar on another device stays readable for up to 7 days.',
        'Sign out other devices',
      ))
    )
      return;
    setSignedOut(false);
    await action.run(async () => {
      const response = await fetch('/api/auth/logout-others', { method: 'POST' }).catch(() => null);
      if (!response?.ok)
        throw new Error('Unable to sign out other devices. Reconnect and try again.');
      setSignedOut(true);
    });
  }
  return (
    <section className="profile-form-section">
      <h2>Signed-in devices</h2>
      <p>Lost a phone or sold a computer? Sign out every device except this one.</p>
      <ErrorMessage error={action.error} />
      {signedOut && (
        <div className="success-message" role="status">
          <Check size={15} />
          Other devices signed out.
        </div>
      )}
      <Button
        variant="outline"
        type="button"
        className="button"
        disabled={action.busy}
        onClick={signOutOtherDevices}
      >
        Sign out other devices
      </Button>
    </section>
  );
}
