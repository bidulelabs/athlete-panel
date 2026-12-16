'use client';

import {
  Button,
  ErrorMessage,
  PageHeader,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { Dumbbell, ArrowLeft, ChevronRight, Server, UserRound, Watch } from 'lucide-react';
import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from 'react';
import './settings-directory.css';

function SettingsLink({
  href,
  ...props
}: Pick<ComponentPropsWithoutRef<'a'>, 'children' | 'className' | 'aria-label'> & {
  href: string;
}) {
  const { navigate } = useWorkspace();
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

export function BackToSettings() {
  return (
    <SettingsLink className="settings-back" aria-label="Back to Settings" href="/settings">
      <ArrowLeft size={16} aria-hidden="true" />
      Settings
    </SettingsLink>
  );
}

function FinishSetupPrompt() {
  const { envelope, request, publicDemo } = useWorkspace();
  const action = useAction();
  const setup = envelope.onboarding;
  if (publicDemo || !setup || setup.status === 'completed') return null;
  const unstarted = setup.status === 'existing-owner' || setup.status === 'pending';
  return (
    <section
      className="onboarding-resume settings-setup-prompt"
      aria-labelledby="welcome-setup-title"
    >
      <div>
        <strong id="welcome-setup-title">Welcome setup</strong>
        <p id="finish-setup-description">Confirm your preferences and choose activity sources.</p>
        <ErrorMessage error={action.error} />
      </div>
      <Button
        type="button"
        variant="outline"
        className="button"
        aria-describedby="finish-setup-description"
        aria-haspopup="dialog"
        disabled={action.busy}
        onClick={() =>
          action.run(() =>
            request('athlete', 'onboarding', {
              action: 'resume',
              expectedRevision: setup.revision,
              idempotencyKey: requestId(),
            }),
          )
        }
      >
        {unstarted ? 'Start setup' : 'Finish setup'}
      </Button>
    </section>
  );
}

export function useSettingsFocus(tab: string) {
  const directory = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(tab);
  const origin = useRef(tab);
  useLayoutEffect(() => {
    if (tab === previous.current) return;
    if (previous.current === 'directory') {
      origin.current = tab;
      heading.current?.focus({ preventScroll: true });
    } else if (tab === 'directory') {
      directory.current
        ?.querySelector<HTMLAnchorElement>(`a[href="/settings?tab=${origin.current}"]`)
        ?.focus();
    }
    previous.current = tab;
  }, [tab]);
  return { directory, heading };
}

export function SettingsDirectory({ listRef }: { listRef?: RefObject<HTMLElement | null> }) {
  const { envelope, data } = useWorkspace();
  const version = envelope.applicationVersion?.version;
  const providers = [
    ['garmin', 'Garmin'],
    ['apple-health', 'Apple Health'],
    ['coros', 'COROS'],
  ]
    .filter(([id]) => envelope.plugins.some((plugin) => plugin.id === id && plugin.enabled))
    .map(([, name]) => name);
  const rows = [
    {
      tab: 'profile',
      title: 'Athlete profile',
      description: data.profile?.displayName || 'Preferences and training zones',
      icon: UserRound,
    },
    {
      tab: 'coaching',
      title: 'Coaching',
      description: 'Training ambition and exercise variety',
      icon: Dumbbell,
    },
    {
      tab: 'app-status',
      title: 'App status',
      description: `${version ? `v${version}` : 'Version unavailable'} · Backups and recovery`,
      icon: Server,
    },
    {
      tab: 'activity-sources',
      title: 'Activity sources',
      description: providers.join(' and ') || 'Manage activity connections',
      icon: Watch,
    },
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <FinishSetupPrompt />
      <nav className="settings-directory" aria-label="Settings sections" ref={listRef}>
        {rows.map(({ tab, title, description, icon: Icon }) => (
          <SettingsLink className="settings-directory-row" key={tab} href={`/settings?tab=${tab}`}>
            <Icon size={18} aria-hidden="true" />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
            <ChevronRight size={17} aria-hidden="true" />
          </SettingsLink>
        ))}
      </nav>
    </>
  );
}
