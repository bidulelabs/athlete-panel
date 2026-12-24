'use client';
import type { ActivitySources } from '@athlete-panel/contracts';
import {
  Alert,
  Button,
  ManagedPluginControl,
  Modal,
  dependencyBlocker,
  useWorkspace,
  type OnboardingConnectionProps,
} from '@athlete-panel/ui';
import {
  ArrowRight,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { activitySourceRows, type SourceRow } from './activity-source-model';
import { SourceDialog } from './activity-source-dialog';
import './activity-sources.css';

export function ActivitySourceOptions({
  setup,
  activitySources,
}: {
  setup?: Omit<OnboardingConnectionProps, 'variant'>;
  activitySources?: ActivitySources;
}) {
  const { envelope, publicDemo, navigate } = useWorkspace();
  const activity = activitySources ?? envelope.activitySources;
  const { selected } = activity;
  const rows = activitySourceRows(envelope.plugins, activity, setup?.connection ?? envelope.garmin);
  const [open, setOpen] = useState<string>();
  const active = rows.find((row) => row.source.id === open);
  const list = useRef<HTMLDivElement>(null);
  const yours = rows.filter((row) => row.action !== 'Set up');
  const available = rows.filter((row) => row.action === 'Set up');
  if (!rows.length) return <p>Enable an activity import plugin in Plugins to add a source.</p>;
  function group(title: string, items: SourceRow[]) {
    if (!items.length) return null;
    const Heading = setup ? 'h4' : 'h2';
    return (
      <section className="source-group">
        <Heading>{title}</Heading>
        <ul className="activity-source-options">
          {items.map(({ source, plugin, action, status, name }) => {
            const blocked = !plugin.enabled && dependencyBlocker(plugin, envelope.plugins);
            const Icon = source.icon;
            const demoLink = publicDemo && plugin.enabled && selected.includes(source.id);
            const ActionIcon = demoLink
              ? ChevronRight
              : action === 'Set up'
                ? Plus
                : action === 'Manage'
                  ? SlidersHorizontal
                  : action === 'Continue'
                    ? ArrowRight
                    : ChevronRight;
            const description =
              blocked ||
              (action === 'Re-enable'
                ? 'Imports are off. Saved data is kept.'
                : status === 'File import'
                  ? 'Import FIT files without an account.'
                  : source.description);
            const label = demoLink ? 'Open' : action;
            return (
              <li key={source.id} data-source={source.id} className="activity-source-option">
                <span className="source-icon">
                  <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <div>
                  <div className="source-identity">
                    <strong>{name}</strong>
                    <span className="source-status" role="status" data-state={status}>
                      {status === 'Connected' && <CircleCheck size={14} aria-hidden="true" />}
                      {status}
                    </span>
                  </div>
                  <p>{description}</p>
                </div>
                <div className="activity-source-actions">
                  {action === 'Re-enable' ? (
                    <ManagedPluginControl plugin={plugin} label={name} busy={setup?.busy} />
                  ) : (
                    <Button
                      variant="outline"
                      aria-label={label + ' ' + name}
                      data-action={action}
                      disabled={
                        setup?.busy ||
                        (publicDemo && !demoLink) ||
                        Boolean(blocked && action === 'Set up')
                      }
                      onClick={() => (demoLink ? navigate('/' + source.id) : setOpen(source.id))}
                    >
                      <ActionIcon size={16} aria-hidden="true" />
                      {label}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
  return (
    <div ref={list} className="activity-source-chooser">
      {publicDemo && (
        <Alert role="status" className="callout">
          Adding or configuring activity sources is disabled in the shared public demo. Sample
          activities and health records are preloaded.
        </Alert>
      )}
      {group('Your sources', yours)}
      {group(yours.length ? 'Available sources' : 'Add a source', available)}
      {!publicDemo && (
        <Button variant="ghost" className="source-help" onClick={() => setOpen('help')}>
          <CircleHelp size={16} />
          How setup works
        </Button>
      )}
      {open === 'help' && (
        <Modal
          open
          title="How setup works"
          className="source-dialog"
          focusHeading
          onClose={() => setOpen(undefined)}
        >
          <div className="dialog-body">
            <p>
              <strong>Set up</strong> lets you choose how to import. Continuing enables the
              integration and adds it to your workspace.
            </p>
            <p>
              Connecting an account is a separate step. COROS and iGPSPORT also support FIT files
              without an account.
            </p>
            <p>
              <strong>Disable</strong> stops imports and keeps saved connections. Disconnect first
              to remove stored credentials.
            </p>
          </div>
        </Modal>
      )}
      {active && !publicDemo && (
        <SourceDialog
          key={active.source.id}
          row={active}
          setup={setup}
          close={() => setOpen(undefined)}
          restoreFocus={() =>
            list.current
              ?.querySelector<HTMLButtonElement>('[data-source="' + active.source.id + '"] button')
              ?.focus({ preventScroll: true })
          }
        />
      )}
      {selected.includes('garmin') && selected.includes('apple-health') && (
        <p className="form-footnote">
          If Garmin Connect also writes rides to Apple Health, exclude Garmin Connect under Apple
          Health → Recording sources to count each ride once.
        </p>
      )}
      {selected.includes('igpsport') && selected.length > 1 && (
        <p className="form-footnote">
          A ride recorded on the iGPSPORT computer and on a watch at the same time arrives as two
          activities and counts twice in weekly totals. Import such a ride from one source only.
        </p>
      )}
    </div>
  );
}
