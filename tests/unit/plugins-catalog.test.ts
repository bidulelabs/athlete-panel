import { describe, expect, it } from 'vitest';
import { pluginInfoSchema, type PluginInfo } from '@athlete-panel/contracts';
import { registry } from '../../instance/registry.metadata';
import {
  activationLabel,
  buildPluginCatalog,
  pluginState,
  type CatalogFilters,
} from '../../packages/ui/src/plugins-catalog';

const installed = registry.map(({ manifest, enabled }) =>
  pluginInfoSchema.parse({
    ...manifest,
    dependencies: Object.keys(manifest.dependencies),
    enabled,
    desiredEnabled: enabled,
    pending: false,
  }),
);

const catalog = (filters: Partial<CatalogFilters> = {}, plugins = installed) =>
  buildPluginCatalog(plugins, { query: '', sport: 'all', status: 'all', ...filters });
const ids = (result: ReturnType<typeof catalog>) =>
  result.sections.flatMap((s) => s.plugins.map((p) => p.id)).sort();
const extension = (id: string, sports: string[] = []): PluginInfo =>
  pluginInfoSchema.parse({
    id,
    name: id,
    description: 'Custom extension',
    version: '1.0.0',
    enabled: false,
    desiredEnabled: false,
    required: false,
    dependencies: [],
    pending: false,
    sports,
  });

describe('installed plugin catalog', () => {
  it('groups the default composition once and keeps required foundations last', () => {
    const result = catalog();
    expect(result.counts).toEqual({ all: 16, enabled: 9, available: 7, pending: 0 });
    expect(result.sections.map((s) => [s.title, s.plugins.length])).toEqual([
      ['Data integrations', 4],
      ['Cycling', 3],
      ['Insights & tools', 4],
      ['Core workspace', 5],
    ]);
    expect(new Set(ids(result)).size).toBe(16);
    expect(result.expandCore).toBe(false);
    expect(result.sections.at(-1)?.plugins.every((p) => p.required)).toBe(true);
    expect(result.showPending).toBe(false);
  });

  it('intersects sport with status and free text across groups', () => {
    const sport = 'sport:cycling';
    expect(ids(catalog({ sport }))).toEqual([
      'cycling-power',
      'cycling-zwo-export',
      'igpsport',
      'trainer-control',
    ]);
    expect(catalog({ sport, status: 'enabled' })).toMatchObject({
      total: 1,
      counts: { all: 4, available: 3 },
    });
    expect(ids(catalog({ sport, status: 'available', query: '  DATA integration   ' }))).toEqual([
      'igpsport',
    ]);
    expect(ids(catalog({ query: 'CYCLING zwift' }))).toEqual(['cycling-zwo-export']);
    expect(ids(catalog({ query: 'smart trainer' }))).toEqual(['trainer-control']);
    expect(catalog({ sport: 'multi-sport' }).total).toBe(12);
  });

  it('derives sport groups by label and lists multi-sport tools only once', () => {
    const plugins = [
      extension('pool', ['swimming']),
      extension('pace', ['running']),
      extension('gym', ['fitness_equipment']),
      extension('brick', ['swimming', 'running']),
      extension('general'),
    ];
    const result = catalog({}, plugins);
    expect(result.sportFilters.map((s) => s.label)).toEqual([
      'All sports',
      'Gym & fitness',
      'Running',
      'Swimming',
      'Multi-sport',
    ]);
    expect(result.sections.map((s) => [s.id, s.plugins.map((p) => p.id)])).toEqual([
      ['sport:fitness_equipment', ['gym']],
      ['sport:running', ['pace']],
      ['sport:swimming', ['pool']],
      ['insights-and-tools', ['brick', 'general']],
    ]);
    expect(ids(catalog({ sport: 'sport:swimming' }, plugins))).toEqual(['brick', 'pool']);
    expect(ids(catalog({ sport: 'sport:running' }, plugins))).toEqual(['brick', 'pace']);
    expect(ids(catalog({ sport: 'multi-sport' }, plugins))).toEqual(['brick', 'general']);
    expect(ids(catalog({ query: 'gym & fitness' }, plugins))).toEqual(['gym']);
    expect(catalog({}, [extension('general')]).sportFilters).toEqual([]);
    expect(catalog({}, [extension('custom', ['constructor'])]).sections[0]?.title).toBe(
      'Constructor',
    );
  });

  it('shows Pending while requests exist, then falls back to All when the last one finishes', () => {
    const pending = { ...extension('pending'), desiredEnabled: true, pending: true };
    const result = catalog({ status: 'pending' }, [...installed, pending]);
    expect(result.showPending).toBe(true);
    expect(result.counts.pending).toBe(1);
    expect(ids(result)).toEqual(['pending']);
    expect(catalog({ status: 'pending' })).toMatchObject({
      status: 'all',
      showPending: false,
      total: 16,
    });
    expect(pluginState(pending)).toEqual({ label: 'Off now · Enable requested', tone: 'pending' });
  });

  it('does not describe optional Core plugins as permanently enabled', () => {
    const optional = { ...extension('optional'), category: 'core' as const };
    const result = catalog({ status: 'available' }, [optional]);
    expect(result.sections[0]).toMatchObject({
      id: 'core',
      description: 'Workspace features and extensions',
      plugins: [optional],
    });
    expect(pluginState(optional).label).toBe('Available');
  });

  it('expands Core on a matching search or when only foundations remain', () => {
    const result = catalog({ query: 'agent-bridge' });
    expect(result.expandCore).toBe(true);
    expect(ids(result)).toEqual(['agent-bridge']);
    const agent = result.sections[0]!.plugins[0]!;
    expect(pluginState(agent)).toEqual({ label: 'Required', tone: 'required' });
    expect(activationLabel(agent)).toBe('Required foundation');
    expect(catalog({ status: 'enabled' }, [agent, extension('other')]).expandCore).toBe(true);
    expect(catalog({ query: 'zwift' }).expandCore).toBe(false);
  });
});

describe('plugin state', () => {
  it('keeps older response defaults and distinguishes activation modes and failures', () => {
    const plugin = pluginInfoSchema.parse({
      ...extension('custom'),
      sports: undefined,
      category: undefined,
    });
    expect(plugin).toMatchObject({ sports: [], category: 'tools' });
    expect(pluginState(plugin)).toEqual({ tone: 'muted', label: 'Available' });
    expect(pluginState({ ...plugin, enabled: true })).toEqual({ tone: 'active', label: 'Enabled' });
    expect(activationLabel(plugin)).toBe('Applies on next deployment');
    expect(activationLabel({ ...plugin, activation: 'live' })).toBe('Instant switch');
    expect(activationLabel({ ...plugin, activation: 'managed' })).toBe('Managed integration');
    expect(
      pluginState({
        ...plugin,
        pending: true,
        managed: {
          phase: 'failed-sql',
          operationId: 'op',
          activated: false,
          managerAvailable: true,
        },
      }),
    ).toEqual({ tone: 'danger', label: 'Needs attention' });
  });
});
