'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function Fold({
  title,
  meta,
  open,
  onToggle,
  children,
}: {
  title: string;
  meta: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      className="race-fold"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>
        <span className="race-fold-title">{title}</span>
        <span className="race-fold-meta">{meta}</span>
        <ChevronDown aria-hidden="true" size={16} />
      </summary>
      <div className="race-fold-body">{children}</div>
    </details>
  );
}
