import { sportTypeLabel, type PluginInfo } from '@athlete-panel/contracts';

function managedLabel(
  plugin: PluginInfo,
  { phase, activated }: NonNullable<PluginInfo['managed']>,
) {
  if (phase === 'review') return plugin.enabled ? 'Enabled · Review' : 'Off · Review';
  if (phase.startsWith('failed')) return 'Needs attention';
  if (phase !== 'idle') return plugin.desiredEnabled ? 'Enabling…' : 'Disabling…';
  return plugin.enabled ? 'Enabled' : activated ? 'Disabled' : 'Available';
}

export function pluginStatusLabel(plugin: PluginInfo) {
  if (plugin.managed) return managedLabel(plugin, plugin.managed);
  if (plugin.required) return 'Required';
  const active = plugin.enabled ? 'On now' : 'Off now';
  if (plugin.stagedEnabled !== null) {
    const staged = plugin.stagedEnabled ? 'Enable staged' : 'Disable staged';
    const revision = plugin.stagedEnabled === plugin.desiredEnabled ? '' : ' · Restaging requested';
    return `${active} · ${staged}${revision}`;
  }
  if (plugin.pending)
    return `${active} · ${plugin.desiredEnabled ? 'Enable requested' : 'Disable requested'}`;
  return active;
}

function managedStep(
  plugin: PluginInfo,
  plugins: PluginInfo[],
  { phase, managerAvailable, activated }: NonNullable<PluginInfo['managed']>,
) {
  if (phase === 'review')
    return `Previous request to ${plugin.desiredEnabled ? 'enable' : 'disable'} this integration. Apply or withdraw it.`;
  if (phase === 'failed-sql')
    return 'Database setup failed. The integration is off. Check the installed migration files and retry.';
  if (phase === 'failed-permissions')
    return 'Database setup completed. Check application permissions and retry to finish activation.';
  if (phase === 'failed-validation')
    return 'Check the installed release and plugin dependencies, then retry.';
  if (phase !== 'idle' && !managerAvailable)
    return `Request saved. Ask your operator to start the plugin manager or run pnpm plugin-manager apply ${plugin.id} on this release.`;
  if (phase === 'queued')
    return plugin.desiredEnabled
      ? 'Waiting for the plugin manager.'
      : 'Waiting for current work to finish.';
  if (phase === 'migrating') return 'Preparing the database…';
  if (phase === 'permissions') return 'Checking database access…';
  const blocker = dependencyBlocker(plugin, plugins);
  if (blocker) return blocker;
  if (plugin.enabled) return 'Manage connections and sync in Activity sources.';
  return activated
    ? 'Saved connections and imported activities are retained.'
    : 'Enable to prepare storage. Connect an account separately.';
}

export function pluginNextStep(plugin: PluginInfo, plugins: PluginInfo[]) {
  if (plugin.managed) return managedStep(plugin, plugins, plugin.managed);
  if (plugin.required || !plugin.pending) return null;
  if (plugin.activation === 'live')
    return 'Request carried over from an earlier release. Apply it now or withdraw it.';
  if (plugin.stagedEnabled !== null) {
    return plugin.stagedEnabled === plugin.desiredEnabled
      ? 'Staged for the next build. Waiting for the server operator to deploy it.'
      : 'Revised request saved. Waiting for the server operator to restage and deploy it.';
  }
  return 'Request saved. Waiting for the server operator to deploy it.';
}

export function dependencyBlocker(plugin: PluginInfo, plugins: PluginInfo[]) {
  if (!plugin.enabled) {
    const missing = plugin.dependencies.find(
      (id) => !plugins.some((p) => p.id === id && p.enabled),
    );
    if (missing) return `Enable ${plugins.find((p) => p.id === missing)?.name ?? missing} first.`;
  } else {
    const dependent = plugins.find((p) => p.enabled && p.dependencies.includes(plugin.id));
    if (dependent) return `Required by ${dependent.name}. Disable it first.`;
  }
  return null;
}

export type CatalogFilters = {
  query: string;
  sport: string;
  status: 'all' | 'enabled' | 'available' | 'pending';
};
export type CatalogSection = {
  id: string;
  title: string;
  description?: string;
  plugins: PluginInfo[];
};

