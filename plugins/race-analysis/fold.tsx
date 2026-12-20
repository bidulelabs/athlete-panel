'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function Fold({
  title,
  meta,
  open,
  onToggle,
  revealOnOpen = false,
  children,
}: {
  title: string;
  meta: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  revealOnOpen?: boolean;
  children: ReactNode;
}) {
  const summary = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Closing a tall sibling can move this heading above the viewport.
    if (revealOnOpen && open) summary.current?.scrollIntoView({ block: 'start' });
  }, [open, revealOnOpen]);
  return (
    <details
      className="race-fold"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary ref={summary}>
        <span className="race-fold-title">{title}</span>
        <span className="race-fold-meta">{meta}</span>
        <ChevronDown aria-hidden="true" size={16} />
      </summary>
      <div className="race-fold-body">{children}</div>
    </details>
  );
}
