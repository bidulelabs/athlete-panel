'use client';
import type { ReactNode } from 'react';
import { CirclePause, Play, Unplug } from 'lucide-react';
import { Button } from './components/button';
import { ErrorMessage, useAction } from './primitives';
import { useConfirm } from './provider';
import type { OnboardingConnectionProps } from './workspace';

/** Provider contributions own the requests and any credential-specific side effects. */
export function ConnectionActions({
  controls,
  summary,
  pause,
  disconnect,
  disconnectLabel = 'Disconnect account',
  detail = 'Remove the saved credentials. Keep your activities.',
  confirmation = detail,
}: {
  controls: OnboardingConnectionProps;
  summary?: ReactNode;
  pause?: { paused: boolean; detail?: string; change: (paused: boolean) => Promise<unknown> };
  disconnect: () => Promise<unknown>;
  disconnectLabel?: string;
  detail?: string;
  confirmation?: string;
}) {
  const confirm = useConfirm();
  const action = useAction();
  const locked = controls.busy || action.busy;
  const run = (change: () => Promise<unknown>) =>
    action.run(async () => {
      controls.onBusy(true);
      try {
        await change();
        await controls.onRefresh();
      } finally {
        controls.onBusy(false);
      }
    });
  return (
    <>
      {summary && (
        <dl className="source-sync" aria-label="Import status">
          {summary}
        </dl>
      )}
      {pause && (
        <Button
          variant="ghost"
          className="source-control"
          disabled={locked}
          onClick={() => run(() => pause.change(!pause.paused))}
        >
          {pause.paused ? <Play /> : <CirclePause />}
          <span>
            <strong>{pause.paused ? 'Resume imports' : 'Pause imports'}</strong>
            <small>
              {pause.detail ??
                (pause.paused
                  ? 'Resume automatic sync.'
                  : 'Stop automatic sync and keep the connection.')}
            </small>
          </span>
        </Button>
      )}
      <Button
        variant="ghost"
        className="source-control source-disconnect"
        disabled={locked}
        onClick={async () => {
          if (await confirm(confirmation, 'Disconnect')) void run(disconnect);
        }}
      >
        <Unplug />
        <span>
          <strong>{disconnectLabel}</strong>
          <small>{detail}</small>
        </span>
      </Button>
      <ErrorMessage error={action.error} />
    </>
  );
}