export function activationLabel(plugin: PluginInfo) {
  if (plugin.required) return 'Required foundation';
  switch (plugin.activation) {
    case 'live':
      return 'Instant switch';
    case 'managed':
      return 'Managed integration';
    case 'deployment':
      return 'Applies on next deployment';
  }
}

export function pluginState(plugin: PluginInfo) {
  const phase = plugin.managed?.phase;
  const tone = plugin.required
    ? 'required'
    : phase?.startsWith('failed')
      ? 'danger'
      : plugin.pending
        ? 'pending'
        : plugin.enabled
          ? 'active'
          : 'muted';
  const label =
    plugin.required || plugin.managed || plugin.pending
      ? pluginStatusLabel(plugin)
      : plugin.enabled
        ? 'Enabled'
        : 'Available';
  return { tone, label } as const;
}

function sectionId(plugin: PluginInfo) {
  if (plugin.required || plugin.category === 'core') return 'core';
  if (plugin.category === 'data-integration') return 'data-integration';
  return plugin.sports.length === 1 ? `sport:${plugin.sports[0]}` : 'insights-and-tools';
}

function matchesFilters(
  plugin: PluginInfo,
  section: CatalogSection,
  sport: string,
  words: string[],
) {
  const multi = plugin.sports.length !== 1;
  if (
    sport !== 'all' &&
    !(sport === 'multi-sport' ? multi : plugin.sports.some((s) => `sport:${s}` === sport))
  )
    return false;
  const terms = [
    plugin.name,
    plugin.description,
    plugin.id,
    plugin.category,
    plugin.category.replaceAll('-', ' '),
    section.title,
    ...plugin.sports.map(sportTypeLabel),
    multi ? 'Multi-sport' : '',
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => terms.includes(word));
}

export function buildPluginCatalog(plugins: readonly PluginInfo[], filters: CatalogFilters) {
  const sports = [...new Set(plugins.flatMap((p) => p.sports))]
    .map((sport) => ({ id: `sport:${sport}`, label: sportTypeLabel(sport), sport }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const groups = [
    {
      id: 'data-integration',
      title: 'Data integrations',
      description: 'Connect watches, bike computers and health apps',
    },
    ...sports.map(({ id, label }) => ({ id, title: label })),
    {
      id: 'insights-and-tools',
      title: 'Insights & tools',
      description: 'Analytics, planning and workspace extensions',
    },
    { id: 'core', title: 'Core workspace', description: 'Workspace features and extensions' },
  ];
  const byId = new Map<string, CatalogSection>(
    groups.map((group) => [group.id, { ...group, plugins: [] }]),
  );
  const counts = { all: 0, enabled: 0, available: 0, pending: 0 };
  const query = filters.query.toLowerCase().trim();
  const words = query.split(/\s+/);
  const showPending = plugins.some((p) => p.pending);
  // A poll can finish the last request while the Pending filter is selected.
  const status = filters.status === 'pending' && !showPending ? 'all' : filters.status;
  const sportFilters = sports.length
    ? [
        { id: 'all', label: 'All sports', sport: null },
        ...sports,
        { id: 'multi-sport', label: 'Multi-sport', sport: null },
      ]
    : [];
  const sport = sportFilters.find((s) => s.id === filters.sport)?.id ?? 'all';
  let total = 0;
  for (const plugin of plugins) {
    const section = byId.get(sectionId(plugin))!;
    if (!matchesFilters(plugin, section, sport, words)) continue;
    const state = plugin.enabled ? 'enabled' : 'available';
    counts.all++;
    counts[state]++;
    if (plugin.pending) counts.pending++;
    if (status === 'pending' ? !plugin.pending : status !== 'all' && status !== state) continue;
    section.plugins.push(plugin);
    total++;
  }
  const sections = [...byId.values()].filter((s) => s.plugins.length);
  const coreMatches = byId.get('core')!.plugins.length;
  return {
    sections,
    total,
    counts,
    showPending,
    status,
    sport,
    sportFilters,
    expandCore: coreMatches > 0 && (!!query || coreMatches === total),
  };
}
