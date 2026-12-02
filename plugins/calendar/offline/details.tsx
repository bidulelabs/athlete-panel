'use client';

import { Button, dateLabel, useAction } from '@athlete-panel/ui';
import type { OfflineCalendarInfo } from './snapshot';

export function OfflineCalendarDetails({
  saved,
  emptyMessage,
  inFooter = false,
  onRemove,
}: {
  saved?: OfflineCalendarInfo;
  emptyMessage?: string;
  inFooter?: boolean;
  onRemove: () => Promise<void>;
}) {
  const removal = useAction();
  return (
    <details className={inFooter ? 'offline-calendar-details' : undefined}>
      <summary>Offline details</summary>
      {saved ? (
        <>
          <p>
            Saved {dateLabel(saved.from)} – {dateLabel(saved.to)}
          </p>
          <p>Updated {new Date(saved.savedAt).toLocaleString()}</p>
          <p>Offline access until {new Date(saved.expiresAt).toLocaleString()}</p>
          <div>
            {inFooter && <a href="/offline-calendar.html">Open saved calendar</a>}
            <Button
              variant="link"
              disabled={removal.busy}
              onClick={() => void removal.run(onRemove)}
            >
              Remove offline data
            </Button>
          </div>
          {removal.error && <p role="alert">Unable to remove offline data. Try again.</p>}
        </>
      ) : (
        <p role="status">{emptyMessage ?? 'No saved calendar available.'}</p>
      )}
    </details>
  );
}
