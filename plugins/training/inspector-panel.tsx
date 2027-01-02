'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Sheet, SheetContent, SheetTitle, useInspectorDock } from '@athlete-panel/ui';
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
  const { docked, onDockKeyDown, dismissBlocked } = useInspectorDock({
    dockable: !alwaysOverlay,
    deferResize,
    onClose,
  });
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
    if (docked) focusAction();
  }, [docked]);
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
  if (!docked)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open && !dismissBlocked()) onClose();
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
            if (dismissBlocked()) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (dismissBlocked()) event.preventDefault();
          }}
        >
          <SheetTitle className="sr-only">Workout details</SheetTitle>
          {content}
        </SheetContent>
      </Sheet>
    );
  return (
    <div ref={panel} className="inspector-frame" data-overlay="false" onKeyDown={onDockKeyDown}>
      {content}
    </div>
  );
}
