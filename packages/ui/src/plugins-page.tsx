'use client';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clipboard,
  Code2,
  Layers,
  LayoutGrid,
  LockKeyhole,
  Search,
  SearchX,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { sportTypeLabel, type PluginInfo } from '@athlete-panel/contracts';
import { Alert } from './components/alert';
import { Button } from './components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/collapsible';
import { Input } from './components/input';
import { Switch } from './components/switch';
import { Textarea } from './components/textarea';
import {
  EmptyState,
  ErrorMessage,
  Field,
  Modal,
  PageHeader,
  SportIcon,
  useAction,
} from './primitives';
import { useConfirm } from './provider';
import { BackToSettings, SettingsLink } from './settings-link';
import { ExtensionSlot, OperationalStatus, useWorkspace, type WorkspacePage } from './workspace';
import { NavigationIcon } from './workspace-frame';
import {
  activationLabel,
  buildPluginCatalog,
  dependencyBlocker,
  pluginNextStep,
  pluginState,
  type CatalogFilters,
  type CatalogSection,
} from './plugins-catalog';

function managedActionLabel(enabled: boolean, state: NonNullable<PluginInfo['managed']>) {
  if (state.phase === 'review') return 'Apply request';
  if (state.phase.startsWith('failed')) return 'Retry';
  if (enabled) return 'Disable';
  return state.activated ? 'Re-enable' : 'Enable';
}

export function ManagedPluginControl({
  plugin,
  busy,
  label,
  children,
  onChanged,
}: {
  plugin: PluginInfo;
  busy?: boolean;
  label?: string;
  children?: ReactNode;
  onChanged?: () => void;
}) {
  const confirm = useConfirm();
  const { request, envelope, publicDemo } = useWorkspace();
  const action = useAction();
  const state = plugin.managed;
  if (!state) return null;
  const review = state.phase === 'review';
  const failed = state.phase.startsWith('failed');
  const disabled = publicDemo || busy || action.busy;
  const change = (enabled: boolean, withdraw = false) =>
    action.run(async () => {
      if (
        !withdraw &&
        state.activated &&
        !(await confirm(
          enabled
            ? 'Saved connections and previously authorized sync may resume, including sending workouts. Paused sync stays paused. No new permissions will be granted.'
            : 'Stop imports and sync? Connections, permissions, stored data and imported activities are kept. Disconnect the account first if you want to remove its credentials.',
          enabled ? 'Re-enable' : 'Disable',
        ))
      )
        return;
      await request('host', 'plugins', {
        id: plugin.id,
        enabled,
        expectedOperationId: state.operationId,
      });
      onChanged?.();
    });
  const button = managedActionLabel(plugin.enabled, state);
  return (
    <>
      {(review || failed || state.phase === 'idle') && (
        <Button
          variant="outline"
          aria-label={label ? `${button} ${label}` : undefined}
          disabled={disabled || !!dependencyBlocker(plugin, envelope.plugins)}
          onClick={() => change(review || failed ? plugin.desiredEnabled : !plugin.enabled)}
        >
          {children ?? button}
        </Button>
      )}
      {(review || failed) && (
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => change(!plugin.desiredEnabled, true)}
        >
          Withdraw
        </Button>
      )}
      <ErrorMessage error={action.error} />
    </>
  );
}

function PluginActivationControl({
  plugin,
  busy,
  locked,
  change,
}: {
  plugin: PluginInfo;
  busy: boolean;
  locked: boolean;
  change: (enabled: boolean) => void;
}) {
  if (plugin.required) return null;
  if (plugin.managed) return <ManagedPluginControl plugin={plugin} busy={busy || locked} />;
  const disabled = busy || locked;
  const trigger = (enabled: boolean) => {
    if (!locked) change(enabled);
  };
  if (plugin.stagedEnabled !== null) {
    return (
      <Button variant="outline" disabled={disabled} onClick={() => trigger(!plugin.desiredEnabled)}>
        {plugin.stagedEnabled === plugin.desiredEnabled
          ? 'Request revised build'
          : 'Keep staged request'}
      </Button>
    );
  }
  if (plugin.pending) {
    return (
      <>
        {plugin.activation === 'live' && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => trigger(plugin.desiredEnabled)}
          >
            Apply request now
          </Button>
        )}
        <Button variant="outline" disabled={disabled} onClick={() => trigger(plugin.enabled)}>
          Withdraw request
        </Button>
      </>
    );
  }
  if (plugin.activation === 'live') {
    return (
      <Switch
        checked={plugin.enabled}
        aria-label={`${plugin.enabled ? 'Disable' : 'Enable'} ${plugin.name}`}
        disabled={disabled}
        onCheckedChange={trigger}
      />
    );
  }
  const action = plugin.enabled ? 'Disable' : 'Enable';
  return (
    <>
      <Button
        variant="outline"
        aria-label={`${action} ${plugin.name} on next deployment`}
        disabled={disabled}
        onClick={() => trigger(!plugin.enabled)}
      >
        {action}
      </Button>
      <span>Next deploy</span>
    </>
  );
}

