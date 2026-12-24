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
  dateTimeLabel,
  ErrorMessage,
  Field,
  Input,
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
  'Remove saved COROS credentials and stop sync? Imported data stays here. Remove previously sent workouts in the COROS app if needed.';

function ConnectionGuide({
  onboarding,
  request,
  data,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const [status, setStatus] = useState<CorosStatus>();
  const [error, setError] = useState<string>();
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
  }, [request, files]);
  if (!onboarding) return null;
  if (files) return <FitImport onImported={onboarding.onRefresh} onBusy={onboarding.onBusy} />;
  if (!status) return <span role="status">{error ?? 'Checking COROS…'}</span>;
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
        pause={
          status.connected
            ? {
                paused: status.paused,
                change: async (paused) => setStatus(await request('coros', 'pause', { paused })),
              }
            : undefined
        }
        disconnectLabel="Disconnect COROS"
        detail={disconnectCoros}
        disconnect={() => request('coros', 'disconnect', {})}
      />
    );
  if (onboarding.method === 'sleep')
    return (
      <SleepSection
        status={status}
        request={request}
        onStatus={setStatus}
        onBusy={onboarding.onBusy}
        zone={data.profile?.timezone}
      />
    );
  if (status.connected) return <p role="status">COROS is connected.</p>;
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
  connected: 'Sleep data connected. The first import starts within a minute.',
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
        The password is checked with COROS, then only its hash is stored, encrypted, on your
        instance. COROS has no official API for activities: this uses the Training Hub web API.
      </p>
      <ErrorMessage error={action.error} />
      <Button type="submit" disabled={action.busy || !email || !password}>
        Connect COROS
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
        Export a .fit file from the COROS app or Training Hub. It replaces the summary imported from
        the API for the same activity and adds the maximum heart rate.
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
          void action.run(async () => {
            onBusy?.(true);
            try {
              let created = 0;
              for (const file of files) if ((await uploadFit(file)).created) created++;
              setNotice(
                `${files.length} file(s) imported, ${created} new activit${created === 1 ? 'y' : 'ies'}.`,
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
          <Upload size={15} /> Choose FIT files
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
      <p>
        These come from the official COROS assistant connection (MCP). Authorize it once with your
        COROS account; the last 7 days are imported every hour. The same connection sends planned
        workouts to the watch. Use one COROS account for both connections.
      </p>
      {status.sleep.connected ? (
        <p>
          Connected
          {status.sleep.lastSync && (
            <> · last import {dateTimeLabel(status.sleep.lastSync, zone)}</>
          )}
        </p>
      ) : null}
      <ErrorMessage error={action.error ?? status.sleep.lastError} />
      <div className="coros-actions">
        <Button
          variant={status.sleep.connected ? 'outline' : 'default'}
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const { url } = await request('coros', 'sleep-authorize', {});
              window.location.assign(url);
            })
          }
        >
          <Moon size={15} />{' '}
          {status.sleep.connected ? 'Reconnect sleep data' : 'Connect sleep data'}
        </Button>
        {status.sleep.connected && (
          <Button variant="ghost" disabled={action.busy} onClick={disconnectSleep}>
            Disconnect sleep data
          </Button>
        )}
      </div>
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
        When on, planned running, cycling, trail, pool swimming and strength workouts of the next 90
        days are sent to the COROS calendar, then to the watch at its next sync. Running and cycling
        go through the official MCP; strength, swimming and trail runs on time go through the
        Training Hub account, which also moves and deletes the entries this app sent. Only the
        title, date, steps and exercises are sent, never your notes. A green watch badge on a
        calendar card means the workout is on COROS; red means it is still waiting or was refused.
      </p>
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
            Athlete Panel can no longer remove these from the COROS calendar: the MCP cannot delete,
            and the Training Hub is not connected, failed or does not show them as sent by Athlete
            Panel, or the MCP was disconnected or connected again. Delete them in the COROS app if
            they are still there:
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
  zone,
}: {
  status: CorosStatus;
  request: Request;
  onStatus: (s: CorosStatus) => void;
  zone?: string;
}) {
  const action = useAction();
  const confirm = useConfirm();
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const run = (operation: 'sync' | 'pause' | 'disconnect', body: object) =>
    void action.run(async () => {
      if (operation === 'sync') setRequestedAt(Date.now());
      onStatus(await request('coros', operation, body as never));
    });
  const syncing = action.busy || syncActive(status);
  const progress = syncProgress(status, requestedAt);
  return (
    <section className="coros-section" aria-labelledby="coros-sync">
      <h2 id="coros-sync">Connection and sync</h2>
      <dl className="coros-summary">
        <div>
          <dt>Account</dt>
          <dd>
            {status.email} ({status.region?.toUpperCase()})
          </dd>
        </div>
        <div>
          <dt>Last sync</dt>
          <dd>{status.lastSync ? dateTimeLabel(status.lastSync, zone) : 'Not yet'}</dd>
        </div>
        <div>
          <dt>History</dt>
          <dd>
            {status.historyDone
              ? `Imported since ${status.earliestDate ? dateLabel(status.earliestDate) : '—'}`
              : 'Importing…'}
          </dd>
        </div>
        <div>
          <dt>Imported</dt>
          <dd>
            {status.activities} activities · {status.healthDays} health days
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
      <ErrorMessage error={status.lastError ?? action.error} />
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
      <div className="coros-actions">
        <Button disabled={syncing || status.paused} onClick={() => run('sync', { mode: 'recent' })}>
          <RefreshCw className={syncing ? 'spin' : undefined} size={15} />
          {syncing ? 'Syncing…' : 'Sync now'}
        </Button>
        <Button
          variant="outline"
          disabled={syncing || status.paused}
          onClick={() => run('sync', { mode: 'history' })}
        >
          Re-import history
        </Button>
        <Button
          variant="outline"
          disabled={action.busy}
          onClick={() => run('pause', { paused: !status.paused })}
        >
          {status.paused ? <Play size={15} /> : <Pause size={15} />}{' '}
          {status.paused ? 'Resume' : 'Pause'}
        </Button>
        <Button
          variant="ghost"
          disabled={action.busy}
          onClick={async () => {
            if (await confirm(disconnectCoros, 'Disconnect')) run('disconnect', {});
          }}
        >
          <Unplug size={15} /> Disconnect
        </Button>
      </div>
    </section>
  );
}

