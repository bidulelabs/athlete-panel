import { operationContracts } from '@athlete-panel/contracts';
import { registry } from '../../../instance/registry.metadata';
import { manifestSchema, validateComposition, validatePluginBuild } from '../../plugin-sdk/src';
import { connection, transaction, type Transaction } from './db';
import { AppError, assert } from './errors';

const entries = registry.map(({ enabled, manifest }) => ({
  enabled,
  manifest: manifestSchema.parse(manifest),
}));
const manifests = entries.map((entry) => entry.manifest);
type Flags = Record<string, boolean>;

// Server handlers and workers only exist for deployment-activated plugins.
export function isDeployedPluginEnabled(id: string) {
  return entries.some(
    (e) => e.manifest.id === id && e.enabled && e.manifest.activation === 'deployment',
  );
}

/** Effective runtime activation for both deployment-activated and live-activated plugins. */
export async function readRuntimePluginEnabled(
  id: string,
  sql: Transaction | ReturnType<typeof connection> = connection(),
) {
  const entry = entries.find((e) => e.manifest.id === id);
  if (!entry) return false;
  if (entry.manifest.activation !== 'live') return entry.enabled;
  const { live } = await activationSettings(sql);
  return live[id] ?? entry.enabled;
}

async function activationSettings(sql: Transaction | ReturnType<typeof connection>) {
  const rows = await sql<
    { key: string; value: Flags }[]
  >`select key,value from host.settings where key in ('desiredPlugins','livePlugins','stagedPlugins')`;
  const flags = (key: string): Flags =>
    Object.assign(Object.create(null), rows.find((row) => row.key === key)?.value);
  return {
    desired: flags('desiredPlugins'),
    live: flags('livePlugins'),
    staged: flags('stagedPlugins'),
  };
}
async function saveFlags(
  tx: Transaction,
  key: 'desiredPlugins' | 'livePlugins' | 'stagedPlugins',
  flags: Flags,
) {
  await tx`insert into host.settings(key,value) values(${key},${tx.json(flags)}) on conflict(key) do update set value=excluded.value`;
}
function statuses({ desired, live, staged }: Awaited<ReturnType<typeof activationSettings>>) {
  return entries.map(({ manifest, enabled: deployed }) => {
    const { id, name, description, version, required, activation } = manifest;
    const enabled = activation === 'live' ? (live[id] ?? deployed) : deployed;
    const desiredEnabled = desired[id] ?? enabled;
    const stagedEnabled =
      activation === 'deployment' && staged[id] !== enabled ? (staged[id] ?? null) : null;
    return {
      id,
      name,
      description,
      version,
      required,
      activation,
      enabled,
      desiredEnabled,
      dependencies: Object.keys(manifest.dependencies),
      stagedEnabled,
      pending: desiredEnabled !== enabled || stagedEnabled !== null,
    };
  });
}
export async function pluginStatus(
  sql: Transaction | ReturnType<typeof connection> = connection(),
) {
  return statuses(await activationSettings(sql));
}

// Run under the migration transaction before replacing the previous artifact's composition.
export async function initializePluginActivation(tx: Transaction) {
  const [previous] = await tx<
    { value: { id: string; enabled: boolean; defaultEnabled?: boolean }[] }[]
  >`select value from host.settings where key='composition'`;
  const settings = await activationSettings(tx);
  for (const entry of entries) {
    const { id, activation } = entry.manifest;
    const prior = previous?.value.find((p) => p.id === id);
    const previousEnabled = prior?.defaultEnabled ?? prior?.enabled ?? entry.enabled;
    if (activation === 'live') {
      settings.live[id] ??= previousEnabled;
      if (settings.desired[id] === settings.live[id]) delete settings.desired[id];
      delete settings.staged[id];
    } else if (settings.staged[id] === undefined) {
      // Old clients stored a full snapshot, including plugins with no pending request.
      if (settings.desired[id] === previousEnabled || settings.desired[id] === entry.enabled)
        delete settings.desired[id];
    } else if (settings.staged[id] === entry.enabled) {
      if (settings.desired[id] === entry.enabled) delete settings.desired[id];
      delete settings.staged[id];
    }
  }
  validateComposition(
    manifests,
    statuses(settings)
      .filter((p) => p.enabled)
      .map((p) => p.id),
  );
  await saveFlags(tx, 'livePlugins', settings.live);
  await saveFlags(tx, 'desiredPlugins', settings.desired);
  await saveFlags(tx, 'stagedPlugins', settings.staged);
}

export async function setPluginActivation(body: unknown) {
  const input = operationContracts.host.plugins.input.parse(body);
  return transaction(async (tx) => {
    const settings = await activationSettings(tx);
    const plugins = statuses(settings);
    const plugin = plugins.find((p) => p.id === input.id);
    assert(plugin, 'not_found', 'This plugin is not included in the installed release.', 404);
    const live = plugin.activation === 'live';
    // Immediate changes check running dependencies. Staged changes check the requested build.
    const activeIds = plugins
      .filter((p) => {
        if (p.id === plugin.id) return input.enabled;
        return live || p.activation === 'live' ? p.enabled : p.desiredEnabled;
      })
      .map((p) => p.id);
    try {
      if (live) validateComposition(manifests, activeIds);
      else validatePluginBuild(manifests, activeIds);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new AppError('invalid_plugin_change', error.message, 409);
    }
    if (live) {
      settings.live[plugin.id] = input.enabled;
      await saveFlags(tx, 'livePlugins', settings.live);
      delete settings.desired[plugin.id]; // Explicitly apply or dismiss an outstanding legacy request.
    } else if (input.enabled === plugin.enabled && plugin.stagedEnabled === null) {
      delete settings.desired[plugin.id];
    } else {
      settings.desired[plugin.id] = input.enabled;
    }
    await saveFlags(tx, 'desiredPlugins', settings.desired);
    const pending = !live && (plugin.enabled !== input.enabled || plugin.stagedEnabled !== null);
    return {
      pending,
      message: pending ? 'Change requested for the next deployment.' : 'Plugin setting saved.',
    };
  });
}
