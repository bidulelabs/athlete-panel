'use client';

import type { IgpsportStatus } from '@athlete-panel/contracts';
import {
  ErrorMessage,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useCallback, useEffect, useState } from 'react';
import { IgpsportConnectionForm } from './connection-form';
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
  const label = status ? connectionLabel(status) : 'Checking the connection…';
  if (onboarding.variant === 'summary') return <>{label}</>;
  return (
    <>
      <p role="status">{label}</p>
      <ErrorMessage error={error} />
      {status?.connected ? (
        <p>
          Rides import automatically. Open <a href="/igpsport">iGPSPORT</a> to sync now or to
          import FIT files from the computer.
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
