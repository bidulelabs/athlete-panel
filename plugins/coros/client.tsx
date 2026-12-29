'use client';

import {
  corosFitImportSchema,
  responseError,
  type CorosProfileSuggestion,
  type CorosStatus,
  type CorosWorkoutSync,
} from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  ErrorMessage,
  Field,
  Input,
  ImportTime,
  ImportSummary,
  ImportConnection,
  NativeSelect,
  PageHeader,
  useAction,
  useConfirm,
  ConnectionActions,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  CircleCheck,
  HeartPulse,
  LoaderCircle,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Send,
  Unplug,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import './page.css';
import { syncActive, syncProgress } from './sync-progress';
import { WatchSyncBadge } from './watch-badge';

const disconnectCoros =
  'Disconnect Training Hub and any sleep authorization? Imports and workout sharing stop. Imported records stay here. Remove previously sent workouts in the COROS app if needed.';

function ConnectionGuide({
  onboarding,
  request,
  data,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const [status, setStatus] = useState<CorosStatus>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const files = onboarding?.method === 'fit' && onboarding.variant === 'setup';
  useEffect(() => {
    if (files) return;
    let current = true;
    void request('coros', 'status', {})
      .then((s) => {
        if (current) setStatus(s);
      })
      .catch(() => {
        if (current) setError('Could not read the COROS connection.');
      });
    return () => {
      current = false;
    };
  }, [request, files, attempt]);
  if (!onboarding) return null;
  if (files) return <FitImport onImported={onboarding.onRefresh} onBusy={onboarding.onBusy} />;
  if (!status)
    return error && onboarding.variant !== 'summary' ? (
      <>
        <ErrorMessage error={error} />
        <Button
          variant="outline"
          onClick={() => {
            setError(undefined);
            setAttempt(attempt + 1);
          }}
        >
          Retry status
        </Button>
      </>
    ) : (
      <span role="status">{error ?? 'Checking COROS…'}</span>
    );
  if (onboarding.variant === 'summary')
    return (
      <>
        {status.paused
          ? 'Imports paused'
          : status.connected
            ? 'Connected'
            : status.sleep.connected
              ? 'Sleep data connected'
              : onboarding.method === 'fit'
                ? 'File import'
                : 'Setup incomplete'}
      </>
    );
  if (onboarding.variant === 'manage')
    return (
      <ConnectionActions
        controls={onboarding}
        summary={
          <>
            <div>
              <dt>Activity sync</dt>
              <dd>
                {!status.connected ? (
                  'Not connected'
                ) : status.lastError ? (
                  'Needs attention'
                ) : (
                  <ImportTime value={status.lastSync} zone={data.profile?.timezone} />
                )}
              </dd>
            </div>
            <div>
              <dt>Sleep sync</dt>
              <dd>
                {!status.sleep.connected ? (
                  'Not connected'
                ) : status.sleep.lastError ? (
                  'Needs attention'
                ) : (
                  <ImportTime value={status.sleep.lastSync} zone={data.profile?.timezone} />
                )}
              </dd>
            </div>
          </>
        }
        pause={
          status.connected
            ? {
                paused: status.paused,
                detail: status.paused
                  ? 'Resume imports and any enabled workout sharing.'
                  : 'Pause imports and workout sharing. Keep connections.',
                change: async (paused) => setStatus(await request('coros', 'pause', { paused })),
              }
            : undefined
        }
        disconnectLabel="Disconnect COROS"
        detail={
          status.connected
            ? 'Remove account access and any sleep authorization. Keep imported data.'
            : 'Remove sleep access and stop workout sharing. Keep imported data.'
        }
        confirmation={
          status.connected
            ? disconnectCoros
            : 'Remove COROS sleep authorization and stop workout sharing? Imported data stays here. Remove previously sent workouts in COROS if needed.'
        }
        disconnect={() => request('coros', 'disconnect', {})}
      />
    );
  if (onboarding.method === 'sleep')
    return (
      <SleepSection
        status={status}
        request={request}
        onStatus={(next) => {
          setStatus(next);
          void onboarding.onRefresh();
        }}
        onBusy={onboarding.onBusy}
        zone={data.profile?.timezone}
      />
    );
  if (status.connected)
    return (
      <>
        <p role="status">Training Hub connected{status.paused ? ' · Imports paused' : ''}</p>
        <p>
          Last activity sync · <ImportTime value={status.lastSync} zone={data.profile?.timezone} />
        </p>
        <ErrorMessage error={status.lastError} />
      </>
    );
  return (
    <ConnectForm
      request={request}
      onBusy={onboarding.onBusy}
      onSaved={(s) => {
        setStatus(s);
        void onboarding.onRefresh();
      }}
    />
  );
}
export const contributions = { 'watch-sync': WatchSyncBadge, connection: ConnectionGuide };

type Request = PluginPageProps['request'];

const sleepNotices: Record<string, string> = {
  connected: 'Sleep data connected. Check the last sleep sync below.',
  denied: 'COROS did not authorize sleep data.',
  expired: 'The authorization took too long or was opened twice. Try again.',
  failed: 'COROS refused the authorization. Try again.',
};

function ConnectForm({
  request,
  onBusy,
  onSaved,
}: {
  request: Request;
  onSaved: (s: CorosStatus) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [region, setRegion] = useState<'eu' | 'us' | 'cn'>('eu');
  const action = useAction();
  return (
    <form
      className="coros-form"
      onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          onBusy?.(true);
          try {
            const next = await request('coros', 'configure', { email, password, region });
            setPassword('');
            onSaved(next);
          } finally {
            onBusy?.(false);
          }
        });
      }}
    >
      <p>
        Sign in to Training Hub to import activities and daily health. The first import looks back
        one year.
      </p>
      <Field label="COROS account email">
        <Input
          type="email"
          autoComplete="username"
          required
          value={email}
          disabled={action.busy}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Field label="COROS password">
        <Input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          disabled={action.busy}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      <Field
        label="Account region"
        hint="Use the region of the COROS app where you created the account."
      >
        <NativeSelect
          value={region}
          disabled={action.busy}
          onChange={(event) => setRegion(event.target.value as typeof region)}
        >
          <option value="eu">Europe</option>
          <option value="us">Americas and rest of world</option>
          <option value="cn">China</option>
        </NativeSelect>
      </Field>
      <p className="coros-note">
        This uses the unofficial Training Hub API. Your server stores an encrypted password hash.
        Signing in may sign you out of the Training Hub website.
      </p>
      <ErrorMessage error={action.error} />
      <Button type="submit" disabled={action.busy || !email || !password}>
        {action.busy ? 'Connecting…' : 'Connect COROS'}
      </Button>
    </form>
  );
}