const initialFilters: CatalogFilters = { query: '', status: 'all', sport: 'all' };
const statuses = ['all', 'enabled', 'available', 'pending'] as const;

function PluginDetails({ plugin, message }: { plugin: PluginInfo; message: string | null }) {
  const { envelope } = useWorkspace();
  const nameOf = (id: string) => envelope.plugins.find((p) => p.id === id)?.name ?? id;
  const inactiveHelp =
    !plugin.enabled && !message && plugin.managed ? pluginNextStep(plugin, envelope.plugins) : null;
  return (
    <CollapsibleContent className="plugin-details">
      <dl>
        <div>
          <dt>Version</dt>
          <dd>v{plugin.version}</dd>
        </div>
        <div>
          <dt>Activation</dt>
          <dd>{activationLabel(plugin)}</dd>
        </div>
        <div>
          <dt>Requires</dt>
          <dd>{plugin.dependencies.map(nameOf).join(', ') || 'None'}</dd>
        </div>
      </dl>
      {inactiveHelp && <p>{inactiveHelp}</p>}
    </CollapsibleContent>
  );
}

function PluginRow({
  plugin,
  icon,
  busy,
  change,
}: {
  plugin: PluginInfo;
  icon?: string;
  busy: boolean;
  change: (enabled: boolean) => void;
}) {
  const { envelope, publicDemo } = useWorkspace();
  const { label, tone } = pluginState(plugin);
  const blocker = plugin.required ? null : dependencyBlocker(plugin, envelope.plugins);
  const message = plugin.pending ? pluginNextStep(plugin, envelope.plugins) : blocker;
  const canManageSource =
    plugin.enabled && !plugin.pending && plugin.category === 'data-integration';
  return (
    <Collapsible asChild>
      <li className="plugin-row">
        <span className="plugin-symbol" aria-hidden="true">
          {!icon && plugin.sports.length === 1 ? (
            <SportIcon sport={plugin.sports[0]} size={21} />
          ) : (
            <NavigationIcon name={icon ?? plugin.id} />
          )}
        </span>
        <div className="plugin-identity">
          <strong>{plugin.name}</strong>
          <span className="plugin-status" data-tone={tone}>
            {plugin.required && <LockKeyhole size={13} aria-hidden="true" />}
            {label}
          </span>
          {plugin.sports.map((sport) => (
            <span key={sport} className="plugin-sport">
              {sportTypeLabel(sport)}
            </span>
          ))}
        </div>
        <p className="plugin-description">{plugin.description}</p>
        {message && (
          <p className="plugin-next-step" data-error={tone === 'danger' || !!blocker}>
            {message}
          </p>
        )}
        <div className="plugin-links">
          {canManageSource && (
            <SettingsLink className="plugin-sources" href="/settings?tab=activity-sources">
              Open Activity sources <ArrowUpRight size={14} aria-hidden="true" />
            </SettingsLink>
          )}
          <CollapsibleTrigger
            className="plugin-details-trigger"
            aria-label={`Details for ${plugin.name}`}
          >
            Details <ChevronDown size={14} aria-hidden="true" />
          </CollapsibleTrigger>
        </div>
        {!plugin.required && (
          <div className="plugin-actions">
            <PluginActivationControl
              plugin={plugin}
              busy={busy}
              locked={publicDemo}
              change={change}
            />
          </div>
        )}
        {plugin.enabled && (
          <div className="plugin-guide">
            <ExtensionSlot kind="plugin-settings" pluginId={plugin.id} />
          </div>
        )}
        <PluginDetails plugin={plugin} message={message} />
      </li>
    </Collapsible>
  );
}

