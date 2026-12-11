'use client';

import {
  Button,
  ErrorMessage,
  PageHeader,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { ArrowLeft, ChevronRight, Server, UserRound, Watch } from 'lucide-react';
import './settings-directory.css';

export function BackToSettings() {
  return (
    <a className="settings-back" aria-label="Back to Settings" href="/settings">
      <ArrowLeft size={16} aria-hidden="true" />
      Settings
    </a>
  );
}

function FinishSetupPrompt() {
  const { envelope, request } = useWorkspace();
  const action = useAction();
  const setup = envelope.onboarding;
  if (!setup || setup.status === 'completed') return null;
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
        Finish setup
      </Button>
    </section>
  );
}

export function SettingsDirectory() {
  const { envelope, data } = useWorkspace();
  const version = envelope.applicationVersion?.version;
  const providers = [
    ['garmin', 'Garmin'],
    ['apple-health', 'Apple Health'],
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
      <nav className="settings-directory" aria-label="Settings sections">
        {rows.map(({ tab, title, description, icon: Icon }) => (
          <a className="settings-directory-row" key={tab} href={`/settings?tab=${tab}`}>
            <Icon size={18} aria-hidden="true" />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
            <ChevronRight size={17} aria-hidden="true" />
          </a>
        ))}
      </nav>
    </>
  );
}
