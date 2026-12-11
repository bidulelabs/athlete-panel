'use client';

import { Alert, Button, Input } from '@athlete-panel/ui';
import { useEffect, useState } from 'react';
import { Check, Clipboard, ShieldCheck, SquareCode } from 'lucide-react';
import {
  planningScopeSchema,
  historyScopeSchema,
  type AgentConnectionStatus,
} from '@athlete-panel/contracts';
import {
  ErrorMessage,
  Field,
  localDate,
  Modal,
  PageHeader,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';

import { ConnectionAccess } from './connection-access';
import { racesUpToOneYearAhead } from './connection-periods';
import { PermissionReceipt } from './permission-receipt';
import { planningStyles } from './planning-styles';

export function ConnectAgentDialog({
  raceId,
  onClose,
}: {
  raceId: string | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const action = useAction();
  const { data, envelope, publicDemo } = useWorkspace();
  const raceToPrepare =
    raceId && envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled)
      ? racesUpToOneYearAhead(
          data.events,
          localDate(new Date(), data.profile?.timezone ?? 'Europe/Paris'),
        ).find((race) => race.id === raceId)
      : undefined;
  const origin = typeof window === 'undefined' ? 'http://127.0.0.1:3000' : window.location.origin;
  const command =
    origin === 'http://127.0.0.1:3000'
      ? 'pnpm agent connect'
      : `pnpm agent connect --url ${origin}`;
  return (
    <Modal
      open
      onClose={onClose}
      title="Connect your agent"
      description="Approve access in your browser. No token copying needed."
    >
      <div className="dialog-body">
        {publicDemo && (
          <Alert role="status" className="callout">
            Connecting external agents is disabled in the shared public demo.
          </Alert>
        )}
        <div className="agent-handoff-note">
          <SquareCode size={22} aria-hidden="true" />
          <div>
            <strong>From your project folder</strong>
            <p>
              Ask your AI agent to run this command, or run it in your terminal. It opens the
              approval page.
            </p>
          </div>
        </div>
        <div className="token-reveal">{command}</div>
        <Button
          variant="outline"
          className="button"
          onClick={() =>
            action.run(async () => {
              await navigator.clipboard.writeText(command);
              setCopied(true);
            })
          }
        >
          {copied ? <Check size={16} /> : <Clipboard size={16} />}
          {copied ? 'Command copied' : 'Copy command'}
        </Button>
        <ol>
          <li>Enter the approval code shown in your AI conversation or terminal.</li>
          <li>
            Choose how much history to share and whether your assistant can suggest changes. Review
            the separate dates, shared data and expiry before approving.
            {raceToPrepare &&
              ` To prepare ${raceToPrepare.title}, choose it under Races to prepare.`}
          </li>
          <li>
            Ask your agent to read the training-planning skill linked in AGENTS.md and propose your
            changes. For a season, ask it to “{planningStyles[0]}” or to “{planningStyles[1]}”.
          </li>
        </ol>
        <p className="form-footnote">
          The credential is saved privately on your computer. Proposed training changes still need
          your review and approval here.
        </p>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="default" className="button primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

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
  const { request, data, weekStartsOn, envelope, publicDemo } = useWorkspace();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [connection, setConnection] = useState<AgentConnectionStatus | null>(null);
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
  const timeZone = data.profile?.timezone ?? 'Europe/Paris';
  if (grant && !grantExpired) {
    return (
      <PermissionReceipt
        grant={grant}
        timeZone={timeZone}
        pairingClosed={pairingClosed}
        focusHeading={focusReceipt}
        onDone={onDone}
      />
    );
  }
  const pending = connection?.status === 'pending' && !pairingClosed;
  const today = pending ? localDate(new Date(), timeZone) : '';
  const racesToPrepare =
    pending && envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled)
      ? racesUpToOneYearAhead(data.events, today)
      : [];
  return (
    <>
      <PageHeader
        title="Connect your training assistant"
        description={
          pending
            ? 'Only approve a connection you requested. Match the code in your AI conversation or terminal.'
            : undefined
        }
      />
      <section className="section-block" style={{ maxWidth: 680 }}>
        <ErrorMessage error={loadError} />
        {!connection && !loadError && <p role="status">Loading the connection request…</p>}
        {connection && pending && (
          <form
            onChange={() => setFieldErrors({})}
            onSubmit={(event) => {
              event.preventDefault();
              if (publicDemo) return;
              const form = new FormData(event.currentTarget);
              const typedCode = String(form.get('code'))
                .replace(/[^0-9a-f]/gi, '')
                .toUpperCase();
              const errors: Record<string, string> = {};
              const allowHistory = form.get('allowHistory') === 'on';
              const allowPlanning = form.get('allowPlanning') === 'on';
              if (!allowHistory && !allowPlanning)
                errors.capabilities =
                  'Choose a history period or allow training proposals to connect.';
              if (allowPlanning) {
                const checked = planningScopeSchema.safeParse({
                  from: String(form.get('from')),
                  to: String(form.get('to')),
                });
                if (!checked.success)
                  errors.planning = checked.error.issues.map((i) => i.message).join(' ');
              }
              if (allowHistory) {
                const checked = historyScopeSchema.safeParse({
                  from: String(form.get('historyFrom')),
                  to: String(form.get('historyTo')),
                  categories: form.getAll('categories'),
                  weekStartsOn,
                });
                if (!checked.success)
                  errors.history = checked.error.issues.map((i) => i.message).join(' ');
              }
              if (allowHistory && !form.getAll('categories').length)
                errors.history =
                  'Choose at least one history category under Customize shared data.';
              setFieldErrors(errors);
              if (Object.keys(errors).length) return;
              void action.run(async () => {
                const result = await request('agent-bridge', 'approve-connection', {
                  id,
                  code: `${typedCode.slice(0, 4)}-${typedCode.slice(4)}`,
                  label: String(form.get('label')),
                  version: 2,
                  history: !allowHistory
                    ? null
                    : {
                        from: String(form.get('historyFrom')),
                        to: String(form.get('historyTo')),
                        includeNotes: form.get('historyNotes') === 'on',
                        categories: form.getAll('categories') as (
                          'activities' | 'health' | 'training' | 'context'
                        )[],
                        weekStartsOn,
                      },
                  planning: !allowPlanning
                    ? null
                    : {
                        from: String(form.get('from')),
                        to: String(form.get('to')),
                        includeNotes: form.get('includeNotes') === 'on',
                        allowEventCreation: form.get('allowEventCreation') === 'on',
                        allowPhaseChanges: form.get('allowPhaseChanges') === 'on',
                        allowStrengthLogs: true,
                        allowWorkoutLogs: true,
                        ...(form.getAll('raceIds').length
                          ? {
                              raceIds: form.getAll('raceIds').map(String),
                              includeRehearsals: true,
                              ...(form.get('includeRaceLessons') === 'on'
                                ? { includeRaceLessons: true }
                                : {}),
                              ...(form.get('allowNutritionChanges') === 'on'
                                ? { allowNutritionChanges: true }
                                : {}),
                              ...(form.get('allowRaceScenarios') === 'on'
                                ? { allowRaceScenarios: true }
                                : {}),
                            }
                          : {}),
                      },
                  expiresInHours: Number(form.get('expiresInHours')),
                });
                setFocusReceipt(true);
                setConnection(result);
              });
            }}
          >
            <Field
              label="Approval code"
              hint="Enter the code from your AI conversation or terminal."
            >
              <Input
                required
                name="code"
                autoComplete="off"
                spellCheck={false}
                placeholder="XXXX-XXXX"
                style={{ fontSize: 26, letterSpacing: '0.12em', textAlign: 'center' }}
              />
            </Field>
            <div className="form-divider" />
            <Field label="Agent name">
              <Input required name="label" maxLength={100} defaultValue={connection.label} />
            </Field>
            <ConnectionAccess
              key={connection.id}
              requestedLog={connection.requestedLog}
              today={today}
              weekStartsOn={weekStartsOn}
              errors={fieldErrors}
              racesToPrepare={racesToPrepare}
            />
            <p className="form-footnote">
              This connection request expires at{' '}
              {new Date(connection.expiresAt).toLocaleTimeString()}. You can disconnect the agent at
              any time.
            </p>
            <ErrorMessage error={action.error} />
            {publicDemo && (
              <Alert role="status" className="callout">
                Approving or declining agent connections is disabled in the shared public demo.
              </Alert>
            )}
            <div className="dialog-actions">
              <Button
                variant="outline"
                type="button"
                className="button"
                disabled={publicDemo || action.busy}
                onClick={() => {
                  if (publicDemo) return;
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
                disabled={publicDemo || action.busy}
              >
                <ShieldCheck size={16} />
                {action.busy ? 'Approving…' : 'Approve connection'}
              </Button>
            </div>
          </form>
        )}
        {connection && !pending && (
          <div role="status">
            <h2>
              {connection.status === 'pending'
                ? 'Connection request expired'
                : connection.status === 'denied'
                  ? 'Connection declined'
                  : 'This connection is no longer active'}
            </h2>
            <p>
              To start a new connection, run <code>pnpm agent connect</code> from your AI
              conversation or terminal.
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
