'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@athlete-panel/ui';
import './inspector.css';
import './session.css';

export function InspectorPanel({
  children,
  onClose,
  deferResize = false,
  alwaysOverlay = false,
}: {
  children: ReactNode;
  onClose: () => void;
  deferResize?: boolean;
  alwaysOverlay?: boolean;
}) {
  const [overlay, setOverlay] = useState(
    () =>
      alwaysOverlay ||
      (typeof window !== 'undefined' && window.matchMedia('(max-width: 1535px)').matches),
  );
  const trigger = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<{ id: string; start: number; end: number } | null>(null);
  const focusedAction = useRef<string | null>(null);
  const focusAction = () => {
    if (field.current) {
      const input = document.getElementById(field.current.id);
      if (input instanceof HTMLTextAreaElement) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(field.current.start, field.current.end);
        input.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    const buttons = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    (
      buttons.find(
        (button) =>
          (button.getAttribute('aria-label') || button.textContent) === focusedAction.current,
      ) ??
      buttons.find((b) => b.getAttribute('aria-label') === 'Close workout details') ??
      buttons[0]
    )?.focus({ preventScroll: true });
  };
  useEffect(() => {
    return () => {
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1535px)');
    const sync = () => {
      if (!deferResize) setOverlay(alwaysOverlay || media.matches);
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [deferResize, alwaysOverlay]);
  useEffect(() => {
    if (!overlay && !deferResize) focusAction();
  }, [overlay]);
  const confirming = () =>
    Boolean(document.querySelector('[role="alertdialog"][data-state="open"]'));
  const content = (
    <aside
      onSelect={(event) => {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement)
          field.current = { id: target.id, start: target.selectionStart, end: target.selectionEnd };
      }}
      onFocusCapture={(event) => {
        if (!(event.target instanceof HTMLTextAreaElement)) field.current = null;
        if (
          event.target instanceof HTMLButtonElement &&
          event.target.closest('.inspector') === event.currentTarget
        )
          focusedAction.current =
            event.target.getAttribute('aria-label') || event.target.textContent;
      }}
      className="inspector"
      aria-label="Workout details"
    >
      {children}
    </aside>
  );
  if (overlay)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open && !deferResize && !confirming()) onClose();
        }}
      >
        <SheetContent
          ref={panel}
          className="inspector-frame"
          data-overlay="true"
          showCloseButton={false}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusAction();
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (deferResize || confirming()) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (deferResize || confirming()) event.preventDefault();
          }}
        >
          <SheetTitle className="sr-only">Workout details</SheetTitle>
          {content}
        </SheetContent>
      </Sheet>
    );
  return (
    <div
      ref={panel}
      className="inspector-frame"
      data-overlay="false"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !deferResize &&
          !document.querySelector('[role="alertdialog"][data-state="open"]')
        ) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      {content}
    </div>
  );
}
