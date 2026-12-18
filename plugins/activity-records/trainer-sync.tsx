'use client';
import { type PluginRequest, type TrainerRide, trainerRideSchema } from '@athlete-panel/contracts';
import { Button, useWorkspace } from '@athlete-panel/ui';
import { useEffect, useState } from 'react';

// Separate from the replaceable offline calendar. Only completed, unacknowledged rides live here.
const volatile = new Map<string, TrainerRide>();
const active = new Map<string, Promise<string>>();
const subscribers = new Set<
  (key: string, message: string, id: string, startedAt: string) => void
>();
export function onTrainerRideSaved(
  listener: (key: string, message: string, id: string, startedAt: string) => void,
) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
const changed = 'athlete-panel:trainer-queue';

function store<T>(operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('athlete-panel-trainer-v1', 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore('pending', { keyPath: 'idempotencyKey' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('pending', 'readwrite');
        const result = operation(tx.objectStore('pending'));
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
function send(request: PluginRequest, ride: TrainerRide) {
  const key = ride.idempotencyKey;
  const ongoing = active.get(key);
  if (ongoing) return ongoing;
  const task = request('activity-records', 'save-ride', ride)
    .then(async ({ link, id }) => {
      volatile.delete(key);
      await store((s) => s.delete(key)).catch(() => {});
      const text =
        link === 'conflict'
          ? 'Ride saved separately in Activities. The original workout could not be linked.'
          : link === 'linked'
            ? 'Ride saved and linked to your workout.'
            : 'Ride saved in Activities.';
      for (const listener of subscribers) listener(key, text, id, ride.startedAt);
      return text;
    })
    .finally(() => active.delete(key));
  active.set(key, task);
  return task;
}

export async function submitTrainerRide(request: PluginRequest, ride: TrainerRide) {
  try {
    await store((s) => s.put(ride));
  } catch {
    volatile.set(ride.idempotencyKey, ride);
  }
  try {
    return await send(request, ride);
  } catch {
    window.dispatchEvent(new Event(changed));
    return volatile.has(ride.idempotencyKey)
      ? 'Cannot save on this device. Keep this tab open and retry.'
      : 'Ride stored on this device. Sync pending.';
  }
}

export function TrainerSync() {
  const { request, envelope, publicDemo } = useWorkspace();
  const enabled =
    !publicDemo && envelope.plugins.some((p) => p.id === 'trainer-control' && p.enabled);
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: number | undefined;
    async function flush() {
      window.clearTimeout(timer);
      const pending = new Map(volatile);
      const rows: unknown[] = await store((s) => s.getAll()).catch(() => []);
      for (const row of rows) {
        const ride = trainerRideSchema.safeParse(row);
        if (ride.success) pending.set(ride.data.idempotencyKey, ride.data);
      }
      let failed = false;
      for (const ride of pending.values()) {
        if (disposed) return;
        try {
          await send(request, ride);
        } catch {
          failed = true;
        }
      }
      if (disposed) return;
      setMessage(
        !failed
          ? ''
          : volatile.size
            ? 'Unsaved trainer ride. Keep this tab open.'
            : 'Trainer ride pending on this device. Sync will retry automatically.',
      );
      if (failed) timer = window.setTimeout(() => void flush(), 30000);
    }
    const resume = () => void flush();
    resume();
    window.addEventListener('online', resume);
    window.addEventListener(changed, resume);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', resume);
      window.removeEventListener(changed, resume);
    };
  }, [enabled, request, retry]);
  if (!enabled || !message) return null;
  return (
    <div className="callout" role="status">
      {message}{' '}
      <Button variant="outline" onClick={() => setRetry((n) => n + 1)}>
        Retry sync
      </Button>
    </div>
  );
}
