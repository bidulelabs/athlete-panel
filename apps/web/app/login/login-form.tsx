'use client';

import { Alert } from '@athlete-panel/ui';
import { Input } from '@athlete-panel/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowRight, ShieldCheck } from 'lucide-react';
import { ErrorMessage, Field, SubmitButton } from '@athlete-panel/ui';
import { clearOfflineCalendar } from '../../../../plugins/calendar/offline/storage';
import { readOwnerStatus } from '@athlete-panel/ui/owner-status';
import { useAgentApprovalCode } from '@athlete-panel/ui/hooks/use-agent-approval-code';

const unreachableMessage = 'Unable to reach this instance. Please refresh and try again.';

export default function LoginForm({ demoPassword }: { demoPassword: string | null }) {
  const approvalCode = useAgentApprovalCode();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void readOwnerStatus().then((owner) => {
      if (!owner) {
        setError(unreachableMessage);
        return;
      }
      setConfigured(owner.configured);
      if (!owner.authenticated) void clearOfflineCalendar().catch(() => {});
    });
  }, []);
  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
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
      const next = new URLSearchParams(window.location.search).get('next');
      if (next && /^\/agent\?connect=[a-f0-9-]{36}$/i.test(next)) {
        // Keep the pairing code out of the server-visible next parameter.
        window.location.replace(approvalCode ? `${next}#code=${approvalCode}` : next);
      } else {
        window.location.assign(next && /^\/agent$/i.test(next) ? next : '/calendar');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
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
        <form className="login-form" onSubmit={signIn}>
          <div className="eyebrow">{demoPassword ? 'PUBLIC DEMO' : 'YOUR PRIVATE WORKSPACE'}</div>
          <h1>
            {demoPassword
              ? 'Explore Athlete Panel'
              : configured === false
                ? 'Set up your instance'
                : 'Welcome back'}
          </h1>
          {demoPassword ? (
            <Alert role="status" className="callout">
              Public Demo Instance — resets regularly and on updates. Everyone can see changes here.
              Please use made-up data.
            </Alert>
          ) : (
            configured === false && (
              <p>
                Initialize the owner account from your server console to start using Athlete Panel.
              </p>
            )
          )}
          {configured === false ? (
            <Alert role="status" className="callout">
              {demoPassword ? (
                'The demo is being prepared. Refresh in a moment.'
              ) : (
                <>
                  From the project folder on your server, initialize the owner with{' '}
                  <code>pnpm run owner bootstrap --password-stdin</code>. Then refresh this page.
                </>
              )}
            </Alert>
          ) : (
            <>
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
              <SubmitButton
                busy={busy || configured === null}
                className="button primary full-width"
              >
                {demoPassword ? 'Enter Demo' : 'Sign in'} <ArrowRight size={16} />
              </SubmitButton>
            </>
          )}
          {!demoPassword && (
            <details className="login-help">
              <summary>Forgot your password?</summary>
              <p>
                Use the owner recovery command from your server console. See the development guide
                for recovery instructions.
              </p>
            </details>
          )}
        </form>
      </section>
    </main>
  );
}
