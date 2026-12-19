'use client';

import { ArrowLeft } from 'lucide-react';
import type { ComponentPropsWithoutRef } from 'react';
import { useWorkspaceNavigation } from './provider';

export function SettingsLink({
  href,
  ...props
}: Pick<
  ComponentPropsWithoutRef<'a'>,
  'children' | 'className' | 'aria-label' | 'aria-describedby'
> & {
  href: string;
}) {
  const navigate = useWorkspaceNavigation();
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        navigate(href);
      }}
    />
  );
}

export function BackToSettings({ sources = false }: { sources?: boolean }) {
  const parent = sources ? 'Activity sources' : 'Settings';
  return (
    <SettingsLink
      className="settings-back"
      aria-label={`Back to ${parent}`}
      href={sources ? '/settings?tab=activity-sources' : '/settings'}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {parent}
    </SettingsLink>
  );
}
