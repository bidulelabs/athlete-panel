'use client';

import { Alert, Button, Input } from '@athlete-panel/ui';
import { useEffect, useState } from 'react';
import { Check, Clipboard, ShieldCheck } from 'lucide-react';
import {
  planningScopeSchema,
  historyScopeSchema,
  type AgentConnectionStatus,
} from '@athlete-panel/contracts';
import {
  ErrorMessage,
  Field,
  dateTimeLabel,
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
  const version = envelope.applicationVersion?.version;
  const guide = origin + '/agent-setup/start.md';
  const prompt = `Connect to Athlete Panel${version ? ' v' + version : ''} using the setup instructions at ${guide}`;
  return (
    <Modal
      open
      onClose={onClose}
      title="Connect your agent"
      description="Paste this message into your AI conversation. You’ll approve access here."
    >
      <div className="dialog-body agent-setup">
        {publicDemo && (
          <Alert role="status" className="callout">
            Use made-up data only. Your agent can read shared demo records for up to one hour.
            Signing out or resetting the demo ends access early.
          </Alert>
        )}
        <p className="agent-setup-prompt">{prompt}</p>
        <p className="agent-setup-source">
          Your agent needs Node.js 22.13 or later and access to <strong>{origin}</strong>. Only run
          the CLI from an instance you trust.
        </p>
        <ol>
          <li>Open the approval link and enter the code your agent shows you.</li>
          <li>
            Choose what to share and whether your agent can suggest changes. Check the dates and
            expiry before approving.
            {raceToPrepare &&
              ` To prepare ${raceToPrepare.title}, choose it under Races to prepare.`}
          </li>
          <li>
            Review proposals here before they change your calendar. For a season, ask it to “
            {planningStyles[0]}” or to “{planningStyles[1]}”.
          </li>
        </ol>
        <details>
          <summary>Connect manually in a terminal</summary>
          <p>
            <a href="/agent-setup/athlete-panel.mjs" download="athlete-panel.mjs">
              Download the CLI{version && ' v' + version}
            </a>{' '}
            from {origin}. Check the download against the checksum in the{' '}
            <a href={guide} target="_blank" rel="noreferrer">
              setup guide
            </a>
            , then run this in the download folder.
          </p>
          <code className="token-reveal">node athlete-panel.mjs --url {origin} connect</code>
          <p>Use the same URL for every command. Each instance has its own saved connection.</p>
        </details>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" className="button" onClick={onClose}>
            Done
          </Button>
          <Button
            variant="default"
            className="button primary"
            onClick={() =>
              action.run(async () => {
                await navigator.clipboard.writeText(prompt);
                setCopied(true);
              })
            }
          >
            {copied ? <Check size={16} /> : <Clipboard size={16} />}
            {copied ? 'Instructions copied' : 'Copy instructions'}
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
            {publicDemo && (
              <Alert role="status" className="callout">
                This demo uses a shared calendar. Only this browser session can manage the
                connection and review its proposals. Everyone can see changes you apply. Use made-up
                data only.
              </Alert>
            )}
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
              publicDemo={publicDemo}
              requestedLog={connection.requestedLog}
              today={today}
              weekStartsOn={weekStartsOn}
              errors={fieldErrors}
              racesToPrepare={racesToPrepare}
            />
            <p className="form-footnote">
              This connection request expires on {dateTimeLabel(connection.expiresAt)}. You can
              disconnect the agent at any time.
            </p>
            <ErrorMessage error={action.error} />
            <div className="dialog-actions">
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
                disabled={action.busy}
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
