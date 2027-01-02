import { z } from 'zod';
import semver from 'semver';

export const HOST_API_VERSION = '1.14.0';
export const pluginCategorySchema = z.enum(['core', 'data-integration', 'insights', 'tools']);
export type PluginCategory = z.infer<typeof pluginCategorySchema>;
const liveSlotKinds = new Set(['workout-actions', 'plugin-settings']);
const localPath = z
  .string()
  .regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/)
  .refine(
    (v) => !v.split('/').some((s) => s === '.' || s === '..'),
    'Paths must stay inside the plugin directory.',
  );
export const manifestSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
    name: z.string().min(1),
    description: z.string(),
    version: z.string().refine((v) => !!semver.valid(v)),
    hostApi: z.string().refine((v) => !!semver.validRange(v)),
    dependencies: z.record(z.string(), z.string()).default({}),
    optionalDependencies: z.record(z.string(), z.string()).default({}),
    required: z.boolean().default(false),
    category: pluginCategorySchema.optional(),
    sports: z
      .array(z.string().regex(/^[a-z][a-z0-9_]*$/))
      .refine((sports) => new Set(sports).size === sports.length, 'Duplicate sport.')
      .default([]),
    activation: z.enum(['deployment', 'live', 'managed']).default('deployment'),
    workoutValidator: localPath.optional(),
    client: localPath.optional(),
    server: localPath.optional(),
    public: z
      .object({
        shared: localPath.optional(),
        client: localPath.optional(),
        server: localPath.optional(),
      })
      .strict()
      .default({}),
    routes: z
      .array(
        z.object({
          path: z.string().regex(/^\/[a-z0-9/-]*$/),
          title: z.string(),
          icon: z.string().optional(),
        }),
      )
      .default([]),
    slots: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z][a-z0-9-]*$/),
          kind: z.enum([
            'calendar',
            'calendar-header',
            'inspector',
            'workout-actions',
            'workout-badge',
            'dashboard',
            'workspace',
            'onboarding',
            'activity-detail',
            'charts-section',
            'plugin-settings',
            'navigation-fact',
          ]),
          title: z.string().min(1),
        }),
      )
      .default([]),
    schema: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
    migrations: z.array(localPath).default([]),
    services: z.array(z.string()).default([]),
    jobs: z.array(z.string()).default([]),
    capabilities: z.array(z.string()).default([]),
    configuration: z.record(z.string(), z.unknown()).default({}),
  })
  .strict()
  .refine(
    (m) => !m.required || !m.category || m.category === 'core',
    'Required plugins must use the core category.',
  )
  .refine(
    (m) => m.activation !== 'managed' || (!m.required && !!m.server && !m.workoutValidator),
    'Managed activation requires an optional server plugin without a static workout validator.',
  )
  .refine(
    (m) => m.activation !== 'managed' || !m.migrations.length || !!m.schema,
    'Managed migrations require an owned schema for backup and runtime grants.',
  )
  .refine(
    (m) =>
      m.activation !== 'live' ||
      (!!m.client &&
        (m.routes.length > 0 || m.slots.some((slot) => slot.kind === 'workout-actions')) &&
        m.slots.every((slot) => liveSlotKinds.has(slot.kind)) &&
        !m.required &&
        !m.server &&
        !m.schema &&
        !m.migrations.length &&
        !m.jobs.length &&
        !m.services.length &&
        !m.capabilities.length &&
        !Object.keys(m.public).length),
    'Live activation requires an optional client page or workout action without services, jobs, server entries or migrations.',
  );
export type PluginManifest = z.infer<typeof manifestSchema>;
export function resolvePluginCategory(manifest: PluginManifest): PluginCategory {
  if (manifest.required) return 'core';
  return manifest.category ?? (manifest.activation === 'managed' ? 'data-integration' : 'tools');
}

export type CompositionEntry = { path: string; enabled: boolean; version: string };
export type Composition = { apiVersion: 1; plugins: CompositionEntry[] };

/** Release/backup records describe code present in the artifact, independent of owner settings. */
export function installedPlugin({
  enabled,
  manifest,
}: {
  enabled: boolean;
  manifest: { id: string; version: string; activation?: string };
}) {
  return {
    id: manifest.id,
    version: manifest.version,
    enabled: enabled || manifest.activation === 'live' || manifest.activation === 'managed',
    ...(manifest.activation === 'live' || manifest.activation === 'managed'
      ? { defaultEnabled: enabled }
      : {}),
  };
}

