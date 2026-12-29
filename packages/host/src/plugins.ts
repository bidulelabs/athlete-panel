import { randomUUID } from 'node:crypto';
import { isPublicDemo } from './public-demo';
import { operationContracts, type PluginInfo } from '@athlete-panel/contracts';
import { registry, schemaSignature } from '../../../instance/registry.metadata';
import {
  manifestSchema,
  resolvePluginCategory,
  validateComposition,
  validatePluginBuild,
} from '../../plugin-sdk/src';
import { connection, pluginLeases, transaction, type Transaction } from './db';
import { AppError, assert } from './errors';

const entries = registry.map(({ enabled, manifest }) => ({
  enabled,
  manifest: manifestSchema.parse(manifest),
}));
export const manifests = entries.map((entry) => entry.manifest);
type Flags = Record<string, boolean>;

// Only static foundations can be checked without a database read.
export function isDeployedPluginEnabled(id: string) {
  return entries.some(
    (e) => e.manifest.id === id && e.enabled && e.manifest.activation === 'deployment',
  );
}

/** Use the caller's snapshot for runtime activation across all three modes. */
export async function readRuntimePluginEnabled(
  id: string,
  sql: Transaction | ReturnType<typeof connection> = connection(),
) {
  const entry = entries.find((e) => e.manifest.id === id);
  if (!entry) return false;
  if (entry.manifest.activation === 'managed') {
    const [active] =
      await sql`select 1 from host.plugin_activation where id=${id} and release=${schemaSignature}
      and enabled and (target or phase='review')`;
    return !!active;
  }
  if (entry.manifest.activation !== 'live') return entry.enabled;
  const { live } = await activationSettings(sql);
  return live[id] ?? entry.enabled;
}

