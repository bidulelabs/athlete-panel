'use client';

import { Alert, Button, Input } from '@athlete-panel/ui';
import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAgentApprovalCode } from '@athlete-panel/ui/hooks/use-agent-approval-code';
import { pairingRoleSchema, type AgentConnectionStatus } from '@athlete-panel/contracts';
import {
  ErrorMessage,
  Field,
  dateTimeLabel,
  localDate,
  PageHeader,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';

import { ConnectionAccess } from './connection-access';
import { PermissionReceipt } from './permission-receipt';

function useDeadlinePassed(expiresAt?: string) {
  const [now, setNow] = useState(Date.now);
  const deadline = expiresAt === undefined ? undefined : Date.parse(expiresAt);
  useEffect(() => {
    if (deadline === undefined || deadline <= now) return;
    // A 30-day grant outlasts the browser's signed 32-bit timeout.
    const delay = Math.min(2_147_483_647, Math.max(0, deadline - Date.now()));
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [deadline, now]);
  return deadline !== undefined && now >= deadline;
}

export function ConnectionApproval({ id, onDone }: { id: string; onDone: () => void }) {
  const { request, data, publicDemo } = useWorkspace();
  const [name, setName] = useState<string>();
  const [connection, setConnection] = useState<AgentConnectionStatus | null>(null);
  const approvalCode = useAgentApprovalCode();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [focusReceipt, setFocusReceipt] = useState(false);
  const action = useAction();
  useEffect(() => {
    let current = true;
    request('agent-bridge', 'connection', { id })
      .then((value) => {
        if (current) setConnection(value);
      })
      .catch((error) => {
        if (current) setLoadError(error.message);
      });
    return () => {
      current = false;
    };
  }, [id, request]);
  const grant = connection?.status === 'approved' ? connection.grant : null;
  const pairingClosed = useDeadlinePassed(connection?.expiresAt);
  const grantExpired = useDeadlinePassed(grant?.expiresAt);
  const timeZone = data.profile?.timezone ?? 'UTC';
  if (grant && !grantExpired) {
    return (
      <PermissionReceipt
        grant={grant}
        role={connection?.role}
        timeZone={timeZone}
        pairingClosed={pairingClosed}
        focusHeading={focusReceipt}
        onDone={onDone}
      />
    );
  }
  const pending =
    connection?.status === 'pending' &&
    !pairingClosed &&
    !connection.requestedLog &&
    !!connection.reviewedAt;
  const today = pending ? localDate(new Date(), timeZone) : '';
  return (
    <>
      <PageHeader
        title="Connect your training assistant"
        description={pending ? 'Only approve a connection you requested.' : undefined}
      />
      <section className="section-block connection-approval">
        <ErrorMessage error={loadError} />
        {!connection && !loadError && <p role="status">Loading the connection request…</p>}
        {connection && pending && (
          <form
            className="approval-form"

            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const typedCode = String(form.get('code'))
                .replace(/[^0-9a-f]/gi, '')
                .toUpperCase();
              if (!form.has('review')) return;
              const choice = pairingRoleSchema.parse(JSON.parse(String(form.get('choice'))));
              void action.run(async () => {
                const result = await request('agent-bridge', 'approve-connection', {
                  choice,
                  review: String(form.get('review')),
                  code: `${typedCode.slice(0, 4)}-${typedCode.slice(4)}`,
                });
                setFocusReceipt(true);
                setConnection(result);
              });
            }}
          >
            {publicDemo && (
              <Alert role="status" className="callout">
                This demo uses a shared calendar. Only this browser session can manage the
                connection and review its proposals. Everyone can see changes you apply. Use made-up
                data only.
              </Alert>
            )}
            <div className="pairing-fields">
              <Field label="Approval code">
                <Input
                  required
                  name="code"
                  aria-describedby="pairing-hint"
                  defaultValue={approvalCode}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="XXXX-XXXX"
                  className="pairing-code"
                />
              </Field>
              <Field label="Agent name">
                <Input
                  required
                  name="label"
                  maxLength={100}
                  value={name ?? connection.label}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
              <p id="pairing-hint" className="form-footnote">
                {approvalCode
                  ? 'Check that this code matches the one in your AI conversation or terminal.'
                  : 'Enter the code from your AI conversation or terminal.'}
              </p>
            </div>
            <ConnectionAccess
              footer={
                <>
                  <p className="form-footnote">
                    This connection request expires on {dateTimeLabel(connection.expiresAt)}. You
                    can disconnect the agent at any time.
                  </p>
                  <ErrorMessage error={action.error} />
                </>
              }
              id={id}
              key={connection.id}
              label={name ?? connection.label}
              reviewedAt={connection.reviewedAt!}
              today={today}
            >
              {(ready) => (
                <>
                  {' '}
                  <Button
                    variant="outline"
                    type="button"
                    className="button"
                    disabled={action.busy}
                    onClick={() => {
                      void action.run(async () =>
                        setConnection(await request('agent-bridge', 'deny-connection', { id })),
                      );
                    }}
                  >
                    Decline
                  </Button>
                  <Button
                    variant="default"
                    type="submit"
                    className="button primary"
                    disabled={action.busy || !ready}
                  >
                    <ShieldCheck size={16} />
                    {action.busy ? 'Approving…' : 'Connect assistant'}
                  </Button>
                </>
              )}
            </ConnectionAccess>
          </form>
        )}
        {connection && !pending && (
          <div role="status">
            <h2>
              {connection.status === 'pending'
                ? connection.requestedLog
                  ? 'Update your agent and connect again with Full coaching to log workouts.'
                  : 'Connection request expired'
                : connection.status === 'denied'
                  ? 'Connection declined'
                  : 'This connection is no longer active'}
            </h2>
            <p>
              Open Agent workspace and choose <strong>Connect an agent</strong> to start again.
            </p>
          </div>
        )}
        {!pending && (
          <Button variant="outline" className="button" onClick={onDone}>
            View connected agents
          </Button>
        )}
      </section>
    </>
  );
}
