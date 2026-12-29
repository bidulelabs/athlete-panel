'use client';
import { notifyKeyChange } from './key-expiry-client';
import {
  ConnectionActions,
  ImportTime,
  useWorkspace,
  Button,
  type OnboardingConnectionProps,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { GarminKeyForm, GarminConnectionStatus } from './connection-client';
import { connectionMessage, syncRecoveryHint } from './connection-status';
export function OnboardingConnection({
  request,
  onboarding,
}: PluginPageProps & { onboarding?: OnboardingConnectionProps }) {
  const { envelope, data } = useWorkspace();
  if (!onboarding) return null;
  const {
    variant,
    connection,
    workerAvailable,
    busy: locked,
    editingKey,
    onEditingChange: setEditingKey,
    onBusy: setKeyBusy,
    onRefresh: refreshStatus,
    onError: setError,
  } = onboarding;
  if (variant === 'manage') {
    const recovery = syncRecoveryHint(connection);
    return (
      <ConnectionActions
        controls={onboarding}
        summary={
          <>
            <div>
              <dt>Last successful sync</dt>
              <dd>
                <ImportTime value={envelope.garmin.lastSync} zone={data.profile?.timezone} />
              </dd>
            </div>
            {recovery && (
              <div>
                <dt>Latest attempt</dt>
                <dd>{recovery}</dd>
              </div>
            )}
          </>
        }
        detail="Remove the Personal API key. Keep your activities and health records."
        pause={{
          paused: connection.paused,
          change: (paused) => request('garmin', 'pause', { paused }),
        }}
        disconnect={async () => {
          await request('garmin', 'disconnect');
          notifyKeyChange();
        }}
      />
    );
  }
  if (variant === 'summary') return <>{connectionMessage(connection, workerAvailable)}</>;
  return (
    <>
      {!connection.connected || editingKey ? (
        <>
          <p>Recent data imports first. Older history follows in the background.</p>
          <GarminKeyForm
            request={request}
            onBusy={setKeyBusy}
            onSaved={() => {
              setEditingKey(false);
              void refreshStatus();
            }}
            onCancel={editingKey ? () => setEditingKey(false) : undefined}
          />
        </>
      ) : (
        <>
          <GarminConnectionStatus
            value={connection}
            workerAvailable={workerAvailable}
            busy={locked}
            retry={() => {
              void request('garmin', 'sync', {
                mode: connection.currentJob?.kind === 'garmin-recent' ? 'recent' : 'full',
              })
                .then(refreshStatus)
                .catch((err) => setError(err.message));
            }}
          />
          <Button
            variant="link"
            type="button"
            className="text-button"
            disabled={locked}
            onClick={() => setEditingKey(true)}
          >
            Replace API key
          </Button>
        </>
      )}
    </>
  );
}