async function uploadFit(file: File) {
  const form = new FormData();
  form.set('file', file);
  form.set('metadata', '{}');
  const response = await fetch('/api/plugins/coros/uploads/fit', {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(responseError(body, `${file.name} could not be imported.`));
  return corosFitImportSchema.parse(body);
}

function FitImport({
  onImported,
  onBusy,
}: {
  onImported: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  const [notice, setNotice] = useState('');
  return (
    <section className="coros-section" aria-labelledby="coros-fit">
      <h2 id="coros-fit">Import FIT files</h2>
      <p>
        Choose files from the COROS app or Training Hub, up to 25 MiB each. No account needed. A
        matching file replaces the activity summary.
      </p>
      <input
        ref={input}
        type="file"
        accept=".fit"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (!files.length) return;
          setNotice('');
          void action.run(async () => {
            onBusy?.(true);
            try {
              let created = 0;
              for (const file of files) if ((await uploadFit(file)).created) created++;
              setNotice(
                `${files.length} ${files.length === 1 ? 'file' : 'files'} imported · ${created} new activit${created === 1 ? 'y' : 'ies'}.`,
              );
              onImported();
            } finally {
              onBusy?.(false);
            }
          });
        }}
      />
      <div>
        <Button variant="outline" disabled={action.busy} onClick={() => input.current?.click()}>
          <Upload size={15} /> {action.busy ? 'Importing…' : 'Choose FIT files'}
        </Button>
      </div>
      <ErrorMessage error={action.error} />
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

function SleepSection({
  status,
  request,
  onStatus,
  onBusy,
  zone,
}: {
  status: CorosStatus;
  request: Request;
  onStatus: (s: CorosStatus) => void;
  onBusy?: (busy: boolean) => void;
  zone?: string;
}) {
  const action = useAction();
  const confirm = useConfirm();
  async function disconnectSleep() {
    const confirmed = await confirm(
      'Remove the saved COROS sleep authorization? Athlete Panel will stop tracking workouts sent through this connection. They may remain in COROS and be sent again if you reconnect. Training Hub and imported data are unchanged.',
      'Disconnect sleep data',
    );
    if (!confirmed) return;
    await action.run(async () => {
      onBusy?.(true);
      try {
        onStatus(await request('coros', 'sleep-disconnect', {}));
      } finally {
        onBusy?.(false);
      }
    });
  }
  return (
    <section className="coros-section" aria-labelledby="coros-sleep">
      <h2 id="coros-sleep">Sleep, steps and stress</h2>
      {status.sleep.connected ? (
        <p>
          <strong>Sleep connected</strong>
          {onBusy && (
            <>
              {' '}
              · Last sync <ImportTime value={status.sleep.lastSync} zone={zone} />
            </>
          )}
        </p>
      ) : (
        <p>Authorize sleep data directly with COROS. Training Hub is optional.</p>
      )}
      <p>
        Use the same COROS account for both connections. Sleep sync checks the last seven days
        hourly.
      </p>
      <ErrorMessage
        error={action.error ?? (status.sleep.connected ? status.sleep.lastError : null)}
      />
      <div className="coros-actions">
        <Button
          variant={onBusy && !status.sleep.connected ? 'default' : 'outline'}
          disabled={action.busy}
          onClick={async () => {
            if (
              status.sleep.connected &&
              !(await confirm(
                'Reconnect sleep data? Authorizing again stops tracking workouts sent through this connection. They may stay in COROS and be sent again. Training Hub is unchanged.',
                'Reconnect sleep data',
              ))
            )
              return;
            await action.run(async () => {
              onBusy?.(true);
              try {
                const { url } = await request('coros', 'sleep-authorize', {});
                window.location.assign(url);
              } finally {
                onBusy?.(false);
              }
            });
          }}
        >
          <Moon size={15} />{' '}
          {status.sleep.connected ? 'Reconnect sleep data' : 'Connect sleep data'}
        </Button>
      </div>
      {status.sleep.connected && (
        <div className="import-remove">
          <Button variant="ghost" disabled={action.busy} onClick={disconnectSleep}>
            <Unplug size={15} /> Disconnect sleep data
          </Button>
        </div>
      )}
    </section>
  );
}

const SYNC_STATES = ['synced', 'pending', 'error', 'unsupported', 'later'] as const;
const SYNC_LABELS: Record<(typeof SYNC_STATES)[number], string> = {
  synced: 'on the watch',
  pending: 'waiting',
  error: 'refused',
  unsupported: 'not supported',
  later: 'beyond 90 days',
};

/** Says what the click did: the push runs in the background, so nothing else changes at once. */
function sendNotice(sync: CorosWorkoutSync) {
  if (!sync.connected) return 'Connect the COROS account or the COROS MCP first.';
  const entries = Object.values(sync.workouts);
  const waiting = entries.filter((entry) => entry.state === 'pending').length;
  const refused = entries.filter((entry) => entry.state === 'error').length;
  if (waiting || refused)
    return `Sending ${waiting + refused} workout(s) in the background; badges update in a minute.`;
  return 'Everything is already on COROS.';
}

function WatchSection({ request }: { request: Request }) {
  const action = useAction();
  const [sync, setSync] = useState<CorosWorkoutSync | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    request('coros', 'workout-sync', {}).then(
      (value) => live && setSync(value),
      (error: unknown) =>
        live && setLoadError(error instanceof Error ? error.message : 'Could not load workouts.'),
    );
    return () => {
      live = false;
    };
  }, [request]);
  const counts = SYNC_STATES.map((state) => ({
    state,
    count: Object.values(sync?.workouts ?? {}).filter((entry) => entry.state === state).length,
  })).filter(({ count }) => count > 0);
  // One refused connection fails many workouts for the same reason: each reason shows once.
  const refusals = new Set(
    Object.values(sync?.workouts ?? {}).flatMap(({ state, message }) =>
      state === 'error' ? message : [],
    ),
  );
  return (
    <section className="coros-section" aria-labelledby="coros-watch">
      <h2 id="coros-watch">Workouts on the watch</h2>
      <p>
        Share up to 90 days of planned workouts. Only titles, dates, steps and exercises are sent.
        Notes stay private.
      </p>
      <details>
        <summary>Which workouts can I send?</summary>
        <p>
          Running and cycling use the sleep connection. Strength, pool swims and timed trail runs
          use Training Hub, which can also move and delete entries sent by Athlete Panel. A green
          watch icon means the workout is on COROS. Red means it is waiting or was refused.
        </p>
      </details>
      {sync && (
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={sync.enabled}
            disabled={action.busy}
            onChange={(event) => {
              const enabled = event.currentTarget.checked;
              void action.run(async () => {
                setSync(await request('coros', 'workout-settings', { enabled }));
                setNotice(enabled ? 'Sending starts within a minute.' : 'Sending is off.');
              });
            }}
          />
          Send planned workouts to the watch (writes to your COROS calendar)
        </label>
      )}
      {sync?.enabled && (
        <p>
          {counts.length
            ? counts.map(({ state, count }) => `${count} ${SYNC_LABELS[state]}`).join(' · ')
            : 'No planned workout from today on.'}
        </p>
      )}
      {sync?.enabled && [...refusals].map((reason) => <p key={reason}>{reason}</p>)}
      {!!sync?.orphans.length && (
        <>
          <p>
            Athlete Panel can no longer remove these workouts. Delete any that remain in your COROS
            calendar.
          </p>
          <ul>
            {/* Two entries can share a day and a title: each one is to be deleted. */}
            {sync.orphans.map((orphan, index) => (
              <li key={`${orphan.date}:${orphan.title}:${index}`}>
                {dateLabel(orphan.date)} · {orphan.title}
              </li>
            ))}
          </ul>
        </>
      )}
      <ErrorMessage error={action.error ?? loadError} />
      <div className="coros-actions">
        <Button
          variant="outline"
          disabled={action.busy || !sync?.enabled}
          onClick={() =>
            void action.run(async () => {
              const next = await request('coros', 'push-workouts', {});
              setSync(next);
              setNotice(sendNotice(next));
            })
          }
        >
          <Send size={15} /> Send now
        </Button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

const bpm = (value: number | null) => (value === null ? 'unknown' : `${value} bpm`);
const zones = (values: number[]) => (values.length ? values.join(', ') : 'none');

function ProfileSection({ request, onApplied }: { request: Request; onApplied: () => void }) {
  const action = useAction();
  const [suggestion, setSuggestion] = useState<CorosProfileSuggestion | null>(null);
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    let live = true;
    request('coros', 'profile-suggestion', {}).then(
      (value) => live && setSuggestion(value),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [request]);
  if (!suggestion) return null;
  const { coros, profile } = suggestion;
  const differs =
    (coros.restingHeartRateBpm !== null &&
      coros.restingHeartRateBpm !== profile.restingHeartRateBpm) ||
    (coros.runningZones.length > 0 && zones(coros.runningZones) !== zones(profile.runningZones));
  return (
    <section className="coros-section" aria-labelledby="coros-profile">
      <h2 id="coros-profile">Heart rate in the profile</h2>
      <p>
        Resting heart rate is the average of the last 7 days on COROS. Running zones follow the
        COROS threshold heart rate ({bpm(suggestion.thresholdHeartRateBpm)}): zone 1 up to 90 %,
        then 95 %, 102 % and 106 %. Cycling zones and maximum heart rate are not changed.
      </p>
      <dl className="coros-profile-values">
        <dt>Resting heart rate</dt>
        <dd>
          COROS {bpm(coros.restingHeartRateBpm)} · profile {bpm(profile.restingHeartRateBpm)}
        </dd>
        <dt>Running zones (upper bounds, bpm)</dt>
        <dd>
          COROS {zones(coros.runningZones)} · profile {zones(profile.runningZones)}
        </dd>
      </dl>
      <ErrorMessage error={action.error} />
      {applied && !differs && <p role="status">The profile now uses the COROS values.</p>}
      <div className="coros-actions">
        <Button
          variant="outline"
          disabled={action.busy || !differs}
          onClick={() =>
            void action.run(async () => {
              setSuggestion(await request('coros', 'apply-profile', {}));
              setApplied(true);
              onApplied();
            })
          }
        >
          <HeartPulse size={15} /> Use COROS values
        </Button>
      </div>
    </section>
  );
}

function SyncSection({
  status,
  request,
  onStatus,
}: {
  status: CorosStatus;
  request: Request;
  onStatus: (s: CorosStatus) => void;
}) {
  const action = useAction();
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const run = (mode: 'recent' | 'history') =>
    void action.run(async () => {
      const started = Date.now();
      onStatus(await request('coros', 'sync', { mode }));
      setRequestedAt(started);
    });
  const syncing = !status.paused && syncActive(status);
  const progress = syncProgress(status, requestedAt);
  return (
    <section className="coros-section" aria-labelledby="coros-sync">
      <h2 id="coros-sync">Training Hub</h2>
      <p>
        <bdi>{status.email ?? 'Account connected'}</bdi>
        {status.region && ' · ' + status.region.toUpperCase()}
      </p>
      <div className="import-actions">
        <Button
          variant={status.paused ? 'outline' : 'default'}
          disabled={action.busy || syncing || status.paused}
          onClick={() => run('recent')}
        >
          <RefreshCw className={syncing ? 'spin' : undefined} size={15} />
          {syncing ? 'Syncing…' : 'Sync now'}
        </Button>
        <Button
          variant={status.paused ? 'default' : 'outline'}
          disabled={action.busy}
          onClick={() =>
            action.run(async () => {
              onStatus(await request('coros', 'pause', { paused: !status.paused }));
            })
          }
        >
          {status.paused ? <Play size={15} /> : <Pause size={15} />}
          {status.paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      <ErrorMessage error={action.error} />
      <ErrorMessage error={status.lastError} />
      {status.paused ? (
        <p>
          Imports and workout sharing are paused.{' '}
          {status.lastError && 'Check your Training Hub sign-in before resuming.'}
        </p>
      ) : (
        status.lastError &&
        !syncing && <p>Retry with Sync now or import a missing activity from a FIT file.</p>
      )}
      {progress.state !== 'idle' && (
        <p className="coros-progress" role="status" data-state={progress.state}>
          {progress.state === 'done' ? (
            <CircleCheck size={15} />
          ) : (
            <LoaderCircle className="spin" size={15} />
          )}
          {progress.text}
        </p>
      )}
      <dl className="coros-history">
        <div>
          <dt>History</dt>
          <dd>
            {status.historyDone ? 'Scan complete' : 'Scan incomplete'}
            {status.earliestDate && (
              <> · From {dateLabel(status.earliestDate, { dateStyle: 'medium' })}</>
            )}
          </dd>
        </div>
        {status.job && (
          <div>
            <dt>Last job</dt>
            <dd>
              {status.job.kind === 'coros-history' ? 'History' : 'Recent'} · {status.job.status}
              {status.job.label && ` · ${status.job.label}`}
            </dd>
          </div>
        )}
      </dl>
      <p>Sync now checks the last 30 days. For older changes, re-import history.</p>
      <div>
        <Button
          variant="outline"
          disabled={action.busy || syncing || status.paused}
          onClick={() => run('history')}
        >
          Re-import history
        </Button>
      </div>
    </section>
  );
}

export default function CorosPage({ data, request, refresh }: PluginPageProps) {
  const [status, setStatus] = useState<CorosStatus | null>(null);
  const action = useAction();
  const confirm = useConfirm();
  const sequence = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : (sleepNotices[new URLSearchParams(window.location.search).get('sleep') ?? ''] ?? ''),
  );
  function accept(next: CorosStatus) {
    sequence.current++;
    setStatus(next);
    setLoadError(null);
    setNotice('');
  }
  const zone = data.profile?.timezone;
  const active = !!status && !status.paused && syncActive(status);
  // The official MCP works alone: sleep and workouts do not need the account password.
  const anyConnection = !!status && (status.connected || status.sleep.connected);
  const fetchStatus = useCallback(async () => {
    const revision = ++sequence.current;
    try {
      const next = await request('coros', 'status', {});
      if (sequence.current === revision) {
        setStatus(next);
        setLoadError(null);
      }
    } catch (error) {
      if (sequence.current === revision)
        setLoadError(error instanceof Error ? error.message : 'Could not load COROS status.');
    }
  }, [request]);
  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);
  useEffect(() => {
    if (!anyConnection) return;
    // Poll fast while a job runs so the Sync button follows it closely.
    const timer = setInterval(
      () => {
        if (!document.hidden) void fetchStatus();
      },
      active ? 2000 : 10000,
    );
    return () => clearInterval(timer);
  }, [anyConnection, active, fetchStatus]);
  const lastActivities = useRef<number | null>(null);
  useEffect(() => {
    if (status && lastActivities.current !== null && lastActivities.current !== status.activities)
      void refresh();
    lastActivities.current = status?.activities ?? null;
  }, [status, refresh]);

  const sleep = status && (
    <SleepSection key="sleep" status={status} request={request} onStatus={accept} zone={zone} />
  );
  return (
    <div className="import-page coros-page">
      <PageHeader
        title="COROS"
        actions={
          <>
            {status && (
              <ImportConnection connected={anyConnection} paused={status.paused}>
                {status.paused
                  ? 'Imports paused'
                  : status.connected
                    ? 'Training Hub connected'
                    : status.sleep.connected
                      ? 'Sleep connected'
                      : 'No account connected'}
              </ImportConnection>
            )}
            {loadError && (
              <Button variant="outline" onClick={() => void fetchStatus()}>
                Retry status
              </Button>
            )}
          </>
        }
      />
      {notice && <p role="status">{notice}</p>}
      <ErrorMessage error={loadError} />
      {!status && !loadError && <p role="status">Loading COROS status…</p>}
      {status && (
        <>
          {(anyConnection || status.activities > 0 || status.healthDays > 0) && (
            <ImportSummary label="COROS imports">
              {status.connected && (
                <div>
                  <dt>Last activity sync</dt>
                  <dd>
                    <ImportTime value={status.lastSync} zone={zone} />
                  </dd>
                </div>
              )}
              {status.sleep.connected && (
                <div>
                  <dt>Last sleep sync</dt>
                  <dd>
                    <ImportTime value={status.sleep.lastSync} zone={zone} />
                  </dd>
                </div>
              )}
              <div>
                <dt>Saved activities</dt>
                <dd>{status.activities}</dd>
              </div>
              <div>
                <dt>Health days</dt>
                <dd>{status.healthDays}</dd>
              </div>
            </ImportSummary>
          )}
          <div className="import-layout">
            {status.connected && (
              <SyncSection status={status} request={request} onStatus={accept} />
            )}
            <div key="file-and-sleep">
              {status.sleep.connected && sleep}
              <FitImport onImported={() => void Promise.all([fetchStatus(), refresh()])} />
              {!status.sleep.connected && sleep}
            </div>
            {!status.connected && (
              <section className="coros-section">
                <h2>Sync activities</h2>
                <ConnectForm request={request} onSaved={accept} />
              </section>
            )}
          </div>
          {anyConnection && <WatchSection key={String(status.sleep.connected)} request={request} />}
          {status.connected && (
            <>
              <ProfileSection request={request} onApplied={() => void refresh()} />
              <div className="import-remove">
                <p>
                  Disconnecting removes Training Hub and any sleep authorization. Imported data
                  stays here.
                </p>
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={async () => {
                    if (await confirm(disconnectCoros, 'Disconnect'))
                      await action.run(async () =>
                        accept(await request('coros', 'disconnect', {})),
                      );
                  }}
                >
                  <Unplug size={15} /> Disconnect
                </Button>
              </div>
              <ErrorMessage error={action.error} />
            </>
          )}
        </>
      )}
    </div>
  );
}
