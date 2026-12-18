'use client';

import { Button, dateLabel, dateTimeLabel, useAction } from '@athlete-panel/ui';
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
  const files = new Map(saved?.files?.map((l) => [l.file.id, l.file.name]));
  const missing = Array.from(files).filter(([id]) => !saved?.ready?.includes(id));
  return (
    <details className={inFooter ? 'offline-calendar-details' : undefined}>
      <summary>Offline details</summary>
      {saved ? (
        <>
          <p>
            Saved {dateLabel(saved.from)} – {dateLabel(saved.to)}
          </p>
          {files.size > 0 && (
            <p>
              {files.size - missing.length} of {files.size} files available offline
            </p>
          )}
          {missing.length > 0 && (
            <p>Waiting for refresh · {missing.map(([, name]) => name).join(', ')}</p>
          )}
          {saved.filesUnknown && <p>File list unavailable. Refresh online to retry.</p>}
          <p>Updated {dateTimeLabel(saved.savedAt)}</p>
          <p>Offline access until {dateTimeLabel(saved.expiresAt)}</p>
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
