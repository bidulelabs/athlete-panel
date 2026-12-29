'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import {
  ConnectionActions,
  ErrorMessage,
  Button,
  ImportTime,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useCallback, useEffect, useState } from 'react';
import { IgpsportConnectionForm } from './connection-form';
import { FitFileImport } from './fit-import';
import { connectionLabel } from './page-status';

export function IgpsportOnboarding({
  request,
  data,
  onboarding,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const [status, setStatus] = useState<IgpsportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const files = onboarding?.variant === 'setup' && onboarding.method === 'fit';
  const load = useCallback(async () => {
    try {
      setStatus(await request('igpsport', 'status', {}));
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not read iGPSPORT status.');
    }
  }, [request]);
  useEffect(() => {
    if (!files) void load();
  }, [load, files]);
  if (!onboarding) return null;
  if (files) return <FitFileImport onBusy={onboarding.onBusy} onImported={onboarding.onRefresh} />;
  if (!status && onboarding.variant !== 'summary')
    return error ? (
      <>
        <ErrorMessage error={error} />
        <Button variant="outline" onClick={() => void load()}>
          Retry status
        </Button>
      </>
    ) : (
      <p role="status">Checking iGPSPORT…</p>
    );
  if (onboarding.variant === 'manage')
    return status?.connected ? (
      <ConnectionActions
        controls={onboarding}
        summary={
          <>
            <div>
              <dt>Last ride sync</dt>
              <dd>
                {status.lastSyncAt ? (
                  <ImportTime value={status.lastSyncAt} zone={data.profile?.timezone} />
                ) : (
                  'No rides read yet'
                )}
              </dd>
            </div>
            {status.unimportedRides > 0 && (
              <div>
                <dt>Not imported</dt>
                <dd>{status.unimportedRides} · Use FIT files</dd>
              </div>
            )}
            {status.error ? (
              <div>
                <dt>Account sync</dt>
                <dd>Needs attention</dd>
              </div>
            ) : (
              status.syncing && (
                <div>
                  <dt>Account sync</dt>
                  <dd>Queued or running</dd>
                </div>
              )
            )}
          </>
        }
        detail="Remove the saved password. Keep imported rides and routes."
        pause={{
          paused: status.paused,
          change: async (paused) => {
            const result = await request('igpsport', 'pause', { paused });
            setStatus({ ...status, paused: result.paused });
          },
        }}
        disconnect={() => request('igpsport', 'disconnect', {})}
      />
    ) : (
      <ErrorMessage error={error} />
    );
  if (
    onboarding.variant === 'summary' &&
    onboarding.method === 'fit' &&
    status &&
    !status.connected
  )
    return <>File import</>;
  const label = status ? connectionLabel(status) : 'Checking the connection…';
  if (onboarding.variant === 'summary') return <>{error ?? label}</>;
  return (
    <>
      <p role="status">
        {status?.connected ? label : 'Sync rides automatically from your iGPSPORT account.'}
      </p>
      <ErrorMessage error={error} />
      {status?.connected ? (
        <p>
          {status.error ??
            (status.syncing ? (
              'Ride sync is queued or running.'
            ) : status.lastSyncAt ? (
              <>
                Last ride sync ·{' '}
                <ImportTime value={status.lastSyncAt} zone={data.profile?.timezone} />
              </>
            ) : (
              'No rides read yet.'
            ))}
        </p>
      ) : (
        <IgpsportConnectionForm
          request={request}
          onBusy={onboarding.onBusy}
          onConnected={async (next) => {
            setStatus(next);
            await onboarding.onRefresh();
          }}
        />
      )}
    </>
  );
}
