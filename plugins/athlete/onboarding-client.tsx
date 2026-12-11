'use client';
import {
  activityProviderLabel,
  parseOnboardingStatus,
  onboardingActionSchema,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Modal,
  OnboardingConnectionSlot,
  operationalHealth,
  requestId,
  resolveWeekStartsOn,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GarminConnection } from '../../packages/contracts/src/garmin-connection';
import type { Onboarding, Preferences } from '../../packages/contracts/src/onboarding';
import './onboarding.css';
import { ActivitySourceOptions } from './activity-sources-client';
import { PreferenceFields, suggestedPreferences } from './preferences';

const nextSteps = [
  { label: 'Create a plan', path: '/plans', pluginId: 'training' },
  { label: 'Add a race', path: '/races', pluginId: 'race-analysis' },
  { label: 'Set heart-rate zones', path: '/settings', pluginId: 'athlete' },
];

export function OnboardingResume() {
  const { envelope, request, publicDemo } = useWorkspace();
  const action = useAction();
  const state = envelope.onboarding;
  if (publicDemo || !state || state.status === 'completed') return null;
  return (
    <div className="onboarding-resume">
      <div>
        <strong>Welcome setup</strong>
        <p>Confirm your preferences and choose activity sources.</p>
        <ErrorMessage error={action.error} />
      </div>
      <Button
        variant="outline"
        className="button"
        disabled={action.busy}
        onClick={() =>
          action.run(() =>
            request('athlete', 'onboarding', {
              action: 'resume',
              expectedRevision: state.revision,
              idempotencyKey: requestId(),
            }),
          )
        }
      >
        {state.status === 'existing-owner' ? 'Run welcome setup' : 'Finish setup'}
      </Button>
    </div>
  );
}

function PreferenceStep({
  busy,
  save,
  reviewVersion,
}: {
  busy: boolean;
  save: (values: Preferences, revision: number | null) => void;
  reviewVersion: number;
}) {
  const { data } = useWorkspace();
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [draft, setDraft] = useState(() => suggestedPreferences(data.profile, detected));
  const [revision, setRevision] = useState(data.profile?.revision ?? null);
  const reviewed = useRef(reviewVersion);
  useEffect(() => {
    if (reviewed.current === reviewVersion) return;
    reviewed.current = reviewVersion;
    setDraft(suggestedPreferences(data.profile, detected));
    setRevision(data.profile?.revision ?? null);
  }, [reviewVersion, data.profile, detected]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save(draft, revision);
      }}
    >
      <p>Choose how dates and distances appear. You can change these anytime in Settings.</p>
      <PreferenceFields value={draft} onChange={setDraft} detected={detected} />
      <p className="muted-text">Heart-rate zones, FTP and other training settings can wait.</p>
      <div className="dialog-actions">
        <Button variant="default" className="button primary" disabled={busy}>
          {busy ? 'Saving preferences…' : 'Save and continue'}
        </Button>
      </div>
    </form>
  );
}

export function OnboardingDialog() {
  const { publicDemo } = useWorkspace();
  if (publicDemo) return null;
  return <ActiveOnboardingDialog />;
}

