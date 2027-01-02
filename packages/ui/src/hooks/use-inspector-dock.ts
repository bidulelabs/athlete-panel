'use client';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
} from 'react';

const dockQuery = '(min-width: 1536px)';

/** Dock top-level details on wide screens without remounting an active child editor. */
export function useInspectorDock({
  dockable,
  onClose,
  deferResize = false,
  beforeResize,
}: {
  dockable: boolean;
  onClose: () => void;
  deferResize?: boolean;
  beforeResize?: () => boolean;
}) {
  const [docked, setDocked] = useState(
    () => dockable && typeof window !== 'undefined' && window.matchMedia(dockQuery).matches,
  );
  const [trigger] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const restoreTrigger = useCallback(() => {
    if (trigger instanceof HTMLElement && trigger.isConnected)
      trigger.focus({ preventScroll: true });
  }, [trigger]);
  // Wait for the outgoing dialog to release its focus trap.
  useEffect(() => restoreTrigger, [restoreTrigger]);

  const sync = useEffectEvent((wide: boolean) => {
    const next = dockable && wide;
    if (next === docked || deferResize || beforeResize?.() === false) return;
    setDocked(next);
  });
  const watchFocus = !!beforeResize;
  useLayoutEffect(() => {
    const media = window.matchMedia(dockQuery);
    const update = () => sync(media.matches);
    update();
    if (!dockable || deferResize) return;
    media.addEventListener('change', update);
    // A portal may have deferred the change until a child restores focus.
    if (watchFocus) document.addEventListener('focusin', update);
    return () => {
      media.removeEventListener('change', update);
      if (watchFocus) document.removeEventListener('focusin', update);
    };
  }, [dockable, deferResize, watchFocus]);

  function dismissBlocked() {
    return deferResize || !!document.querySelector('[role="alertdialog"][data-state="open"]');
  }
  function onDockKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !event.currentTarget.contains(event.target as Node) ||
      dismissBlocked()
    )
      return;
    event.preventDefault();
    onClose();
  }
  return { docked, onDockKeyDown, dismissBlocked, restoreTrigger };
}
