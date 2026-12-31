'use client';

import type { AppleHealthStatus } from '@athlete-panel/contracts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  dateLabel,
  dateTimeLabel,
  ErrorMessage,
  PageHeader,
  ImportSummary,
  useImportStatus,
  useWorkspace,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  Clock3,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { PhoneSetup, RetryHelp, appleHealthConnectionLabel } from './phone-setup';
import { AppleHealthOnboarding } from './onboarding-contribution';
import { HeartReviewPanel } from './heart-review-panel';
import { AppleActivityZones } from './activity-zones';
import { isStravaSource } from './workout-copies';
import './page.css';

export const contributions = {
  connection: AppleHealthOnboarding,
  'heart-rate-zones': AppleActivityZones,
};

function ConnectionState({ status }: { status: AppleHealthStatus }) {
  const tested = status.connected && !!status.testedAt;
  const Icon = tested ? CircleCheck : status.connected ? Clock3 : CircleMinus;
  return (
    <span role="status" className="apple-connection" data-tested={tested}>
      <Icon aria-hidden="true" size={17} />
      {status.connected ? appleHealthConnectionLabel(status) : 'Not connected'}
    </span>
  );
}

function importedDates({ importedFrom: from, importedTo: to }: AppleHealthStatus) {
  if (!from || !to) return 'No dates yet';
  const full = { dateStyle: 'medium' } as const;
  if (from === to) return dateLabel(from, full);
  const start = from.slice(0, 4) === to.slice(0, 4) ? dateLabel(from) : dateLabel(from, full);
  return `${start} – ${dateLabel(to, full)}`;
}

function UploadIssues({
  label,
  count,
  messages,
}: {
  label: string;
  count: number;
  messages: string[];
}) {
  if (!count) return null;
  return (
    <details className="apple-issues">
      <summary>
        <CircleAlert aria-hidden="true" size={17} />
        {label} ({count})
        <ChevronDown aria-hidden="true" size={16} />
      </summary>
      <ul>
        {messages.map((message, index) => (
          <li key={index}>{message}</li>
        ))}
      </ul>
      {count > messages.length && (
        <p>
          Showing {messages.length} of {count} issues.
        </p>
      )}
    </details>
  );
}

function ImportStatus({ status, zone }: { status: AppleHealthStatus; zone?: string }) {
  const { lastBatch, lastUploadAt, unresolvedIssues } = status;
  return (
    <>
      {(status.connected || lastBatch) && (
        <ImportSummary label="Workout imports">
          {status.connected && (
            <>
              <div>
                <dt>Last workout upload</dt>
                <dd>
                  {lastUploadAt ? (
                    <time dateTime={lastUploadAt}>{dateTimeLabel(lastUploadAt, zone)}</time>
                  ) : (
                    'Waiting for workouts'
                  )}
                </dd>
              </div>
              <div>
                <dt>Imported dates</dt>
                <dd>{importedDates(status)}</dd>
              </div>
            </>
          )}
          {lastBatch && (
            <div className="import-batch">
              <dt>Last batch</dt>
              <dd>
                {lastBatch.imported} saved · {lastBatch.removed} removed · {lastBatch.excluded}{' '}
                excluded
              </dd>
            </div>
          )}
        </ImportSummary>
      )}
      <ErrorMessage error={status.error} />
      <UploadIssues label="Unresolved workout issues" {...unresolvedIssues} />
      {lastBatch && (
        <UploadIssues
          label="Issues in last batch"
          count={lastBatch.issueCount}
          messages={lastBatch.issues}
        />
      )}
    </>
  );
}

function PhonePanel({
  status,
  tokenVisible,
  children,
}: {
  status: AppleHealthStatus;
  tokenVisible: boolean;
  children: ReactNode;
}) {
  return (
    <section className="apple-phone" aria-label="iPhone sync">
      {status.connected && (
        <>
          <h2>Sync for Health</h2>
          <p>
            {!status.testedAt ? (
              <>
                On your iPhone, open Sync for Health and tap <strong>Test connection</strong>.
              </>
            ) : (
              <>
                Tap <strong>Sync now</strong> in the iPhone app to send new workouts. Refresh here
                to check what arrived.
              </>
            )}
          </p>
        </>
      )}
      <details className="apple-setup-fold" open={!status.connected || tokenVisible}>
        <summary>
          <Smartphone size={18} aria-hidden="true" />
          Set up the iPhone
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        {children}
      </details>
      {status.connected && <SyncHelp />}
    </section>
  );
}

