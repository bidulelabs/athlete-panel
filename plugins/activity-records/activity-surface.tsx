'use client';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '@athlete-panel/ui';

// Partner views opened over an editor always stay modal. Only a top-level
// recording in Calendar or Activities can sit next to its originating list.
export function ActivitySurface({
  header,
  title,
  description,
  dockable,
  children,
  onClose,
}: {
  header: ReactNode;
  title: string;
  description: string;
  dockable: boolean;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [trigger] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const focusKey = useRef<string | null>(null);
  const restore = () => {
    if (!focusKey.current) return;
    const target = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.imported-activity-dialog button[data-review]'),
    ).find((el) => el.dataset.review === focusKey.current);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
      focusKey.current = null;
    }
  };
  const [dock, setDock] = useState(
    () => dockable && typeof window !== 'undefined' && matchMedia('(min-width:1536px)').matches,
  );
  useLayoutEffect(() => {
    if (!dockable) return;
    const media = matchMedia('(min-width:1536px)');
    const update = () => {
      if (
        media.matches === dock ||
        document.querySelector(
          '[role=alertdialog],[role=dialog][data-state=open]:not(.imported-activity-dialog)',
        )
      )
        return;
      const active = document.activeElement;
      if (active instanceof HTMLElement) focusKey.current = active.dataset.review ?? null;
      setDock(media.matches);
    };
    media.addEventListener('change', update);
    document.addEventListener('focusin', update);
    return () => {
      media.removeEventListener('change', update);
      document.removeEventListener('focusin', update);
    };
  }, [dockable, dock]);
  useLayoutEffect(() => {
    if (!focusKey.current) return;
    const root = document.querySelector('.imported-activity-dialog');
    if (!root) return;
    const observer = new MutationObserver(restore);
    observer.observe(root, { childList: true, subtree: true });
    const frame = requestAnimationFrame(restore);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [dock]);
  useLayoutEffect(() => {
    if (!dock) return;

    ref.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [dock]);
  useLayoutEffect(
    () => () => {
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    },
    [trigger],
  );
  if (!dock)
    return (
      <Modal
        open
        afterClose={() => {
          const docked = ref.current;
          if (docked) {
            docked.querySelector('button')?.focus({ preventScroll: true });
            restore();
          } else if (trigger instanceof HTMLElement && trigger.isConnected)
            trigger.focus({ preventScroll: true });
        }}
        header={() => header}
        focusHeading
        onClose={onClose}
        title={title}
        description={description}
        className="imported-activity-dialog"
      >
        {children}
      </Modal>
    );
  return (
    <aside
      ref={ref}
      className="activity-view imported-activity-dialog"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.currentTarget.contains(e.target as Node)) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {header}
      {children}
    </aside>
  );
}
