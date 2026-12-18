import type { LibraryFile } from '@athlete-panel/contracts';
import type { OfflineCalendar } from './snapshot';

const databaseName = 'athlete-panel-offline-calendar-v1';
const clearChannel = 'athlete-panel-offline-calendar-cleared';
type DeviceCopy = { calendar?: OfflineCalendar; startedAt?: number; clearedAt?: number };

// A tab can close immediately after pressing Remove, before IndexedDB has opened.
// This small synchronous marker also invalidates the old copy on the next launch.
function removalTime(current: DeviceCopy) {
  try {
    return Math.max(current.clearedAt ?? 0, Number(localStorage.getItem(clearChannel)) || 0);
  } catch {
    return current.clearedAt ?? 0;
  }
}

// All tabs replace or clear a single record in a serialized transaction. A failed put rolls back.
function access<T>(operation: (current: DeviceCopy, store: IDBObjectStore) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(databaseName, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('calendar');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('calendar', 'readwrite');
      const store = transaction.objectStore('calendar');
      const get = store.get('copy');
      let result: T;
      get.onsuccess = () => {
        result = operation(get.result ?? {}, store);
      };
      transaction.oncomplete = () => {
        db.close();
        resolve(result);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error ?? new Error('Offline storage unavailable.'));
      };
    };
  });
}

export function readOfflineCalendar() {
  return access((current, store) => {
    const clearedAt = removalTime(current);
    if (
      current.calendar &&
      (current.calendar.expiresAt <= Date.now() ||
        (current.startedAt ?? 0) <= clearedAt ||
        current.calendar.workouts.some((workout) => !workout.id || workout.sportKey === undefined))
    ) {
      store.clear();
      store.put({ clearedAt }, 'copy');
      return null;
    }
    return current.calendar ?? null;
  });
}

export function saveOfflineCalendar(calendar: OfflineCalendar, startedAt: number) {
  return access((current, store) => {
    if (calendar.expiresAt <= Date.now() || removalTime(current) >= performance.timeOrigin)
      return null;
    if ((current.startedAt ?? 0) > startedAt) return current.calendar ?? null;
    const needed = new Set(calendar.files?.map((l) => l.file.id));
    const ready: string[] = [];
    for (const id of current.calendar?.ready ?? []) {
      if (
        needed.has(id) &&
        current.calendar!.expiresAt > Date.now() &&
        (current.startedAt ?? 0) > removalTime(current)
      )
        ready.push(id);
      else store.delete('file:' + id);
    }
    const next = { ...calendar, ready };
    store.put({ ...current, calendar: next, startedAt } satisfies DeviceCopy, 'copy');
    return next;
  });
}

type SavedFile = { original: ArrayBuffer; thumbnail?: ArrayBuffer };
export async function storeOfflineFile(
  file: LibraryFile,
  original: Blob,
  thumbnail: Blob | undefined,
  startedAt: number,
  signal: AbortSignal,
) {
  const bytes: SavedFile = {
    original: await original.arrayBuffer(),
    thumbnail: await thumbnail?.arrayBuffer(),
  };
  return access((current, store) => {
    const calendar = current.calendar;
    if (
      signal.aborted ||
      !calendar ||
      current.startedAt !== startedAt ||
      calendar.expiresAt <= Date.now() ||
      removalTime(current) >= performance.timeOrigin ||
      !calendar.files?.some((l) => l.file.id === file.id)
    )
      return null;
    store.put(bytes, 'file:' + file.id);
    calendar.ready = Array.from(new Set([...(calendar.ready ?? []), file.id]));
    store.put(current, 'copy');
    return calendar;
  });
}

export async function readOfflineFile(
  file: Pick<LibraryFile, 'id' | 'type' | 'size'>,
  preview: boolean,
) {
  const request = await access((current, store) => {
    const calendar = current.calendar;
    if (
      !calendar ||
      calendar.expiresAt <= Date.now() ||
      (current.startedAt ?? 0) <= removalTime(current) ||
      !calendar.ready?.includes(file.id) ||
      !calendar.files?.some(
        (l) => l.file.id === file.id && l.file.type === file.type && l.file.size === file.size,
      )
    )
      return null;
    return store.get('file:' + file.id) as IDBRequest<SavedFile | undefined>;
  });
  const saved = request?.result;
  const bytes = preview ? saved?.thumbnail : saved?.original;
  if (!bytes || saved?.original.byteLength !== file.size) throw Error('Missing offline file.');
  return new Blob([bytes], { type: preview ? 'image/webp' : file.type });
}

export async function clearOfflineCalendar() {
  const clearedAt = performance.timeOrigin + performance.now();
  try {
    localStorage.setItem(clearChannel, String(clearedAt));
  } catch {
    /* IndexedDB still records the removal. */
  }
  if (!('indexedDB' in globalThis)) return;
  await access((current, store) => {
    // Existing documents, including a refresh already in flight, cannot undo a removal.
    if ((current.startedAt ?? 0) <= clearedAt) {
      store.clear();
      store.put({ clearedAt: Math.max(clearedAt, removalTime(current)) }, 'copy');
    }
  });
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(clearChannel);
    channel.postMessage('cleared');
    channel.close();
  }
}

export function subscribeToCalendarRemoval(onRemove: () => void) {
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(clearChannel);
    channel.onmessage = onRemove;
    return () => channel.close();
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === clearChannel && event.newValue !== null) onRemove();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