// Hold through network calls and the final domain commit. The manager takes the exclusive
// counterpart before publishing disable, without holding the domain writer lock while waiting.
export async function withServerPlugin<T>(id: string, run: () => Promise<T>): Promise<T> {
  if (isDeployedPluginEnabled(id)) return run();
  assert(
    manifests.some((m) => m.id === id && m.activation === 'managed'),
    'plugin_disabled',
    'This plugin is not enabled.',
    404,
  );
  return (await pluginLeases().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock_shared(736147004, hashtext(${id}))`;
    assert(
      await readRuntimePluginEnabled(id, tx),
      'plugin_disabled',
      'This plugin is not enabled.',
      404,
    );
    return run();
  })) as T;
}

type Managed = NonNullable<PluginInfo['managed']> & {
  id: string;
  enabled: boolean;
  target: boolean;
  release: string;
};
async function activationSettings(sql: Transaction | ReturnType<typeof connection>) {
  const rows = await sql<
    { key: string; value: Flags }[]
  >`select key,value from host.settings where key in ('desiredPlugins','livePlugins','stagedPlugins')`;
  const flags = (key: string): Flags =>
    Object.assign(Object.create(null), rows.find((row) => row.key === key)?.value);
  const states = await sql<
    Managed[]
  >`select id, enabled, activated, target, phase, release, operation_id as "operationId",
    exists(select 1 from host.settings where key='pluginManager' and value->>'release'= ${schemaSignature}
      and (value->>'at')::timestamptz > now()-interval '30 seconds') as "managerAvailable"
    from host.plugin_activation`;
  return {
    managed: new Map(states.map((row) => [row.id, row])),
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
function statuses({
  desired,
  live,
  staged,
  managed,
}: Awaited<ReturnType<typeof activationSettings>>) {
  return entries.map(({ manifest, enabled: deployed }) => {
    const { id, name, description, version, required, activation } = manifest;
    const state = activation === 'managed' ? managed.get(id) : undefined;
    const enabled =
      activation === 'managed'
        ? !!state?.enabled &&
          state.release === schemaSignature &&
          (state.target || state.phase === 'review')
        : activation === 'live'
          ? (live[id] ?? deployed)
          : deployed;
    const desiredEnabled = state?.target ?? desired[id] ?? enabled;
    const stagedEnabled =
      activation === 'deployment' && staged[id] !== enabled ? (staged[id] ?? null) : null;
    return {
      id,
      name,
      description,
      version,
      required,
      category: resolvePluginCategory(manifest),
      sports: manifest.sports,
      activation,
      enabled,
      desiredEnabled,
      dependencies: Object.keys(manifest.dependencies),
      stagedEnabled,
      ...(state
        ? {
            managed: {
              phase: state.phase,
              activated: state.activated,
              operationId: state.operationId,
              managerAvailable: state.managerAvailable,
            },
          }
        : {}),
      pending:
        (!!state && state.phase !== 'idle') || desiredEnabled !== enabled || stagedEnabled !== null,
    };
  });
}
export async function pluginStatus(
  sql: Transaction | ReturnType<typeof connection> = connection(),
) {
  return statuses(await activationSettings(sql));
}

// Run under the migration transaction before replacing the previous artifact's composition.
export async function initializePluginActivation(tx: Transaction, fresh: boolean) {
  const [previous] = await tx<
    { value: { id: string; version: string; enabled: boolean; defaultEnabled?: boolean }[] }[]
  >`select value from host.settings where key='composition'`;
  if (
    !fresh &&
    (!Array.isArray(previous?.value) ||
      !previous.value.length ||
      previous.value.some(
        (p) =>
          !p ||
          typeof p.id !== 'string' ||
          typeof p.enabled !== 'boolean' ||
          typeof p.version !== 'string',
      ) ||
      new Set(previous.value.map((p) => p.id)).size !== previous.value.length ||
      !manifests
        .filter((m) => m.required)
        .every((m) => previous.value.some((p) => p.id === m.id && p.enabled)))
  ) {
    throw new Error(
      'Missing or invalid previous composition. Review the installed release and restore its composition before upgrading.',
    );
  }
  const settings = await activationSettings(tx);
  const bundled = entries
    .filter((e) => e.manifest.activation === 'managed')
    .map((e) => e.manifest.id);
  await tx`update host.plugin_activation set enabled=false, target=false, phase='idle',operation_id=gen_random_uuid()
    where not (id=any(${bundled}::text[])) and (enabled or phase<>'idle')`;
  for (const entry of entries) {
    const { id, activation } = entry.manifest;
    if (entry.manifest.required) {
      delete settings.desired[id];
      delete settings.staged[id];
      continue;
    }
    const prior = previous?.value.find((p) => p.id === id);
    const previousEnabled = prior?.defaultEnabled ?? prior?.enabled ?? entry.enabled;
    if (activation === 'managed') {
      const current = settings.managed.get(id);
      // The old release stored the deployed choice. Once converted, the composition
      // describes only the artifact and must never override host.plugin_activation.
      if (!current) {
        if (prior?.defaultEnabled !== undefined)
          throw new Error(
            `Missing managed activation record for ${id}. Restore from a matching backup.`,
          );
        const enabled = fresh ? entry.enabled : (prior?.enabled ?? false);
        const requested = settings.desired[id] ?? settings.staged[id] ?? enabled;
        await tx`insert into host.plugin_activation(id,release,enabled,activated,target,phase)
          values(${id},${schemaSignature},${enabled},${enabled} or exists(select 1 from host.migrations where plugin_id=${id}),
            ${requested},${requested === enabled ? 'idle' : 'review'})`;
      } else if (current.release !== schemaSignature) {
        await tx`update host.plugin_activation set release=${schemaSignature}, operation_id=gen_random_uuid(),
          phase=case when target=enabled then 'idle' else 'review' end where id=${id}`;
      }
      delete settings.desired[id];
      delete settings.staged[id];
    } else if (activation === 'live') {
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
  await saveFlags(tx, 'livePlugins', settings.live);
  await saveFlags(tx, 'desiredPlugins', settings.desired);
  await saveFlags(tx, 'stagedPlugins', settings.staged);
  const updated = await activationSettings(tx);
  // A disable still draining work must retain a ready schema until publication.
  return validateComposition(
    manifests,
    statuses(updated)
      .filter((p) => (p.managed ? updated.managed.get(p.id)?.enabled : p.enabled))
      .map((p) => p.id),
  );
}

export async function setPluginActivation(body: unknown) {
  const input = operationContracts.host.plugins.input.parse(body);
  return transaction(async (tx) => {
    const settings = await activationSettings(tx);
    const plugins = statuses(settings);
    const plugin = plugins.find((p) => p.id === input.id);
    assert(plugin, 'not_found', 'This plugin is not included in the installed release.', 404);
    const live = plugin.activation === 'live';
    const managed = plugin.activation === 'managed';
    const state = settings.managed.get(plugin.id);
    if (managed) {
      assert(
        !isPublicDemo(),
        'public_demo_restricted',
        'Plugin changes are unavailable in the public demo.',
        403,
      );
      assert(
        state?.release === schemaSignature,
        'release_mismatch',
        'Check the installed release before changing plugins.',
        409,
      );
      if (
        state.phase !== 'review' &&
        !state.phase.startsWith('failed') &&
        state.target === input.enabled
      )
        return {
          pending: state.phase !== 'idle',
          message: state.phase === 'idle' ? 'Plugin setting saved.' : 'Change already requested.',
        };
      assert(
        !input.expectedOperationId || input.expectedOperationId === state.operationId,
        'stale_plugin',
        'Plugin status changed. Refresh and try again.',
        409,
      );
      assert(
        state.phase === 'idle' || state.phase === 'review' || state.phase.startsWith('failed'),
        'plugin_busy',
        'Wait for the current plugin change to finish.',
        409,
      );
    }
    // Immediate changes check running dependencies. Staged changes check the requested build.
    const activeIds = plugins
      .filter((p) => {
        if (p.id === plugin.id) return input.enabled;
        if (p.managed && !input.enabled && p.managed.phase !== 'review')
          return !!settings.managed.get(p.id)?.enabled || p.desiredEnabled;
        return live || managed || p.activation !== 'deployment' ? p.enabled : p.desiredEnabled;
      })
      .map((p) => p.id);
    try {
      if (live || managed) validateComposition(manifests, activeIds);
      else validatePluginBuild(manifests, activeIds);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new AppError('invalid_plugin_change', error.message, 409);
    }
    if (managed && state) {
      const pending = state.enabled !== input.enabled;
      await tx`update host.plugin_activation set target=${input.enabled}, operation_id=${randomUUID()}, requested_at=now(),
        phase=${!pending ? 'idle' : state.phase === 'failed-permissions' ? 'permissions' : 'queued'} where id=${plugin.id}`;
      return { pending, message: pending ? 'Plugin change queued.' : 'Request withdrawn.' };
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
