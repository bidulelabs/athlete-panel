'use client';
import { useEffect, useRef, useState } from 'react';
import { Link2, X } from 'lucide-react';
import type { OperationOutput } from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  ErrorMessage,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';

type Notice = OperationOutput<'activity-records', 'ride-link-notices'>[number];

function NoticeCard({ notice }: { notice: Notice }) {
  const { request } = useWorkspace();
  const action = useAction();
  const { trainer, garmin, workout, original, noticeId } = notice;
  return (
    <section aria-label="Automatic ride link" className="ride-link-notice">
      <Link2 size={18} aria-hidden="true" />
      <div role="status">
        <strong>Garmin and Trainer linked automatically</strong>
        <p>
          {notice.title} · {dateLabel(notice.date)}
        </p>
        <p>
          Counted once. Undo keeps {original === 'trainer' ? 'Trainer' : 'Garmin'} on this workout.
        </p>
      </div>
      <Button
        variant="outline"
        disabled={action.busy}
        onClick={() =>
          void action.run(() =>
            request('activity-records', 'change-ride-sources', {
              trainer,
              garmin,
              workout,
              expectedState: 'linked',
              action: original === 'trainer' ? 'remove-garmin' : 'remove-trainer',
              idempotencyKey: requestId(),
            }),
          )
        }
      >
        Undo
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Dismiss ride notification"
        disabled={action.busy}
        onClick={() =>
          void action.run(() =>
            request('activity-records', 'dismiss-ride-link', {
              noticeId,
              idempotencyKey: requestId(),
            }),
          )
        }
      >
        <X size={16} />
      </Button>
      {action.error && (
        <div className="ride-link-error">
          <ErrorMessage error={action.error} />
        </div>
      )}
    </section>
  );
}

export function RideLinkNotice() {
  const { publicDemo, disconnected, request, read, refresh } = useWorkspace();
  const [notice, setNotice] = useState<Notice>();
  const lastId = useRef<string | undefined>(undefined);
  const enabled = !publicDemo && !disconnected;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    async function check(background: boolean) {
      if (background && document.visibilityState !== 'visible') return;
      try {
        const [item] = await request('activity-records', 'ride-link-notices', {});
        if (!active) return;
        const changed = lastId.current !== item?.noticeId;
        lastId.current = item?.noticeId;
        setNotice(item);
        // A worker can finish while this page stays open. Refresh counts as well.
        if (background && changed) await refresh();
      } catch {
        // Keep an existing notice actionable. The durable decision survives a failed read.
      }
    }
    void check(false);
    const timer = window.setInterval(() => void check(true), 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled, request, read, refresh]);
  return enabled && notice ? <NoticeCard key={notice.noticeId} notice={notice} /> : null;
}
