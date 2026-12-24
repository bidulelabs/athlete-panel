'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import {
  Alert,
  Button,
  dateLabel,
  dateTimeLabel,
  ErrorMessage,
  PageHeader,
  useAction,
  useConfirm,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IgpsportConnectionForm } from './connection-form';
import { FitFileImport } from './fit-import';
import { IgpsportOnboarding } from './onboarding-contribution';
import { connectionLabel, credentialLabel, runLabel, unimportedLabel } from './page-status';
import './page.css';

export const contributions = {
  connection: IgpsportOnboarding,
};

function ImportSummary({ status, zone }: { status: IgpsportStatus; zone?: string }) {
  const run = runLabel(status);
  const unimported = unimportedLabel(status);
  return (
    <section className="igpsport-section" aria-labelledby="igpsport-connection">
      <h2 id="igpsport-connection">Connection and sync</h2>
      <dl className="igpsport-summary">
        <div>
          <dt>Connection</dt>
          <dd>{connectionLabel(status)}</dd>
        </div>
        <div>
          <dt>Credential kept</dt>
          <dd>{credentialLabel(status)}</dd>
        </div>
        <div>
          <dt>Last sync</dt>
          <dd>
            {status.lastSyncAt ? (
              <time dateTime={status.lastSyncAt}>{dateTimeLabel(status.lastSyncAt, zone)}</time>
            ) : (
              'No ride read yet'
            )}
          </dd>
        </div>
        <div>
          <dt>Imported dates</dt>
          <dd>
            {status.importedFrom && status.importedTo
              ? `${dateLabel(status.importedFrom)} – ${dateLabel(status.importedTo)}`
              : 'No rides imported yet'}
          </dd>
        </div>
        <div>
          <dt>Known rides</dt>
          <dd>{status.knownRides}</dd>
        </div>
      </dl>
      {status.syncing && <p role="status">A sync is queued or running.</p>}
      {run && <p>Last run · {run}</p>}
      {unimported && <p className="igpsport-attention">{unimported}</p>}
      <ErrorMessage error={status.error} />
      {status.lastRun?.issues.length ? (
        <details>
          <summary>Rides that did not import ({status.lastRun.failed})</summary>
          <ul>
            {status.lastRun.issues.map((issue, index) => (
              <li key={index}>{issue}</li>
            ))}
          </ul>
          <p>Import those rides from the computer over USB below.</p>
        </details>
      ) : null}
    </section>
  );
}

export default function IgpsportPage({ data, request, refresh }: PluginPageProps) {
  const confirm = useConfirm();
  const [status, setStatus] = useState<IgpsportStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const action = useAction();
  const sequence = useRef(0);
  const accept = (next: IgpsportStatus) => {
    sequence.current++;
    setStatus(next);
    setLoadError(null);
  };
  const fetchStatus = useCallback(async () => {
    const revision = ++sequence.current;
    try {
      const next = await request('igpsport', 'status', {});
      if (revision === sequence.current) {
        setStatus(next);
        setLoadError(null);
      }
    } catch (error) {
      if (revision === sequence.current)
        setLoadError(error instanceof Error ? error.message : 'Could not load iGPSPORT status.');
    }
  }, [request]);

  useEffect(() => {
    void fetchStatus();
    return () => {
      sequence.current++;
    };
  }, [fetchStatus]);
  useEffect(() => {
    if (!status?.syncing) return;
    const timer = setInterval(() => {
      if (!document.hidden && !action.busy) void fetchStatus();
    }, 10_000);
    return () => clearInterval(timer);
  }, [status?.syncing, action.busy, fetchStatus]);

  return (
    <div className="igpsport-page">
      <PageHeader
        title="iGPSPORT"
        description="Import rides and original FIT files from an iGPSPORT bike computer."
        actions={
          <Button variant="outline" disabled={action.busy} onClick={() => void fetchStatus()}>
            <RefreshCw size={15} /> Refresh status
          </Button>
        }
      />
      <Alert role="note" className="callout">
        iGPSPORT publishes no self-service API. This import uses the endpoints its own site and app
        use, so it can stop working without notice. Importing FIT files from the computer over USB
        never depends on them.
      </Alert>
      <ErrorMessage error={loadError || action.error} />
      {!status && !loadError && <p role="status">Loading iGPSPORT status…</p>}
      {status && (
        <>
          <ImportSummary status={status} zone={data.profile?.timezone} />
          {status.connected ? (
            <section className="igpsport-section" aria-labelledby="igpsport-controls">
              <h2 id="igpsport-controls">Import controls</h2>
              <div className="igpsport-actions">
                <Button
                  disabled={action.busy || status.paused}
                  onClick={() =>
                    action.run(async () => {
                      await request('igpsport', 'sync', {});
                      await fetchStatus();
                      setNotice('Sync queued. Keep the worker running.');
                    })
                  }
                >
                  Sync latest rides
                </Button>
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      await request('igpsport', 'pause', { paused: !status.paused });
                      await fetchStatus();
                      setNotice(status.paused ? 'Import resumed.' : 'Import paused.');
                    })
                  }
                >
                  {status.paused ? 'Resume import' : 'Pause import'}
                </Button>
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={async () => {
                    if (
                      !(await confirm(
                        'Remove the saved iGPSPORT password and stop automatic sync? Your imported rides and routes stay in your history.',
                        'Disconnect',
                      ))
                    )
                      return;
                    await action.run(async () => {
                      accept(await request('igpsport', 'disconnect', {}));
                      setNotice(
                        'Disconnected. The stored credential is gone; imported rides stay in your history.',
                      );
                    });
                  }}
                >
                  Disconnect
                </Button>
              </div>
            </section>
          ) : (
            <section className="igpsport-section" aria-labelledby="igpsport-connect">
              <h2 id="igpsport-connect">Connect the account</h2>
              <IgpsportConnectionForm
                request={request}
                onConnected={async () => {
                  await fetchStatus();
                  await refresh();
                  setNotice(
                    'Connected. Your password is stored encrypted on this server so sync can sign in again. Keep the worker running.',
                  );
                }}
              />
            </section>
          )}
          <FitFileImport onImported={fetchStatus} />
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </div>
  );
}
