'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import {
  ConnectionActions,
  ErrorMessage,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useCallback, useEffect, useState } from 'react';
import { IgpsportConnectionForm } from './connection-form';
import { FitFileImport } from './fit-import';
import { connectionLabel } from './page-status';

export function IgpsportOnboarding({
  request,
  onboarding,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const [status, setStatus] = useState<IgpsportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setStatus(await request('igpsport', 'status', {}));
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not read iGPSPORT status.');
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!onboarding) return null;
  if (onboarding.variant === 'setup' && onboarding.method === 'fit')
    return <FitFileImport onBusy={onboarding.onBusy} onImported={onboarding.onRefresh} />;
  if (onboarding.variant === 'manage')
    return status?.connected ? (
      <ConnectionActions
        controls={onboarding}
        pause={{
          paused: status.paused,
          change: async (paused) => {
            await request('igpsport', 'pause', { paused });
            await load();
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
  if (onboarding.variant === 'summary') return <>{label}</>;
  return (
    <>
      <p role="status">{label}</p>
      <ErrorMessage error={error} />
      {status?.connected ? (
        <p>
          Rides import automatically. Open <a href="/igpsport">iGPSPORT</a> to sync now or to import
          FIT files from the computer.
        </p>
      ) : (
        <IgpsportConnectionForm
          request={request}
          onBusy={onboarding.onBusy}
          onConnected={async () => {
            await load();
            await onboarding.onRefresh();
          }}
        />
      )}
    </>
  );
}
