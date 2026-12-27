'use client';

import {
  Button,
  ErrorMessage,
  PageHeader,
  SettingsLink,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { OwnerPasswordForm } from '@athlete-panel/ui/components/owner-password-form';
import { ChevronRight, Dumbbell, KeyRound, Plug, Server, UserRound, Watch } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './settings-directory.css';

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
  const { envelope, data, publicDemo } = useWorkspace();
  const [password, setPassword] = useState<'closed' | 'editing' | 'saved'>('closed');
  const version = envelope.applicationVersion?.version;
  const providers = [
    ['garmin', 'Garmin'],
    ['apple-health', 'Apple Health'],
    ['coros', 'COROS'],
    ['igpsport', 'iGPSPORT'],
  ]
    .filter(([id]) => envelope.plugins.some((plugin) => plugin.id === id && plugin.enabled))
    .map(([, name]) => name);
  const rows = [
    {
      href: '/settings?tab=profile',
      title: 'Athlete profile',
      description: data.profile?.displayName || 'Preferences and training zones',
      icon: UserRound,
    },
    {
      href: '/settings?tab=coaching',
      title: 'Coaching',
      description: 'Training ambition and exercise variety',
      icon: Dumbbell,
    },
    {
      href: '/settings?tab=app-status',
      title: 'App status',
      description: `${version ? `v${version}` : 'Version unavailable'} · Backups and recovery`,
      icon: Server,
    },
    {
      href: '/settings?tab=activity-sources',
      title: 'Activity sources',
      description: providers.join(' and ') || 'Manage activity connections',
      icon: Watch,
    },
    {
      href: '/plugins',
      title: 'Plugins',
      description: 'Manage features and integrations',
      icon: Plug,
      pending: envelope.plugins.some((plugin) => plugin.pending),
    },
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <FinishSetupPrompt />
      <nav className="settings-directory" aria-label="Settings sections" ref={listRef}>
        {rows.map(({ href, title, description, icon: Icon, pending }) => (
          <SettingsLink
            className="settings-directory-row"
            key={href}
            href={href}
            aria-describedby={pending ? 'plugins-pending' : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            <span>
              <strong>
                {title}
                {pending && <span className="nav-dot" aria-hidden="true" />}
              </strong>
              <small>{description}</small>
            </span>
            <ChevronRight size={17} aria-hidden="true" />
          </SettingsLink>
        ))}
      </nav>
      {!publicDemo && (
        <>
          <Button
            variant="outline"
            type="button"
            aria-haspopup="dialog"
            onClick={() => setPassword('editing')}
          >
            <KeyRound size={15} aria-hidden="true" />
            Change password
          </Button>
          {password === 'editing' && (
            <OwnerPasswordForm
              mode="change"
              onCancel={() => setPassword('closed')}
              onSaved={() => setPassword('saved')}
            />
          )}
          {password === 'saved' && (
            <p className="success-message" role="status">
              Password changed. Other devices signed out.
            </p>
          )}
        </>
      )}
    </>
  );
}
