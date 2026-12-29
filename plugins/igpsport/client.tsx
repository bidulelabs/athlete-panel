'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import {
  ImportConnection,
  useImportStatus,
  ImportSummary,
  ImportTime,
  Button,
  dateLabel,
  ErrorMessage,
  PageHeader,
  useAction,
  useConfirm,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { Pause, Play, RefreshCw, Unplug } from 'lucide-react';
import { useCallback, useState } from 'react';
import { IgpsportConnectionForm } from './connection-form';
import { FitFileImport } from './fit-import';
import { IgpsportOnboarding } from './onboarding-contribution';
import { credentialLabel, runLabel, unimportedLabel } from './page-status';
import './page.css';

export const contributions = {
  connection: IgpsportOnboarding,
};

function RideSummary({ status, zone }: { status: IgpsportStatus; zone?: string }) {
  const run = runLabel(status);
  const unimported = unimportedLabel(status);
  const { importedFrom, importedTo, lastRun } = status;
  const full = { dateStyle: 'medium' } as const;
  return (
    <>
      <ImportSummary label="Ride imports">
        {status.connected && (
          <div>
            <dt>Last ride sync</dt>
            <dd>
              {status.lastSyncAt ? (
                <ImportTime value={status.lastSyncAt} zone={zone} />
              ) : (
                'No rides read yet'
              )}
            </dd>
          </div>
        )}
        {status.connected && (
          <div>
            <dt>Account import dates</dt>
            <dd>
              {importedFrom && importedTo
                ? importedFrom === importedTo
                  ? dateLabel(importedFrom, full)
                  : `${dateLabel(importedFrom, full)} – ${dateLabel(importedTo, full)}`
                : 'No dates recorded'}
            </dd>
          </div>
        )}
        <div>
          <dt>Saved rides</dt>
          <dd>{status.knownRides}</dd>
        </div>
        {run && (
          <div className="import-batch">
            <dt>Last run</dt>
            <dd>{run}</dd>
          </div>
        )}
      </ImportSummary>
      {status.syncing && !status.paused && <p role="status">Ride sync is queued or running.</p>}
      <ErrorMessage error={status.error} />
      {status.error && !status.paused && !status.syncing && !unimported && (
        <p>Try Sync latest rides again, or import missing rides over USB.</p>
      )}
      {status.paused && (
        <p>
          {status.error
            ? 'Check your account before resuming. To change the password, disconnect and sign in again.'
            : 'Resume import to sync rides automatically.'}{' '}
          USB import is still available.
        </p>
      )}
      {unimported && <p className="igpsport-attention">{unimported}</p>}
      {lastRun?.issues.length ? (
        <details className="igpsport-issues">
          <summary>Rides that did not import in the last run ({lastRun.failed})</summary>
          <ul>
            {lastRun.issues.map((issue, index) => (
              <li key={index}>{issue}</li>
            ))}
          </ul>
          {lastRun.failed > lastRun.issues.length && (
            <p>
              Showing {lastRun.issues.length} of {lastRun.failed} issues.
            </p>
          )}
        </details>
      ) : null}
    </>
  );
}

export default function IgpsportPage({ data, request, refresh }: PluginPageProps) {
  const confirm = useConfirm();
  const [notice, setNotice] = useState('');
  const action = useAction();
  const { status, loadError, accept, fetchStatus } = useImportStatus(
    useCallback(() => request('igpsport', 'status', {}), [request]),
    (value) => (value.syncing && !action.busy ? 10_000 : null),
  );

  const togglePause = () =>
    status &&
    action.run(async () => {
      const { paused } = await request('igpsport', 'pause', { paused: !status.paused });
      accept({ ...status, paused });
      await fetchStatus();
      setNotice('');
    });
  return (
    <div className="import-page igpsport-page">
      <PageHeader
        title="iGPSPORT"
        actions={
          <>
            {status && (
              <ImportConnection connected={status.connected} paused={status.paused}>
                {status.connected
                  ? status.paused
                    ? 'Imports paused'
                    : 'Account connected'
                  : 'No account connected'}
              </ImportConnection>
            )}
            {(status?.connected || loadError) && (
              <div className="import-actions">
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={() => action.run(fetchStatus)}
                >
                  <RefreshCw size={15} /> Refresh status
                </Button>
                {status?.connected &&
                  (status.paused ? (
                    <Button disabled={action.busy} onClick={togglePause}>
                      <Play size={15} /> Resume import
                    </Button>
                  ) : (
                    <Button
                      disabled={action.busy || status.syncing}
                      onClick={() =>
                        action.run(async () => {
                          await request('igpsport', 'sync', {});
                          await fetchStatus();
                          setNotice('');
                        })
                      }
                    >
                      {status.syncing ? 'Sync in progress' : 'Sync latest rides'}
                    </Button>
                  ))}
              </div>
            )}
          </>
        }
      />
      <ErrorMessage error={loadError || action.error} />
      {!status && !loadError && <p role="status">Loading iGPSPORT status…</p>}
      {status && (
        <>
          {(status.connected || status.knownRides > 0 || status.unimportedRides > 0) && (
            <RideSummary status={status} zone={data.profile?.timezone} />
          )}
          {notice && <p role="status">{notice}</p>}
          <div className="import-layout">
            <FitFileImport onImported={fetchStatus} />
            <section className="igpsport-section" aria-labelledby="igpsport-account">
              <h2 id="igpsport-account">
                {status.connected ? 'Ride sync' : 'Sync rides automatically'}
              </h2>
              {status.connected && (
                <>
                  <strong>
                    <bdi>{status.accountLabel ?? 'Account connected'}</bdi>
                  </strong>
                  <p>{credentialLabel(status)}</p>
                  {!status.paused && (
                    <Button variant="outline" disabled={action.busy} onClick={togglePause}>
                      <Pause size={15} /> Pause import
                    </Button>
                  )}
                </>
              )}
              <p>
                Account sync uses the iGPSPORT website’s unofficial API and may stop working. You
                can always import FIT files over USB.
              </p>
              {!status.connected && (
                <IgpsportConnectionForm
                  request={request}
                  onConnected={async (next) => {
                    accept(next);
                    await refresh();
                    setNotice(
                      'Account connected. Keep the background worker running to import rides.',
                    );
                  }}
                />
              )}
            </section>
          </div>
          {status.connected && (
            <div className="import-remove">
              <p>
                Disconnecting erases the saved password. Imported rides and routes stay in your
                history.
              </p>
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
                    setNotice('Disconnected. Imported rides stay in your history.');
                  });
                }}
              >
                <Unplug size={15} /> Disconnect
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
