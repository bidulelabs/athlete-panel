'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useWorkspace, type PluginPageProps } from '@athlete-panel/ui';
import { downloadWorkoutFile } from '../../training/public/client';
import { OfflineCalendarDetails } from './details';
import { prepareOfflineReader } from './prepare-reader';
import {
  offlineRange,
  offlineSnapshot,
  type OfflineCalendar,
  type OfflineCalendarInfo,
} from './snapshot';
import {
  clearOfflineCalendar,
  readOfflineCalendar,
  saveOfflineCalendar,
  storeOfflineFile,
  subscribeToCalendarRemoval,
} from './storage';

type Status = {
  emptyMessage?: string;
  warning?: string;
  saved?: OfflineCalendarInfo;
};
const renewalWarning = 'Open Calendar online to refresh offline access.';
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

function publishSaved(
  { from, to, savedAt, expiresAt, files, ready, filesUnknown }: OfflineCalendarInfo,
  warning?: string,
) {
  publish({ saved: { from, to, savedAt, expiresAt, files, ready, filesUnknown }, warning });
}

// Only the public Training operation knows how to select preparation links.
async function saveWithFiles(
  copy: OfflineCalendar,
  startedAt: number,
  request: PluginPageProps['request'],
  lifetime: AbortSignal,
) {
  const canSave = () => !lifetime.aborted && Date.now() < copy.expiresAt;
  if (!copy.publicDemo) {
    const ids = copy.workouts.map((w) => w.id);
    copy.files = [];
    for (let i = 0; i < ids.length; i += 200) {
      try {
        const links = await request('training', 'workout-files', {
          workoutIds: ids.slice(i, i + 200),
          preparationOnly: true,
        });
        copy.files.push(...links.filter((link) => link.usage === 'preparation'));
      } catch {
        copy.filesUnknown = true;
      }
      if (!canSave()) return;
    }
  }
  // A temporary manifest outage must not evict already downloaded instructions.
  if (copy.filesUnknown) {
    const previous = await readOfflineCalendar();
    if (!canSave()) return;
    if (previous?.files?.length) {
      publishSaved(
        previous,
        'Workout files could not refresh. Your previous copy is still available.',
      );
      return;
    }
  }
  const saved = await saveOfflineCalendar(copy, startedAt);
  if (!canSave()) return;
  if (!saved) {
    removed();
    return;
  }
  publishSaved(saved);
  await downloadMissingFiles(saved, startedAt, lifetime);
}

async function downloadMissingFiles(
  saved: OfflineCalendar,
  startedAt: number,
  lifetime: AbortSignal,
) {
  const canSave = () => !lifetime.aborted && Date.now() < saved.expiresAt;
  const files = new Map(saved.files?.map((l) => [l.file.id, l.file]));
  for (const file of files.values()) {
    if (saved.ready?.includes(file.id)) continue;
    if (!canSave()) return;
    try {
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(60000)]);
      const original = await downloadWorkoutFile(file, false, signal);
      const thumbnail =
        file.type === 'application/pdf' ? undefined : await downloadWorkoutFile(file, true, signal);
      const updated = await storeOfflineFile(file, original, thumbnail, startedAt, signal);
      if (!canSave() || !updated) return;
      saved = updated;
      publishSaved(saved);
    } catch {
      // Keep the text and all completed downloads. The next refresh retries missing IDs.
    }
  }
  if (!canSave()) return;
  const latest = await readOfflineCalendar();
  if (!latest || !canSave()) return;
  const missing = latest.files?.find((l) => !latest.ready?.includes(l.file.id));
  publishSaved(
    latest,
    missing
      ? 'Unavailable offline · ' + missing.file.name + '. Refresh online to retry.'
      : latest.filesUnknown
        ? 'Workout files could not refresh. Try again online.'
        : undefined,
  );
}
export function OfflineCalendarSync({ data, refresh, request }: PluginPageProps) {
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
        const copy: OfflineCalendar = offlineSnapshot(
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
        await saveWithFiles(copy, read.startedAt, request, controller.signal);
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
  }, [data.profile, envelope, read, readRange, publicDemo, request]);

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
            publish({ warning: renewalWarning });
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
  const { read } = useWorkspace();
  const snapshot = useOfflineStatus();
  // On a cold load the deadline may have passed before the response arrived.
  // Render the notice before the grid positions a dated link below the sticky header.
  const warning =
    snapshot === initial && read.receivedAt >= read.expiresAt ? renewalWarning : snapshot.warning;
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
