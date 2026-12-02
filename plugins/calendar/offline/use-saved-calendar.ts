'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import { readOwnerStatus } from '@athlete-panel/ui/owner-status';
import { clearOfflineCalendar, readOfflineCalendar, subscribeToCalendarRemoval } from './storage';
import type { OfflineCalendar } from './snapshot';

export function useSavedCalendar(
  standalone: boolean,
  date: string | undefined,
  workoutId: string | null,
) {
  const [calendar, setCalendar] = useState<OfflineCalendar | null>();
  const returnToCalendar = useEffectEvent(() => {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (workoutId) params.set('workout', workoutId);
    location.replace(params.size ? '/calendar?' + params : '/calendar');
  });
  useEffect(() => {
    let active = true;
    const read = async () => {
      const saved = await readOfflineCalendar().catch(() => null);
      if (active) setCalendar(saved);
    };
    const unsubscribe = subscribeToCalendarRemoval(read);
    const reconnect = async (returnToWorkspace = true) => {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      const owner = await readOwnerStatus(7000);
      if (!active || !owner) return;
      if (!owner.authenticated) {
        setCalendar(null);
        await clearOfflineCalendar().catch(() => {});
        if (active) location.replace('/login');
      } else if (returnToWorkspace) returnToCalendar();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') {
        void read();
        if (standalone) void reconnect();
      }
    };
    const online = () => {
      void reconnect();
    };
    // A direct preview checks the live session first. A fallback navigation already tried the server.
    if (standalone && location.pathname === '/offline-calendar.html' && navigator.onLine)
      void reconnect(false).finally(read);
    else void read();
    if (standalone) window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    const retry =
      standalone && location.pathname !== '/offline-calendar.html'
        ? window.setInterval(online, 30000)
        : undefined;
    return () => {
      active = false;
      unsubscribe();
      clearInterval(retry);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [standalone]);
  useEffect(() => {
    if (!calendar) return;
    const timer = window.setTimeout(
      () => {
        setCalendar(null);
        void readOfflineCalendar().catch(() => {});
      },
      Math.max(0, calendar.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [calendar]);
  return {
    calendar,
    remove: async () => {
      await clearOfflineCalendar();
      setCalendar(null);
    },
  };
}
