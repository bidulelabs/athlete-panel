'use client';

import { OwnerPasswordForm } from '@athlete-panel/ui/components/owner-password-form';
import { useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowRight, ShieldCheck } from 'lucide-react';
import { Alert, Input, ErrorMessage, Field, SubmitButton, useAction } from '@athlete-panel/ui';
import { clearOfflineCalendar } from '../../../../plugins/calendar/offline/storage';
import { readOwnerStatus } from '@athlete-panel/ui/owner-status';
import { useAgentApprovalCode } from '@athlete-panel/ui/hooks/use-agent-approval-code';

const unreachableMessage = 'Unable to reach this instance. Please refresh and try again.';

export default function LoginForm({ demoPassword }: { demoPassword: string | null }) {
  const approvalCode = useAgentApprovalCode();
  const [status, setStatus] = useState<
    'loading' | 'unreachable' | 'unconfigured' | 'setup' | 'ready'
  >('loading');
  useEffect(() => {
    void readOwnerStatus().then((owner) => {
      if (!owner) {
        setStatus('unreachable');
        return;
      }
      setStatus(
        owner.configured
          ? 'ready'
          : owner.setupRequired && !demoPassword
            ? 'setup'
            : 'unconfigured',
      );
      if (!owner.authenticated) void clearOfflineCalendar().catch(() => {});
    });
  }, [demoPassword]);
  function enterWorkspace() {
    const next = new URLSearchParams(window.location.search).get('next');
    if (next && /^\/agent\?connect=[a-f0-9-]{36}$/i.test(next)) {
      // Keep the pairing code out of the server-visible next parameter.
      window.location.replace(approvalCode ? `${next}#code=${approvalCode}` : next);
    } else {
      window.location.assign(next && /^\/agent$/i.test(next) ? next : '/calendar');
    }
  }
  return (
    <main className="login-layout">
      <section className="login-brand-panel">
        <div className="brand">
          Athlete Panel<span>.</span>
        </div>
        <div className="login-visual">
          <div className="login-orbit">
            <span className="login-orbit-dot" />
            <Activity size={69} strokeWidth={1} />
          </div>
          <div className="login-caption">
            <h2>Your training. In one place.</h2>
            <p>Plan your week. Record your effort. See your progress.</p>
          </div>
        </div>
        <div className="login-privacy">
          <ShieldCheck size={16} />
          {demoPassword
            ? 'Shared synthetic training workspace.'
            : 'Private by design. Hosted by you.'}
        </div>
      </section>
      <section className="login-form-panel">
        <div className="login-form">
          {status === 'loading' && <p role="status">Opening Athlete Panel…</p>}
          {status === 'unreachable' && <ErrorMessage error={unreachableMessage} />}
          {status === 'setup' && (
            <>
              <div className="eyebrow">WELCOME TO ATHLETE PANEL</div>
              <h1>Create your password</h1>
              <p>Paste the one-time code from your setup terminal. It’s valid for 24 hours.</p>
              <OwnerPasswordForm mode="setup" onSaved={enterWorkspace} />
              <details className="login-help">
                <summary>Lost or expired code?</summary>
                <p>
                  Use owner recovery from your server console to set a password, then refresh this
                  page.
                </p>
              </details>
            </>
          )}
          {(status === 'ready' || status === 'unconfigured') && (
            <SignIn
              demoPassword={demoPassword}
              configured={status === 'ready'}
              onSignedIn={enterWorkspace}
            />
          )}
        </div>
      </section>
    </main>
  );
}

function SignIn({
  demoPassword,
  configured,
  onSignedIn,
}: {
  demoPassword: string | null;
  configured: boolean;
  onSignedIn: () => void;
}) {
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  function signIn(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: demoPassword ?? password }),
      }).catch(() => {
        throw new Error(unreachableMessage);
      });
      const value = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          value === null
            ? unreachableMessage
            : typeof value.error === 'string'
              ? value.error
              : (value.error?.message ?? 'Unable to sign in. Check your password.'),
        );
    }, onSignedIn);
  }
  return (
    <>
      <div className="eyebrow">{demoPassword ? 'PUBLIC DEMO' : 'YOUR PRIVATE WORKSPACE'}</div>
      <h1>
        {demoPassword
          ? 'Explore Athlete Panel'
          : !configured
            ? 'Set up your instance'
            : 'Welcome back'}
      </h1>
      {demoPassword ? (
        <Alert role="status" className="callout">
          Public Demo Instance — resets regularly and on updates. Everyone can see changes here.
          Please use made-up data.
        </Alert>
      ) : (
        !configured && (
          <p>Initialize the owner account from your server console to start using Athlete Panel.</p>
        )
      )}
      {!configured ? (
        <Alert role="status" className="callout">
          {demoPassword ? (
            'The demo is being prepared. Refresh in a moment.'
          ) : (
            <>
              From the project folder on your server, initialize the owner with{' '}
              <code>pnpm run owner setup</code>. Then refresh this page.
            </>
          )}
        </Alert>
      ) : (
        <form onSubmit={signIn}>
          {!demoPassword && (
            <Field label="Password">
              <Input
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          )}
          <ErrorMessage error={error} />
          <SubmitButton busy={busy} className="button primary full-width">
            {demoPassword ? 'Enter Demo' : 'Sign in'} <ArrowRight size={16} />
          </SubmitButton>
        </form>
      )}
      {!demoPassword && (
        <details className="login-help">
          <summary>Forgot your password?</summary>
          <p>
            Use the owner recovery command from your server console. See the development guide for
            recovery instructions.
          </p>
        </details>
      )}
    </>
  );
}
