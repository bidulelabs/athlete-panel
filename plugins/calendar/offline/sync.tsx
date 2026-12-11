'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useWorkspace, type PluginPageProps } from '@athlete-panel/ui';
import { OfflineCalendarDetails } from './details';
import { prepareOfflineReader } from './prepare-reader';
import { offlineRange, offlineSnapshot, type OfflineCalendarInfo } from './snapshot';
import {
  clearOfflineCalendar,
  readOfflineCalendar,
  saveOfflineCalendar,
  subscribeToCalendarRemoval,
} from './storage';

type Status = {
  emptyMessage?: string;
  warning?: string;
  saved?: OfflineCalendarInfo;
};
const initial: Status = { emptyMessage: 'Saving workouts for offline use…' };
let status = initial;
const listeners = new Set<() => void>();
function publish(value: Status) {
  status = value;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const removed = () => publish({ emptyMessage: 'Offline data removed' });

function publishSaved({ from, to, savedAt, expiresAt }: OfflineCalendarInfo, warning?: string) {
  publish({ saved: { from, to, savedAt, expiresAt }, warning });
}

export function OfflineCalendarSync({ data, refresh }: PluginPageProps) {
  const { envelope, read, readRange, publicDemo } = useWorkspace();
  useEffect(() => {
    const controller = new AbortController();
    const canSave = () => !controller.signal.aborted && Date.now() < read.expiresAt;
    async function save() {
      if (
        !('serviceWorker' in navigator) ||
        !window.isSecureContext ||
        !Number.isFinite(read.expiresAt)
      ) {
        publish({ warning: 'This device cannot save workouts for offline use.' });
        return;
      }
      // The expiry timer owns the renewal notice once this response's deadline passes.
      if (!canSave()) return;
      try {
        await prepareOfflineReader();
        if (!canSave()) return;
        const locale = navigator.language;
        const range = offlineRange(data.profile, new Date(read.receivedAt), locale);
        const covered =
          read.workoutScope === 'all' || (read.from <= range.from && read.to >= range.to);
        const source = covered
          ? { envelope, read }
          : await readRange(range.from, range.to, controller.signal);
        if (!canSave()) return;
        const deadline = Math.min(read.expiresAt, source.read.expiresAt);
        const copy = offlineSnapshot(
          source.envelope.state,
          new Date(source.read.receivedAt),
          locale,
          deadline,
          publicDemo,
        );
        // A preference change or week rollover during the read can move the requested dates.
        if (
          !Number.isFinite(deadline) ||
          deadline <= Date.now() ||
          copy.from !== range.from ||
          copy.to !== range.to
        )
          throw new Error('The saved range needs a fresh authenticated read.');
        const saved = await saveOfflineCalendar(copy, read.startedAt);
        if (canSave()) {
          if (saved) publishSaved(saved);
          else removed();
        }
      } catch {
        if (!canSave()) return;
        const previous = await readOfflineCalendar().catch(() => null);
        if (!canSave()) return;
        if (previous)
          publishSaved(
            previous,
            'Offline workouts could not refresh. Your previous copy is still available.',
          );
        else
          publish({
            warning:
              'Workouts could not be saved for offline use. Calendar will try again on its next online refresh.',
          });
      }
    }
    void save();
    return () => {
      controller.abort();
    };
  }, [data.profile, envelope, read, readRange, publicDemo]);

  useEffect(() => {
    const check = () => {
      if (navigator.onLine && document.visibilityState === 'visible') void refresh();
    };
    const savedWeek = offlineRange(
      data.profile,
      new Date(read.receivedAt),
      navigator.language,
    ).from;
    const timer = window.setInterval(() => {
      if (offlineRange(data.profile, new Date(), navigator.language).from !== savedWeek) check();
    }, 60000);
    const expiry = Number.isFinite(read.expiresAt)
      ? window.setTimeout(
          () => {
            publish({ warning: 'Open Calendar online to refresh offline access.' });
            void readOfflineCalendar().catch(() => {});
          },
          Math.max(0, read.expiresAt - Date.now()),
        )
      : undefined;
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(expiry);
      document.removeEventListener('visibilitychange', check);
    };
  }, [data.profile, read.receivedAt, read.expiresAt, refresh]);
  useEffect(() => subscribeToCalendarRemoval(removed), []);
  return null;
}

function useOfflineStatus() {
  return useSyncExternalStore(
    subscribe,
    () => status,
    () => initial,
  );
}

export function OfflineCalendarWarning() {
  const { warning } = useOfflineStatus();
  return warning ? (
    <p className="offline-calendar-warning" role="status">
      {warning}
    </p>
  ) : null;
}

export function OfflineCalendarFooter() {
  const { saved, emptyMessage } = useOfflineStatus();
  return (
    <OfflineCalendarDetails
      saved={saved}
      emptyMessage={emptyMessage}
      inFooter
      onRemove={async () => {
        await clearOfflineCalendar();
        removed();
      }}
    />
  );
}
