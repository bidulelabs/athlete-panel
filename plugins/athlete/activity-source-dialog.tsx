'use client';
import {
  Button,
  ErrorMessage,
  Modal,
  ManagedPluginControl,
  OnboardingConnectionSlot,
  operationalHealth,
  pluginNextStep,
  useAction,
  useWorkspace,
  type OnboardingConnectionProps,
} from '@athlete-panel/ui';
import {
  ArrowRight,
  ChevronRight,
  FileUp,
  Power,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { SourceRow } from './activity-source-model';

type View = 'method' | 'activating' | 'configure' | 'manage' | 'details';
type Method = NonNullable<OnboardingConnectionProps['method']>;

export function SourceDialog({
  row,
  setup,
  close,
  restoreFocus,
}: {
  row: SourceRow;
  setup?: Omit<OnboardingConnectionProps, 'variant'>;
  close: () => void;
  restoreFocus: () => void;
}) {
  const { source, plugin, action, name } = row;
  const { request, envelope, refresh, navigate } = useWorkspace();
  const [view, setView] = useState<View>(() =>
    action === 'Manage'
      ? 'manage'
      : action === 'Review' || action === 'Details'
        ? 'details'
        : 'method',
  );
  const [method, setMethod] = useState<Method>(
    action === 'Continue' ? 'account' : source.methods[0].id,
  );
  const [editingKey, setEditingKey] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const mutation = useAction();
  const locked = mutation.busy || providerBusy;

  const { managed } = plugin;
  const details = action === 'Review' || action === 'Details';
  const body = useRef<HTMLDivElement>(null);
  const step = details || action === 'Re-enable' ? 'details' : view;

  const active = plugin.enabled && !details;
  const refreshStatus = setup?.onRefresh ?? refresh;
  const controls: Omit<OnboardingConnectionProps, 'variant'> = {
    connection: setup?.connection ?? envelope.garmin,
    appleHealth: setup?.appleHealth ?? envelope.activitySources.appleHealth,
    workerAvailable:
      setup?.workerAvailable ??
      !operationalHealth({ worker: envelope.operational?.find((r) => r.key === 'worker')?.value })
        .workerWarning,
    busy: locked,
    editingKey,
    onEditingChange: setEditingKey,
    onBusy: setProviderBusy,
    onError: mutation.setError,
    onRefresh: refreshStatus,
    method,
  };

  // Only mount a provider form after the manager has actually opened access.
  // A closed sheet leaves an accepted request intact and never connects an account.
  const choosing = useRef(false);
  const choose = useEffectEvent(() => {
    if (choosing.current) return;
    choosing.current = true;
    void mutation.run(async () => {
      try {
        const id = source.id;
        await request(
          'athlete',
          'choose-activity-source',
          method === 'fit' && (id === 'coros' || id === 'igpsport')
            ? { source: id, fileImport: true }
            : { source: id },
        );
        if (setup) await setup.onRefresh();
        setView('configure');
      } catch (error) {
        choosing.current = false;
        setView('method');
        throw error;
      }
    });
  });
  useEffect(() => {
    if (view === 'activating' && active && !mutation.busy) choose();
  }, [view, active, mutation.busy]);

  useEffect(() => {
    if (step === 'configure' || step === 'manage' || step === 'method') {
      body.current?.scrollTo({ top: 0 });
      body.current?.focus({ preventScroll: true });
    }
  }, [step]);
  function proceed() {
    if (active) {
      setView('activating');
      return;
    }
    if (!managed || managed.activated || managed.phase !== 'idle') return;
    void mutation.run(async () => {
      await request('host', 'plugins', {
        id: source.id,
        enabled: true,
        expectedOperationId: managed.operationId,
      });
      setView('activating');
    });
  }
  const title =
    step === 'method'
      ? 'Set up ' + name
      : step === 'configure'
        ? name + ' setup'
        : step === 'activating'
          ? 'Setting up ' + name
          : name;
  const disable = active && managed && (
    <div className="source-disable">
      <ManagedPluginControl label={name} plugin={plugin} busy={locked} onChanged={close}>
        <Power size={18} />
        <span>
          <strong>Disable {name}</strong>
          <small>Hide this source and stop imports. Keep data and connections.</small>
        </span>
      </ManagedPluginControl>
    </div>
  );
  const showProvider = step === 'manage' || step === 'configure';
  const canOpenSource = showProvider && active && !setup;
  const closeIfIdle = () => {
    if (!locked) close();
  };
  return (
    <Modal
      open
      className="source-dialog"
      focusHeading
      title={title}
      description={step === 'manage' && active ? (row.status ?? undefined) : undefined}
      onClose={closeIfIdle}
      blockDismiss={locked}
      afterClose={restoreFocus}
      closeOnBackdrop={step !== 'configure'}
    >
      <div ref={body} className="dialog-body" tabIndex={-1} aria-label={title} role="group">
        <ErrorMessage error={mutation.error} />
        {step === 'method' && (
          <>
            <SourceMethod row={row} method={method} setMethod={setMethod} locked={locked} />
            {action === 'Continue' && disable}
          </>
        )}
        {step === 'activating' && (
          <p role="status">
            {active
              ? 'Adding ' + name + ' to your workspace…'
              : 'Waiting for ' + name + ' to be enabled…'}
          </p>
        )}
        {step === 'details' && (
          <>
            <p role="status">
              {action === 'Re-enable'
                ? 'This source has been disabled. Close this window and re-enable it to continue.'
                : (pluginNextStep(plugin, envelope.plugins) ??
                  'The status changed. Close this window and try again.')}
            </p>
            {action === 'Review' && (
              <div className="source-review">
                <ManagedPluginControl plugin={plugin} onChanged={close} />
              </div>
            )}
          </>
        )}
        {showProvider && !active && <p role="status">{name} has been disabled.</p>}
        {active && step === 'configure' && (
          <OnboardingConnectionSlot {...controls} pluginId={source.id} variant="setup" />
        )}
        {active && step === 'manage' && (
          <ManageSource
            row={row}
            controls={controls}
            edit={(next, method) => {
              setMethod(method);
              choosing.current = false;
              setView(next);
            }}
          >
            {disable}
          </ManageSource>
        )}
      </div>
      <div className="dialog-actions">
        <Button
          variant={canOpenSource && step === 'configure' ? 'ghost' : 'outline'}
          disabled={locked}
          onClick={closeIfIdle}
        >
          {step === 'method'
            ? 'Cancel'
            : step === 'activating' || step === 'details'
              ? 'Close'
              : 'Done'}
        </Button>
        {canOpenSource && (
          <Button
            className="source-open"
            variant={step === 'manage' ? 'default' : 'outline'}
            disabled={locked}
            onClick={() => {
              close();
              navigate('/' + source.id);
            }}
          >
            Open {name}
            <ArrowRight size={15} />
          </Button>
        )}
        {step === 'method' && (
          <Button disabled={locked} onClick={proceed}>
            {locked ? 'Setting up…' : 'Continue'}
          </Button>
        )}
      </div>
    </Modal>
  );
}

function SourceMethod({
  row,
  method,
  setMethod,
  locked,
}: {
  row: SourceRow;
  method: Method;
  setMethod: (m: Method) => void;
  locked: boolean;
}) {
  const methodId = useId();
  const { source, name, plugin } = row;
  return (
    <>
      {source.methods.length === 1 ? (
        <p>{source.methods[0].detail}</p>
      ) : (
        <fieldset className="source-methods">
          <legend>How would you like to start?</legend>
          {source.methods.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                name={methodId}
                value={option.id}
                checked={method === option.id}
                disabled={locked}
                onChange={() => setMethod(option.id)}
              />
              <span>
                <strong>{option.label}</strong>
                <small>{option.detail}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <p className="source-info">
        <ShieldCheck size={17} />
        <span>
          {!plugin.enabled && <>Continue to enable {name} in your workspace. </>}
          {method === 'fit' ? 'Only files you choose will be imported.' : source.setupHelp}
        </span>
      </p>
    </>
  );
}

function ManageSource({
  row,
  controls,
  edit,
  children,
}: {
  row: SourceRow;
  controls: Omit<OnboardingConnectionProps, 'variant'>;
  edit: (view: 'method' | 'configure', method: Method) => void;
  children: ReactNode;
}) {
  const { status, action, source } = row;
  const files = status === 'File import';
  const locked = controls.busy;
  const multiple = source.methods.length > 1;
  return (
    <div className="source-controls">
      {files && (
        <Button
          variant="ghost"
          className="source-control"
          disabled={locked}
          onClick={() => edit('configure', 'fit')}
        >
          <FileUp />
          <span>
            <strong>Import FIT files</strong>
            <small>{source.methods.find((item) => item.id === 'fit')?.detail}</small>
          </span>
          <ChevronRight className="source-chevron" />
        </Button>
      )}

      <Button
        variant="ghost"
        className="source-control"
        disabled={locked}
        onClick={() => edit(multiple || action !== 'Manage' ? 'method' : 'configure', 'account')}
      >
        <SlidersHorizontal />
        <span>
          <strong>
            {action !== 'Manage'
              ? 'Continue setup'
              : multiple
                ? 'Choose import method'
                : 'Connection settings'}
          </strong>
          {source.settingsHelp && <small>{source.settingsHelp}</small>}
        </span>
        <ChevronRight className="source-chevron" />
      </Button>
      {action === 'Manage' && !files && (
        <OnboardingConnectionSlot {...controls} pluginId={source.id} variant="manage" />
      )}
      {children}
    </div>
  );
}
