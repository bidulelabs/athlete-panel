'use client';

import {
  ConnectionActions,
  ErrorMessage,
  ImportTime,
  useAction,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useState } from 'react';
import { PhoneSetup, appleHealthConnectionLabel } from './phone-setup';

export function AppleHealthOnboarding({
  data,
  onboarding,
  request,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const [token, setToken] = useState<string | null>(null);
  const action = useAction();
  const status = onboarding?.appleHealth;
  if (!onboarding || !status) return null;
  if (onboarding.variant === 'manage')
    return (
      <ConnectionActions
        controls={onboarding}
        summary={
          <div>
            <dt>Last workout upload</dt>
            <dd>
              {status.lastUploadAt ? (
                <ImportTime value={status.lastUploadAt} zone={data.profile?.timezone} />
              ) : (
                'Waiting for workouts'
              )}
            </dd>
          </div>
        }
        disconnectLabel="Disconnect iPhone"
        detail="Revoke the upload token. Keep your imported workouts."
        disconnect={() => request('apple-health', 'disconnect', {})}
      />
    );
  const label = status.connected ? appleHealthConnectionLabel(status) : 'Ready to pair your iPhone';
  const uploads = status.connected
    ? status.lastUploadAt
      ? ' Workouts received.'
      : ' Waiting for workouts.'
    : '';
  if (onboarding.variant === 'summary')
    return (
      <>
        {label}.{uploads}
      </>
    );

  return (
    <>
      <p role="status">
        {label}.{uploads}
      </p>
      <ErrorMessage error={action.error} />
      <PhoneSetup
        status={status}
        token={token}
        busy={onboarding.busy || action.busy}
        onIssue={() =>
          action.run(async () => {
            onboarding.onBusy(true);
            try {
              const result = await request('apple-health', 'issue-token', {});
              setToken(result.token);
              await onboarding.onRefresh();
            } finally {
              onboarding.onBusy(false);
            }
          })
        }
      />
    </>
  );
}
