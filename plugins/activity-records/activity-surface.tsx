'use client';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Modal, useInspectorDock } from '@athlete-panel/ui';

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
  const { docked, restoreTrigger, onDockKeyDown } = useInspectorDock({
    dockable,
    onClose,
    beforeResize() {
      if (
        document.querySelector(
          '[role=alertdialog],[role=dialog][data-state=open]:not(.imported-activity-dialog)',
        )
      )
        return false;
      const active = document.activeElement;
      focusKey.current = active instanceof HTMLElement ? (active.dataset.review ?? null) : null;
      return true;
    },
  });
  useLayoutEffect(() => {
    if (!focusKey.current) return;
    // The modal portal can mount after this effect. Its matching plans arrive later still.
    const root = document.querySelector('.imported-activity-dialog') ?? document.body;
    const check = () => {
      restore();
      if (!focusKey.current) observer.disconnect();
    };
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    const frame = requestAnimationFrame(check);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [docked]);
  useLayoutEffect(() => {
    if (!docked) return;
    ref.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [docked]);
  if (!docked)
    return (
      <Modal
        open
        afterClose={() => {
          const docked = ref.current;
          if (docked) {
            docked.querySelector('button')?.focus({ preventScroll: true });
            restore();
          } else restoreTrigger();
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
      onKeyDown={onDockKeyDown}
    >
      {header}
      {children}
    </aside>
  );
}