function ActiveOnboardingDialog() {
  const { envelope, data, request, refresh, navigate, path } = useWorkspace();
  const [state, setState] = useState<Onboarding | undefined>(envelope.onboarding);
  const latest = useRef(state);
  const [closed, setClosed] = useState(false);
  const dismissedRevision = useRef(0);
  const [busy, setBusy] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closeError, setCloseError] = useState(false);
  const [reviewVersion, setReviewVersion] = useState(0);
  const [connection, setConnection] = useState<GarminConnection>(envelope.garmin);
  const [activitySources, setActivitySources] = useState(envelope.activitySources);
  const [worker, setWorker] = useState<unknown>(
    envelope.operational?.find((row) => row.key === 'worker')?.value,
  );
  const [statusError, setStatusError] = useState(false);
  const inFlight = useRef<Promise<unknown> | null>(null);
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const approvalLink =
    path === '/agent' && new URLSearchParams(window.location.search).has('connect');
  const open = !!state && ['pending', 'active'].includes(state.status) && !closed && !approvalLink;
  const acceptState = useCallback((next?: Onboarding) => {
    if (!next || (latest.current && next.revision < latest.current.revision)) return;
    latest.current = next;
    setState(next);
    if (next.status === 'active' && next.revision > dismissedRevision.current) setClosed(false);
  }, []);
  useEffect(() => {
    acceptState(envelope.onboarding);
  }, [envelope.onboarding, acceptState]);
  const pollSequence = useRef(0);
  const statusInFlight = useRef(false);
  useEffect(() => {
    pollSequence.current++;
    setConnection(envelope.garmin);
    setActivitySources(envelope.activitySources);
  }, [envelope.garmin, envelope.activitySources]);
  const refreshStatus = useCallback(async () => {
    if (statusInFlight.current) return;
    statusInFlight.current = true;
    const sequence = ++pollSequence.current;
    try {
      const response = await fetch('/api/onboarding', {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401) {
        await refresh();
        return;
      }
      if (!response.ok) throw new Error('Status unavailable');
      const result = parseOnboardingStatus(await response.json());
      if (sequence !== pollSequence.current) return;
      acceptState(result.onboarding);
      setConnection(result.garmin);
      setActivitySources(result.activitySources);
      setWorker(result.worker);
      setStatusError(false);
    } catch {
      if (sequence === pollSequence.current) setStatusError(true);
    } finally {
      statusInFlight.current = false;
    }
  }, [acceptState, refresh]);
  useEffect(() => {
    if (!open) return;
    const update = () => {
      if (!document.hidden) void refreshStatus();
    };
    update();
    const timer = setInterval(update, 10000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      pollSequence.current++;
    };
  }, [open, refreshStatus]);
  useEffect(() => {
    if (!open) return;
    body.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [open, state?.step]);
  useEffect(() => {
    setEditingKey(false);
    setSourceBusy(false);
    setError(null);
  }, [state?.step, open]);

  async function advance(
    action: string,
    extra: Record<string, unknown> = {},
    destination = '/calendar',
  ) {
    if (inFlight.current || !latest.current) return;
    setBusy(true);
    setError(null);
    const payload = { action, expectedRevision: latest.current.revision, ...extra };
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.payload !== fingerprint)
      attempt.current = { payload: fingerprint, id: requestId() };
    const promise = request(
      'athlete',
      'onboarding',
      onboardingActionSchema.parse({
        ...payload,
        idempotencyKey: attempt.current.id,
      }),
    );
    inFlight.current = promise;
    try {
      const next = (await promise) as Onboarding;
      acceptState(next);
      attempt.current = null;
      if (action === 'complete') navigate(destination);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Your setup could not be saved. Please try again.',
      );
      await refreshStatus();
    } finally {
      inFlight.current = null;
      setBusy(false);
    }
  }
  async function dismiss(destination?: string) {
    setClosed(true);
    dismissedRevision.current = Number.MAX_SAFE_INTEGER;
    setEditingKey(false);
    setCloseError(false);
    // Let a submitted preference save finish, then defer its resulting step.
    await inFlight.current?.catch(() => {});
    try {
      const response = await fetch('/api/onboarding', {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('Unable to load setup');
      const current = parseOnboardingStatus(await response.json()).onboarding;
      if (current.status !== 'completed') {
        const next = (await request('athlete', 'onboarding', {
          action: 'defer',
          expectedRevision: current.revision,
          idempotencyKey: requestId(),
        })) as Onboarding;
        acceptState(next);
        dismissedRevision.current = next.revision;
      } else {
        acceptState(current);
        dismissedRevision.current = current.revision;
      }
    } catch {
      setCloseError(true);
      dismissedRevision.current = latest.current?.revision ?? 0;
    }
    if (destination) navigate(destination);
  }
  const workerAvailable = !operationalHealth({ worker }).workerWarning;
  const locked = busy || sourceBusy;
  const selected = activitySources.selected;
  const connectionProps = {
    connection,
    appleHealth: activitySources.appleHealth,
    workerAvailable,
    busy: locked,
    editingKey,
    onEditingChange: setEditingKey,
    onBusy: setSourceBusy,
    onRefresh: refreshStatus,
    onError: setError,
  };
  const step = state?.step ?? 1;
  const week =
    resolveWeekStartsOn(data.profile?.weekStartsOnPreference, navigator.language) === 0
      ? 'Sunday'
      : 'Monday';
  return (
    <>
      {closeError && (
        <div className="onboarding-resume" role="status">
          <p>Couldn't save your setup progress. Setup may reopen after refresh.</p>
          <Button variant="outline" className="button" onClick={() => void dismiss()}>
            Retry saving progress
          </Button>
        </div>
      )}
      <Modal
        open={open}
        onClose={() => void dismiss()}
        title="Welcome to Athlete Panel"
        description="Choose your preferences and activity sources."
        closeLabel="Finish setup later"
        closeOnBackdrop={false}
        focusHeading
        initialFocusRef={heading}
        className="onboarding-dialog"
      >
        <div className="dialog-body" ref={body}>
          <ol className="onboarding-steps" aria-label="Setup progress">
            {['Preferences', 'Activity sources', 'Ready'].map((label, index) => (
              <li key={label} aria-current={step === index + 1 ? 'step' : undefined}>
                <span>{index + 1}</span>
                {label}
              </li>
            ))}
          </ol>
          <h3 ref={heading} tabIndex={-1} className="onboarding-step-title">
            <span className="sr-only">Step {step} of 3 — </span>
            {step === 1 ? 'Your preferences' : step === 2 ? 'Activity sources' : 'Ready to start'}
          </h3>
          <ErrorMessage error={error} />
          {error && (
            <Button
              variant="link"
              type="button"
              className="text-button"
              onClick={async () => {
                await refresh();
                await refreshStatus();
                setReviewVersion((value) => value + 1);
                setError(null);
              }}
            >
              Review latest settings
            </Button>
          )}
          {step === 1 && (
            <PreferenceStep
              busy={busy}
              reviewVersion={reviewVersion}
              save={(values, revision) =>
                void advance('preferences', { values, expectedProfileRevision: revision })
              }
            />
          )}
          {step === 2 && (
            <>
              <p>Set up either source or both.</p>
              <ActivitySourceOptions selection={selected} setup={connectionProps} />
              {connection.connected && !connection.verified && !connection.paused && (
                <p className="muted-text">We'll keep checking in the background.</p>
              )}
            </>
          )}
          {step === 3 && (
            <>
              <p>
                Your workspace is ready. You can plan training while connections and imports run in
                the background.
              </p>
              <dl className="onboarding-summary">
                <div>
                  <dt>Timezone</dt>
                  <dd>{data.profile?.timezone ?? 'Unavailable'}</dd>
                </div>
                <div>
                  <dt>Units</dt>
                  <dd>
                    {data.profile?.units === 'imperial'
                      ? 'Imperial — miles and feet'
                      : 'Metric — kilometers and meters'}
                  </dd>
                </div>
                <div>
                  <dt>Week starts on</dt>
                  <dd>
                    {!data.profile?.weekStartsOnPreference ||
                    data.profile.weekStartsOnPreference === 'auto'
                      ? `Automatic — ${week} on this device`
                      : week}
                  </dd>
                </div>
                {selected.map((source) => (
                  <div key={source}>
                    <dt>{activityProviderLabel(source)}</dt>
                    <dd role="status">
                      <OnboardingConnectionSlot
                        {...connectionProps}
                        pluginId={source}
                        variant="summary"
                      />
                    </dd>
                  </div>
                ))}
              </dl>
              <ul className="onboarding-next-steps" aria-label="What to do next">
                {nextSteps
                  .filter(({ pluginId }) =>
                    envelope.plugins.some((plugin) => plugin.id === pluginId && plugin.enabled),
                  )
                  .map(({ label, path }) => (
                    <li key={path}>
                      <Button
                        variant="link"
                        className="text-button"
                        disabled={locked}
                        onClick={() => void advance('complete', {}, path)}
                      >
                        {label}
                      </Button>
                    </li>
                  ))}
              </ul>
              <p>
                Manage activity sources and training preferences in{' '}
                <Button
                  variant="link"
                  className="text-button"
                  disabled={locked}
                  onClick={() => void advance('complete', {}, '/settings')}
                >
                  Settings
                </Button>
                .
              </p>
              <div className="dialog-actions">
                <Button
                  variant="outline"
                  className="button"
                  disabled={locked}
                  onClick={() => void advance('back')}
                >
                  Back
                </Button>
                <Button
                  variant="default"
                  className="button primary"
                  disabled={locked}
                  onClick={() => void advance('complete')}
                >
                  {busy ? 'Saving your setup…' : error ? 'Try again' : 'Open my calendar'}
                </Button>
              </div>
            </>
          )}
          {statusError && (
            <div role="status">
              <p>
                We couldn't refresh activity source status. Imports may still be running.
                {connection.checkedAt &&
                  ` Last checked ${new Date(connection.checkedAt).toLocaleString()}.`}
              </p>
              <Button variant="link" className="text-button" onClick={() => void refreshStatus()}>
                Refresh status
              </Button>
            </div>
          )}
          {!workerAvailable && connection.connected && step > 1 && (
            <p className="muted-text">
              Check the background worker in{' '}
              <Button
                variant="link"
                className="text-button"
                onClick={() => void dismiss('/plugins')}
              >
                Plugins → Instance status
              </Button>
              .
            </p>
          )}
          <p className="onboarding-footer">
            Saved steps are kept. You can finish later in Settings.
          </p>
        </div>
        {step === 2 && (
          <div className="dialog-actions onboarding-source-actions">
            <Button
              variant="outline"
              className="button"
              disabled={locked}
              onClick={() => void advance('back')}
            >
              Back
            </Button>
            <Button
              variant="default"
              className="button primary"
              disabled={locked}
              onClick={() => void advance('continue')}
            >
              {selected.length ? 'Continue' : 'Skip for now'}
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}
