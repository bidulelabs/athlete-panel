'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleCheck, CircleMinus, CirclePause } from 'lucide-react';
import { dateTimeLabel } from './primitives';

// A manual refresh or confirmed change supersedes an older read. Background
// polling must let a slow read finish, even if several intervals elapse.
export function useImportStatus<T>(read: () => Promise<T>, pollMs: (status: T) => number | null) {
  const [status, setStatus] = useState<T | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const pending = useRef<Promise<T> | null>(null);
  const accept = useCallback((next: T) => {
    pending.current = null;
    setStatus(next);
    setLoadError(null);
  }, []);
  const fetchStatus = useCallback(async () => {
    const current = read();
    pending.current = current;
    try {
      const next = await current;
      if (pending.current === current) accept(next);
    } catch (error) {
      if (pending.current !== current) return;
      pending.current = null;
      setLoadError(error instanceof Error ? error.message : 'Could not load import status.');
    }
  }, [read, accept]);

  useEffect(() => {
    void fetchStatus();
    return () => {
      pending.current = null;
    };
  }, [fetchStatus]);
  const delay = status && pollMs(status);
  useEffect(() => {
    if (!delay) return;
    const timer = setInterval(() => {
      if (!document.hidden && !pending.current) void fetchStatus();
    }, delay);
    return () => clearInterval(timer);
  }, [delay, fetchStatus]);
  return { status, loadError, accept, fetchStatus };
}

export function ImportConnection({
  connected,
  paused,
  children,
}: {
  connected: boolean;
  paused?: boolean;
  children: ReactNode;
}) {
  const Icon = paused ? CirclePause : connected ? CircleCheck : CircleMinus;
  return (
    <span className="import-connection" data-active={connected && !paused}>
      <Icon aria-hidden="true" size={16} />
      {children}
    </span>
  );
}

export function ImportTime({ value, zone }: { value?: string | null; zone?: string }) {
  return value ? <time dateTime={value}>{dateTimeLabel(value, zone)}</time> : <>No sync yet</>;
}

export function ImportSummary({ label, children }: { label: string; children: ReactNode }) {
  return (
    <dl className="import-summary" aria-label={label}>
      {children}
    </dl>
  );
}