function PluginGroup({
  section,
  expandCore,
  children,
}: {
  section: CatalogSection;
  expandCore: boolean;
  children: ReactNode;
}) {
  const { title, plugins, description } = section;
  const content = <ul className="plugin-list">{children}</ul>;
  if (section.id === 'core') {
    const required = plugins.filter((p) => p.required).length;
    return (
      <Collapsible defaultOpen={expandCore} className="plugin-core">
        <h2>
          <CollapsibleTrigger className="plugin-core-trigger">
            <ShieldCheck size={19} aria-hidden="true" />
            <span>{title}</span>
            <small>
              {required === plugins.length
                ? `${required} required plugin${required === 1 ? '' : 's'} always on`
                : description}
            </small>
            <ChevronDown size={18} aria-hidden="true" />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent>{content}</CollapsibleContent>
      </Collapsible>
    );
  }
  return (
    <section className="plugin-group" aria-label={title}>
      <div className="plugin-heading">
        <h2>{title}</h2>
        <span>
          {plugins.filter((p) => p.enabled).length} of {plugins.length} enabled
        </span>
      </div>
      {description && <p>{description}</p>}
      {content}
    </section>
  );
}

function usePluginSearchShortcut(search: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !(event.target instanceof HTMLElement) ||
        event.target.isContentEditable ||
        event.target.closest(
          'input, textarea, select, [role="dialog"], [role="alertdialog"], [role="menu"]',
        )
      )
        return;
      event.preventDefault();
      window.scrollTo(0, 0);
      search.current?.focus();
      search.current?.select();
    };
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [search]);
}

function PluginToolbar({
  filters,
  setFilters,
  catalog,
  search,
  clear,
}: {
  filters: CatalogFilters;
  setFilters: (next: CatalogFilters) => void;
  catalog: ReturnType<typeof buildPluginCatalog>;
  search: RefObject<HTMLInputElement | null>;
  clear: () => void;
}) {
  const { total, counts, showPending, status, sport, sportFilters } = catalog;
  usePluginSearchShortcut(search);
  return (
    <div className="plugin-toolbar" role="search" aria-label="Filter plugins">
      <div className="plugin-search">
        <Search size={18} aria-hidden="true" />
        <Input
          ref={search}
          type="search"
          placeholder="Find a plugin"
          aria-label="Find a plugin"
          aria-keyshortcuts="/"
          value={filters.query}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filters.query) {
              event.preventDefault();
              clear();
            }
          }}
          onChange={(event) => setFilters({ ...filters, query: event.target.value })}
        />
        {filters.query ? (
          <Button variant="ghost" size="icon" aria-label="Clear search" onClick={clear}>
            <X size={17} />
          </Button>
        ) : (
          <kbd aria-hidden="true">/</kbd>
        )}
      </div>
      <div className="plugin-filters">
        <div className="plugin-filter" role="group" aria-label="Status">
          {statuses.map((key) =>
            key === 'pending' && !showPending ? null : (
              <Button
                key={key}
                variant="unstyled"
                aria-pressed={status === key}
                onClick={() => setFilters({ ...filters, status: key })}
              >
                <span>
                  {key[0]!.toUpperCase() + key.slice(1)} <span>{counts[key]}</span>
                </span>
              </Button>
            ),
          )}
        </div>
        {sportFilters.length > 0 && (
          <div className="plugin-filter plugin-sports" role="group" aria-label="Sport">
            {sportFilters.map((option) => (
              <Button
                variant="unstyled"
                key={option.id}
                aria-pressed={sport === option.id}
                onClick={() => setFilters({ ...filters, sport: option.id })}
              >
                <span>
                  {option.sport ? (
                    <SportIcon size={16} sport={option.sport} />
                  ) : option.id === 'all' ? (
                    <LayoutGrid size={15} />
                  ) : (
                    <Layers size={15} />
                  )}
                  {option.label}
                </span>
              </Button>
            ))}
          </div>
        )}
      </div>
      <span className="sr-only" role="status">
        {total} matching plugin{total === 1 ? '' : 's'}
      </span>
    </div>
  );
}

function CreatePluginDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [idea, setIdea] = useState(
    'Print my training week with planned sessions, intervals, strength exercises and optional notes.',
  );
  const [copied, setCopied] = useState(false);
  const action = useAction();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create a plugin"
      description="Give your coding agent a focused request. Preview the result before activation."
    >
      <div className="dialog-body">
        <Field label="What would you like to add?">
          <Textarea rows={4} value={idea} onChange={(event) => setIdea(event.target.value)} />
        </Field>
        <div className="agent-handoff-note">
          <Terminal size={21} />
          <div>
            <strong>Use your own agent</strong>
            <p>
              Open this project in Codex, Claude Code, or a compatible coding tool. The feature
              keeps working after your agent exits.
            </p>
          </div>
        </div>
        <ErrorMessage error={action.error} />
        <Button
          variant="default"
          className="button primary full-width"
          disabled={!idea.trim()}
          onClick={() =>
            action.run(async () => {
              await navigator.clipboard.writeText(
                `Read AGENTS.md and the canonical plugin-development skill linked there. Create a personal feature plugin for Athlete Panel: ${idea.trim()} Use only documented public extension points and shared contracts. Use synthetic data for verification. Preview the plugin, report checks and provide activation and rollback instructions. Do not access server or Garmin secrets.`,
              );
              setCopied(true);
            })
          }
        >
          {copied ? <Check size={17} /> : <Clipboard size={17} />}
          {copied ? 'Request copied' : 'Copy agent request'}
        </Button>
      </div>
    </Modal>
  );
}

export function PluginsPage({
  pages,
  hasSettings,
  headingRef,
}: {
  pages: readonly WorkspacePage[];
  hasSettings: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const { envelope, request, publicDemo } = useWorkspace();
  const search = useRef<HTMLInputElement>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [handoff, setHandoff] = useState(false);
  const action = useAction();
  const catalog = buildPluginCatalog(envelope.plugins, filters);
  const { sections, total, status, sport, expandCore } = catalog;
  useEffect(() => {
    // Forget a removed filter so a later request or installation cannot reselect it.
    if (status !== filters.status || sport !== filters.sport)
      setFilters({ ...filters, status, sport });
  }, [filters, status, sport]);
  const filter = (next: CatalogFilters) => {
    // The toolbar stays pinned even when the previous results were scrolled far down.
    window.scrollTo(0, 0);
    setFilters(next);
  };
  const clear = (next: CatalogFilters) => {
    filter(next);
    search.current?.focus();
  };
  return (
    <div className="plugins-page">
      {hasSettings && <BackToSettings />}
      <PageHeader
        title="Plugins"
        headingRef={headingRef}
        description="Manage data sources and training tools."
        actions={
          <Button variant="outline" onClick={() => setHandoff(true)}>
            <Code2 size={17} aria-hidden="true" />
            Create with agent
          </Button>
        }
      />
      <PluginToolbar
        filters={filters}
        setFilters={filter}
        catalog={catalog}
        search={search}
        clear={() => clear({ ...filters, query: '' })}
      />
      {publicDemo && (
        <Alert role="status" className="callout">
          Plugin settings are locked in the public demo so everyone sees the same workspace.
        </Alert>
      )}
      <ErrorMessage error={action.error} />
      {sections.map((section) => (
        <PluginGroup
          key={section.id === 'core' ? JSON.stringify([filters, expandCore]) : section.id}
          section={section}
          expandCore={expandCore}
        >
          {section.plugins.map((plugin) => (
            <PluginRow
              key={plugin.id}
              plugin={plugin}
              icon={pages.find((page) => page.pluginId === plugin.id && page.icon)?.icon}
              busy={action.busy}
              change={(enabled) =>
                action.run(() => request('host', 'plugins', { id: plugin.id, enabled }))
              }
            />
          ))}
        </PluginGroup>
      ))}
      {!total && (
        <EmptyState
          title="No matching plugins"
          icon={<SearchX size={25} />}
          action={
            <Button variant="outline" onClick={() => clear(initialFilters)}>
              Reset filters
            </Button>
          }
        >
          Try another name, status or sport.
        </EmptyState>
      )}
      <div className="plugin-note">
        <ShieldCheck size={17} aria-hidden="true" />
        <p>
          Disabling a plugin keeps its data. Deployment requests take effect when the operator
          builds and deploys the requested changes.
        </p>
      </div>
      <OperationalStatus />

      <CreatePluginDialog open={handoff} onClose={() => setHandoff(false)} />
    </div>
  );
}