export function sameInstalledComposition(left: unknown, right: unknown) {
  const fields = ['id', 'version', 'enabled', 'defaultEnabled'];
  return JSON.stringify(left, fields) === JSON.stringify(right, fields);
}

/** Deployment requests must also satisfy the dependencies of all bundled plugins. */
export function validatePluginBuild(manifests: PluginManifest[], enabledIds: string[]) {
  const active = validateComposition(manifests, enabledIds);
  const initiallyOff = manifests.filter(
    (m) => m.activation !== 'deployment' && !enabledIds.includes(m.id),
  );
  if (!initiallyOff.length) return active;
  return validateComposition(manifests, [...enabledIds, ...initiallyOff.map((m) => m.id)]);
}

/** Validates the whole trusted composition before evaluating plugin entry points. */
export function validateComposition(
  manifests: PluginManifest[],
  enabledIds: string[],
): PluginManifest[] {
  const all = new Map<string, PluginManifest>();
  for (const input of manifests) {
    const m = manifestSchema.parse(input);
    if (m.id === 'host') throw new Error('Reserved plugin ID: host');
    if (all.has(m.id)) throw new Error(`Duplicate plugin ID: ${m.id}`);
    if (!semver.satisfies(HOST_API_VERSION, m.hostApi))
      throw new Error(`Incompatible host API: ${m.id}`);
    all.set(m.id, m);
  }
  const enabled = new Set(enabledIds);
  for (const id of enabled) if (!all.has(id)) throw new Error(`Unknown enabled plugin: ${id}`);
  const schemas = new Set<string>(['host']);
  const routes = new Set<string>(),
    visiting = new Set<string>(),
    visited = new Set<string>(),
    ordered: PluginManifest[] = [];
  const visit = (m: PluginManifest) => {
    if (visiting.has(m.id)) throw new Error(`Plugin dependency cycle: ${m.id}`);
    if (visited.has(m.id)) return;
    visiting.add(m.id);
    for (const [id, range] of Object.entries(m.dependencies)) {
      const dependency = all.get(id);
      if (!dependency || !enabled.has(id) || !semver.satisfies(dependency.version, range))
        throw new Error(
          `Unsatisfied dependency ${m.id} → ${id} ${range}. ${m.name} requires ${dependency?.name ?? id} (${range}) to be installed and enabled.`,
        );
      visit(dependency);
    }
    for (const [id, range] of Object.entries(m.optionalDependencies)) {
      const dependency = all.get(id);
      if (dependency && enabled.has(id) && !semver.satisfies(dependency.version, range))
        throw new Error(`Incompatible optional dependency ${m.id} → ${id}`);
    }
    for (const route of m.routes) {
      if (
        ['/', '/login', '/plugins'].includes(route.path) ||
        route.path === '/api' ||
        route.path.startsWith('/api/')
      )
        throw new Error(`Reserved host route: ${route.path}`);
      if (routes.has(route.path)) throw new Error(`Duplicate route: ${route.path}`);
      routes.add(route.path);
    }
    if (m.schema) {
      if (schemas.has(m.schema)) throw new Error(`Duplicate owned schema: ${m.schema}`);
      schemas.add(m.schema);
    }
    visiting.delete(m.id);
    visited.add(m.id);
    ordered.push(m);
  };
  for (const m of all.values()) {
    if (m.required && !enabled.has(m.id))
      throw new Error(`Required plugin cannot be disabled: ${m.id}`);
    if (enabled.has(m.id)) visit(m);
  }
  return ordered;
}

export type OperationContext = {
  actor: 'owner' | 'agent';
  grantId?: string;
  /** Server-only identity for operations scoped to a shared demo visitor. */
  demoSessionHash?: string;
};
export type UploadedFile = { name: string; bytes: Uint8Array };
export type UploadOperation = {
  maxBytes: number;
  handle: (file: UploadedFile, metadata: unknown, context: OperationContext) => Promise<unknown>;
};
export type ServerPlugin = {
  operations: Record<string, (body: unknown, context: OperationContext) => Promise<unknown>>;
  downloads?: Record<
    string,
    (id: string, context: OperationContext) => Promise<{ bytes: Uint8Array; type: string }>
  >;
  uploads?: Record<string, UploadOperation>;
  jobs?: Record<string, (job: any) => Promise<void>>;
  schedule?: () => Promise<void>;
};