function SyncHelp() {
  return (
    <details className="apple-sync-help">
      <summary>
        <CircleHelp size={18} aria-hidden="true" />
        Missing workouts?
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <p>
        In Sync for Health, check that Workouts access is on. If the recording app appears here,
        make sure it’s included.
      </p>
      <RetryHelp />
    </details>
  );
}

function ExcludeSourceDialog({
  name,
  exclude,
  onClose,
  trigger,
}: {
  name: string;
  exclude: () => Promise<void>;
  onClose: () => void;
  trigger: HTMLButtonElement;
}) {
  const action = useAction();
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !action.busy) onClose();
      }}
    >
      <AlertDialogContent
        className="ui-confirm apple-source-confirm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
      >
        <AlertDialogTitle>
          Exclude <bdi>{name}</bdi>?
        </AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="apple-source-effects">
            <p>
              Athlete Panel will stop importing from this source and remove its workouts from your
              calendar and totals.{isStravaSource(name) && ' This includes Strava-only workouts.'}
            </p>
            <p>
              Directly linked sessions return to <strong>Planned</strong>. Athlete Panel also
              removes this source’s routes and heart-rate readings.
            </p>
            <p>
              Apple Health on your iPhone stays unchanged. To restore available workouts, choose{' '}
              <strong>Include</strong>, then <strong>Resend the whole history</strong> in Sync for
              Health.
            </p>
          </div>
        </AlertDialogDescription>
        <ErrorMessage error={action.error} />
        <div className="ui-confirm-actions">
          <AlertDialogCancel disabled={action.busy}>Cancel</AlertDialogCancel>
          <Button
            variant="danger"
            disabled={action.busy}
            onClick={() => action.run(exclude, onClose)}
          >
            {action.busy ? 'Excluding…' : 'Exclude source'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RecordingSources({
  status,
  action,
  notice,
  onSource,
}: {
  status: AppleHealthStatus;
  action: ReturnType<typeof useAction>;
  notice: { name: string; message: string } | null;
  onSource: (name: string, excluded: boolean) => Promise<void>;
}) {
  const [target, setTarget] = useState<{ name: string; trigger: HTMLButtonElement } | null>(null);
  const strava = status.sources.filter(({ name }) => isStravaSource(name));
  return (
    <section className="apple-sources" aria-labelledby="apple-sources">
      <h2 id="apple-sources">Recording sources</h2>
      <p>
        {!strava.length
          ? 'Choose which apps can import workouts through Apple Health.'
          : strava.every(({ excluded }) => excluded)
            ? 'Strava is excluded. Include it to import workouts recorded only with Strava.'
            : 'Keep Strava and your recording app included. Athlete Panel counts matching workouts once and keeps independent Strava sessions.'}
      </p>
      <ul className="apple-source-list">
        {status.sources.map(({ name, excluded }) => (
          <li key={name}>
            <strong>
              <bdi>{name}</bdi>
            </strong>
            <span className="apple-source-state" data-excluded={excluded}>
              {excluded ? (
                <CircleMinus size={15} aria-hidden="true" />
              ) : (
                <CircleCheck size={15} aria-hidden="true" />
              )}
              {excluded ? 'Excluded' : 'Included'}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={action.busy}
              aria-label={`${excluded ? 'Include' : 'Exclude'} ${name}`}
              aria-haspopup={excluded ? undefined : 'dialog'}
              onClick={(event) => {
                if (excluded) void action.run(() => onSource(name, false));
                else {
                  action.setError(null);
                  setTarget({ name, trigger: event.currentTarget });
                }
              }}
            >
              {excluded ? 'Include' : 'Exclude'}
            </Button>
            {notice?.name === name && (
              <p className="apple-feedback" role="status">
                {notice.message}
              </p>
            )}
          </li>
        ))}
      </ul>
      {target && (
        <ExcludeSourceDialog
          name={target.name}
          trigger={target.trigger}
          exclude={() => onSource(target.name, true)}
          onClose={() => setTarget(null)}
        />
      )}
    </section>
  );
}

function useAppleImport({ request, refresh }: PluginPageProps) {
  const manual = useAction();
  const action = useAction();
  const {
    status,
    loadError,
    accept: acceptStatus,
    fetchStatus,
  } = useImportStatus(
    useCallback(() => request('apple-health', 'status', {}), [request]),
    (value) => (value.connected && !action.busy && !manual.busy ? 10_000 : null),
  );
  useEffect(() => {
    if (status?.recordsHistoryVersion !== undefined) void refresh();
  }, [status?.recordsHistoryVersion, refresh]);

  return {
    status,
    loadError,
    acceptStatus,
    action,
    refreshing: manual.busy,
    refreshStatus: () => manual.run(fetchStatus),
  };
}

function ImportHeader({
  sync,
  tokenVisible,
}: {
  sync: ReturnType<typeof useAppleImport>;
  tokenVisible: boolean;
}) {
  const { envelope } = useWorkspace();
  const activities = envelope.plugins.some((p) => p.id === 'activity-records' && p.enabled);
  const { status, loadError, action, refreshing, refreshStatus } = sync;
  const paired = status?.connected;
  return (
    <PageHeader
      title="Apple Health"
      actions={
        <>
          {status && <ConnectionState status={status} />}
          {(paired || loadError) && (
            <div className="apple-sync-actions">
              <Button
                variant="outline"
                disabled={action.busy || refreshing}
                aria-label="Refresh status"
                aria-busy={refreshing}
                onClick={refreshStatus}
              >
                <RefreshCw className={refreshing ? 'spin' : undefined} size={15} />
                {refreshing ? 'Refreshing…' : 'Refresh status'}
              </Button>
              {activities &&
                paired &&
                status.lastUploadAt &&
                (!tokenVisible || status.testedAt) && (
                  <Button asChild>
                    <a href="/activities">
                      View activities <ArrowRight size={16} aria-hidden="true" />
                    </a>
                  </Button>
                )}
            </div>
          )}
        </>
      }
    />
  );
}

export default function AppleHealthPage(props: PluginPageProps) {
  const { request, data } = props;
  const sync = useAppleImport(props);
  const { status, loadError, acceptStatus, action } = sync;
  const [notice, setNotice] = useState<{ name: string; message: string } | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [reviewId, setReviewId] = useState<string>();
  const paired = status?.connected;
  const setupFirst = !paired || token !== null;
  const sources = status && status.sources.length > 0 && (
    <RecordingSources
      status={status}
      action={action}
      notice={notice}
      onSource={async (name, excluded) => {
        setNotice(null);
        acceptStatus(await request('apple-health', 'set-source', { name, excluded }));
        setNotice({
          name,
          message: excluded
            ? `${name} excluded. Review previous links in Training plans → Recent changes.`
            : `${name} included. To restore older workouts, use Resend the whole history in Sync for Health on your iPhone.`,
        });
      }}
    />
  );
  return (
    <div className="apple-health-page">
      <ImportHeader sync={sync} tokenVisible={!!token} />
      <ErrorMessage error={loadError || action.error} />
      {!status && !loadError && <p role="status">Loading Apple Health status…</p>}
      {status && (
        <>
          <ImportStatus status={status} zone={data.profile?.timezone} />
          {status.heartRateReviews && status.heartRateReviews.length > 0 && (
            <section className="apple-heart-reminders" aria-label="Heart-rate readings to review">
              <h2>Heart-rate readings to review</h2>
              <p>
                These sensors sent readings separately from the workout. Unmatched readings expire
                after 48 hours.
              </p>
              {status.heartRateReviews.map(({ activityId, startedAt, expiresAt }) => (
                <div key={activityId}>
                  <Button
                    variant="outline"
                    aria-expanded={activityId === reviewId}
                    onClick={() =>
                      setReviewId((id) => (id === activityId ? undefined : activityId))
                    }
                  >
                    Review {dateTimeLabel(startedAt, data.profile?.timezone)}
                  </Button>
                  {activityId !== reviewId && (
                    <span>Expires from {dateTimeLabel(expiresAt, data.profile?.timezone)}</span>
                  )}
                  {activityId === reviewId && (
                    <HeartReviewPanel
                      activityId={activityId}
                      request={request}
                      zone={data.profile?.timezone}
                    />
                  )}
                </div>
              ))}
            </section>
          )}
          {disconnected && !paired && (
            <p className="apple-feedback" role="status">
              Disconnected. Imported workouts are still in your history.
            </p>
          )}
          <div className="apple-health-content" data-setup={setupFirst || !sources}>
            {!setupFirst && sources}
            <PhonePanel status={status} tokenVisible={!!token}>
              <PhoneSetup
                status={status}
                token={token}
                busy={action.busy}
                showRetryHelp={false}
                onIssue={() =>
                  action.run(async () => {
                    const result = await request('apple-health', 'issue-token', {});
                    setToken(result.token);
                    acceptStatus(result.status);
                    setNotice(null);
                    setDisconnected(false);
                  })
                }
                onDisconnect={() =>
                  action.run(async () => {
                    acceptStatus(await request('apple-health', 'disconnect', {}));
                    setToken(null);
                    setNotice(null);
                    setDisconnected(true);
                  })
                }
              />
            </PhonePanel>
            {setupFirst && sources}
          </div>
        </>
      )}
    </div>
  );
}
