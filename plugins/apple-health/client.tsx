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
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneSetup, appleHealthConnectionLabel } from './phone-setup';
import { AppleHealthOnboarding } from './onboarding-contribution';
import { AppleActivityZones } from './activity-zones';
import { isStravaSource } from './workout-copies';
import './page.css';

export const contributions = {
  connection: AppleHealthOnboarding,
  'heart-rate-zones': AppleActivityZones,
};

function ConnectionSummary({ status, zone }: { status: AppleHealthStatus; zone?: string }) {
  return (
    <dl className="apple-summary">
      <div>
        <dt>Connection</dt>
        <dd>{appleHealthConnectionLabel(status)}</dd>
      </div>
      <div>
        <dt>Last workout upload</dt>
        <dd>
          {status.lastUploadAt ? (
            <time dateTime={status.lastUploadAt}>{dateTimeLabel(status.lastUploadAt, zone)}</time>
          ) : (
            'Waiting for workouts'
          )}
        </dd>
      </div>
      <div>
        <dt>Imported dates</dt>
        <dd>
          {status.importedFrom && status.importedTo
            ? `${dateLabel(status.importedFrom)} – ${dateLabel(status.importedTo)}`
            : 'No dates received yet'}
        </dd>
      </div>
    </dl>
  );
}

function ImportStatus({ status, zone }: { status: AppleHealthStatus; zone?: string }) {
  return (
    <section className="apple-health-section" aria-labelledby="apple-connection">
      <h2 id="apple-connection">Connection and sync</h2>
      {status.connected ? <ConnectionSummary status={status} zone={zone} /> : <p>Not connected</p>}
      <ErrorMessage error={status.error} />
      {status.lastBatch && (
        <p>
          Last batch · {status.lastBatch.imported} saved · {status.lastBatch.removed} removed ·{' '}
          {status.lastBatch.excluded} excluded
        </p>
      )}
      {status.lastBatch?.issueCount ? (
        <details>
          <summary>Issues in last batch ({status.lastBatch.issueCount})</summary>
          <ul>
            {status.lastBatch.issues.map((issue, index) => (
              <li key={index}>{issue}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {status.unresolvedIssues.count > 0 && (
        <details>
          <summary>Unresolved workout issues ({status.unresolvedIssues.count})</summary>
          <ul>
            {status.unresolvedIssues.messages.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
          {status.unresolvedIssues.count > status.unresolvedIssues.messages.length && (
            <p>Showing the 10 most recent issues.</p>
          )}
        </details>
      )}
    </section>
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
  onSource,
}: {
  status: AppleHealthStatus;
  action: ReturnType<typeof useAction>;
  onSource: (name: string, excluded: boolean) => Promise<void>;
}) {
  const [target, setTarget] = useState<{ name: string; trigger: HTMLButtonElement } | null>(null);
  return (
    <section className="apple-health-section" aria-labelledby="apple-sources">
      <h2 id="apple-sources">Recording sources</h2>
      <p>
        {status.sources.some(({ name }) => isStravaSource(name))
          ? 'Keep Strava and your recording app included. Matching copies are hidden automatically.'
          : 'Choose which apps can import workouts through Apple Health.'}
      </p>
      <ul className="apple-source-list">
        {status.sources.map(({ name, excluded }) => (
          <li key={name}>
            <div>
              <strong>{name}</strong>
              <span>{excluded ? 'Excluded' : 'Included'}</span>
            </div>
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

export default function AppleHealthPage({ data, request, refresh }: PluginPageProps) {
  const [status, setStatus] = useState<AppleHealthStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const action = useAction();
  const sequence = useRef(0);
  const acceptStatus = (next: AppleHealthStatus) => {
    sequence.current++;
    setStatus(next);
    setLoadError(null);
  };
  const fetchStatus = useCallback(async () => {
    const revision = ++sequence.current;
    try {
      const next = await request('apple-health', 'status', {});
      if (revision === sequence.current) {
        setStatus(next);
        setLoadError(null);
      }
    } catch (error) {
      if (revision === sequence.current)
        setLoadError(
          error instanceof Error ? error.message : 'Could not load Apple Health status.',
        );
    }
  }, [request]);

  useEffect(() => {
    void fetchStatus();
    return () => {
      sequence.current++;
    };
  }, [fetchStatus]);
  useEffect(() => {
    if (status?.recordsHistoryVersion !== undefined) void refresh();
  }, [status?.recordsHistoryVersion, refresh]);
  useEffect(() => {
    if (!status?.connected) return;
    const timer = setInterval(() => {
      if (!document.hidden && !action.busy) void fetchStatus();
    }, 10000);
    return () => clearInterval(timer);
  }, [status?.connected, action.busy, fetchStatus]);

  const notConnected = status !== null && !status.connected;
  return (
    <div className="apple-health-page">
      <PageHeader
        title="Apple Health"
        description="Import Apple Watch workouts from Sync for Health on your iPhone."
        actions={
          !notConnected && (
            <Button variant="outline" disabled={action.busy} onClick={() => void fetchStatus()}>
              <RefreshCw size={15} /> Refresh status
            </Button>
          )
        }
      />
      <ErrorMessage error={loadError || action.error} />
      {!status && !loadError && <p role="status">Loading Apple Health status…</p>}
      {status && (
        <>
          <ImportStatus status={status} zone={data.profile?.timezone} />
          <section className="apple-health-section">
            <details className="apple-setup-fold" open={notConnected || token !== null}>
              <summary>Set up the iPhone</summary>
              <PhoneSetup
                status={status}
                token={token}
                busy={action.busy}
                onIssue={() =>
                  action.run(async () => {
                    const result = await request('apple-health', 'issue-token', {});
                    setToken(result.token);
                    acceptStatus(result.status);
                    setNotice('');
                  })
                }
                onDisconnect={() =>
                  action.run(async () => {
                    acceptStatus(await request('apple-health', 'disconnect', {}));
                    setToken(null);
                    setNotice('Disconnected. Imported workouts are still in your history.');
                  })
                }
              />
            </details>
          </section>
          {status.sources.length > 0 && (
            <RecordingSources
              status={status}
              action={action}
              onSource={async (name, excluded) => {
                setNotice('');
                acceptStatus(await request('apple-health', 'set-source', { name, excluded }));
                setNotice(
                  excluded
                    ? `${name} excluded. Review previous links in Training plans → Recent changes.`
                    : `${name} included. To restore older workouts, use Resend the whole history in Sync for Health on your iPhone.`,
                );
              }}
            />
          )}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </div>
  );
}