export default function CorosPage({ data, request, refresh }: PluginPageProps) {
  const [status, setStatus] = useState<CorosStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : (sleepNotices[new URLSearchParams(window.location.search).get('sleep') ?? ''] ?? ''),
  );
  const zone = data.profile?.timezone;
  const active = !!status && syncActive(status);
  // The official MCP works alone: sleep and workouts do not need the account password.
  const anyConnection = !!status && (status.connected || status.sleep.connected);
  const fetchStatus = useCallback(async () => {
    try {
      setStatus(await request('coros', 'status', {}));
      setLoadError(null);
    } catch (error) {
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

  return (
    <div className="coros-page">
      <PageHeader
        title="COROS"
        description="Import activities, resting heart rate, HRV and sleep from your COROS watch."
      />
      {notice && <p role="status">{notice}</p>}
      <ErrorMessage error={loadError} />
      {!status && !loadError && <p role="status">Loading COROS status…</p>}
      {status && !status.connected && (
        <section className="coros-section">
          <ConnectForm request={request} onSaved={setStatus} />
        </section>
      )}
      {status?.connected && (
        <>
          <SyncSection status={status} request={request} onStatus={setStatus} zone={zone} />
          <ProfileSection request={request} onApplied={() => void refresh()} />
        </>
      )}
      {status && (
        <SleepSection status={status} request={request} onStatus={setStatus} zone={zone} />
      )}
      {/* Reload the list of previously sent workouts when sleep authorization changes. */}
      {anyConnection && <WatchSection key={String(status.sleep.connected)} request={request} />}
      {status && <FitImport onImported={() => void Promise.all([fetchStatus(), refresh()])} />}
    </div>
  );
}
