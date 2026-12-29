'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import { Button, Checkbox, ErrorMessage, Input, type PluginPageProps } from '@athlete-panel/ui';
import { Eye, EyeOff } from 'lucide-react';
import { useId, useRef, useState } from 'react';

/**
 * The account and password exist only in this mounted form until it is submitted.
 * iGPSPORT's account route issues no refresh token, so the server then keeps the
 * password encrypted to sign in again; the owner states that acceptance here.
 */
export function IgpsportConnectionForm({
  request,
  onConnected,
  onBusy,
  submitLabel = 'Connect iGPSPORT',
}: {
  request: PluginPageProps['request'];
  onConnected: (status: IgpsportStatus) => void | Promise<void>;
  onBusy?: (busy: boolean) => void;
  submitLabel?: string;
}) {
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [allowStoredPassword, setAllow] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const id = useId();
  return (
    <form
      className="igpsport-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        onBusy?.(true);
        setError(null);
        try {
          const status = await request('igpsport', 'connect', {
            account,
            password,
            allowStoredPassword,
          });
          setPassword('');
          setVisible(false);
          await onConnected(status);
        } catch (failure) {
          setError(
            failure instanceof Error
              ? failure.message
              : 'iGPSPORT could not be connected. Try again.',
          );
        } finally {
          lock.current = false;
          setBusy(false);
          onBusy?.(false);
        }
      }}
    >
      <div className="field">
        <label htmlFor={`${id}-account`}>iGPSPORT account</label>
        <Input
          id={`${id}-account`}
          type="text"
          inputMode="email"
          autoComplete="username"
          required
          minLength={3}
          maxLength={255}
          value={account}
          onChange={(event) => setAccount(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-password`}>Password</label>
        <div className="igpsport-secret">
          <Input
            id={`${id}-password`}
            type={visible ? 'text' : 'password'}
            autoComplete="current-password"
            required
            maxLength={256}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={visible ? 'Hide password' : 'Show password'}
            onClick={() => setVisible((shown) => !shown)}
          >
            {visible ? <EyeOff size={15} /> : <Eye size={15} />}
          </Button>
        </div>
        <p className="form-footnote">
          Use a unique password. Anyone with access to this server or its backups can act on your
          iGPSPORT account.
        </p>
      </div>
      <label className="igpsport-consent" htmlFor={`${id}-allow`}>
        <Checkbox
          id={`${id}-allow`}
          checked={allowStoredPassword}
          onCheckedChange={(checked) => setAllow(checked === true)}
        />
        <span>
          Store my password encrypted on this server for automatic sync. <strong>Disconnect</strong>{' '}
          erases it. USB file import needs no password.
        </span>
      </label>
      <ErrorMessage error={error} />
      <div className="igpsport-form-actions">
        <Button type="submit" disabled={busy || !account || !password || !allowStoredPassword}>
          {busy ? 'Connecting…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
