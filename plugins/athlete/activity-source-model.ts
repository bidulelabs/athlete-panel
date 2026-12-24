import {
  activityProviderLabel,
  type ActivitySources,
  type GarminConnection,
  type ImportProvider,
  type PluginInfo,
} from '@athlete-panel/contracts';
import { Bike, HeartPulse, Mountain, Watch } from 'lucide-react';

export const sources = [
  {
    id: 'garmin',
    icon: Watch,
    description: 'Activities and daily health from Garmin Connect.',
    methods: [
      {
        id: 'account',
        label: 'Garmin Personal API',
        detail: 'Use your Garmin Personal API key to import activities and daily health.',
      },
    ],
  },
  {
    id: 'apple-health',
    icon: HeartPulse,
    description: 'Apple Watch workouts and routes via Sync for Health on iPhone.',
    methods: [
      {
        id: 'account',
        label: 'Pair your iPhone',
        detail:
          'Use Sync for Health on your iPhone to send workouts. Sharing GPS routes is optional.',
      },
    ],
  },
  {
    id: 'coros',
    icon: Mountain,
    description: 'Watch activities, sleep and heart rate, or FIT files.',
    methods: [
      {
        id: 'fit',
        label: 'Import FIT files',
        detail: 'Use files from your watch or the COROS app. No account needed.',
      },
      { id: 'account', label: 'Sync activities', detail: 'Use your COROS Training Hub account.' },
      {
        id: 'sleep',
        label: 'Sync sleep and daily health',
        detail: 'Authorize COROS to share sleep, steps and stress.',
      },
    ],
  },
  {
    id: 'igpsport',
    icon: Bike,
    description: 'Bike rides from your account or FIT files over USB.',
    methods: [
      {
        id: 'fit',
        label: 'Import FIT files',
        detail: 'Copy rides from your bike computer over USB. No account needed.',
      },
      {
        id: 'account',
        label: 'Sync rides',
        detail: 'Use your iGPSPORT account to import rides automatically.',
      },
    ],
  },
] as const;

function activation(plugin: PluginInfo) {
  const managed = plugin.managed;
  if (managed) {
    if (managed.phase === 'review') return ['Review', 'Review request'] as const;
    if (managed.phase.startsWith('failed')) return ['Review', 'Needs attention'] as const;
    if (managed.phase !== 'idle')
      return [
        'Details',
        !managed.managerAvailable
          ? 'Waiting for server'
          : plugin.desiredEnabled
            ? 'Setting up…'
            : 'Disabling…',
      ] as const;
    if (!plugin.enabled && managed.activated) return ['Re-enable', 'Disabled'] as const;
  }
}

function nextAction(
  id: ImportProvider,
  plugin: PluginInfo,
  activity: ActivitySources,
  garmin: GarminConnection,
) {
  const change = activation(plugin);
  if (change) return change;
  if (!plugin.enabled) return ['Set up', null] as const;
  if (
    activity.connected?.includes(id) ??
    (id === 'garmin' && garmin.connected && activity.selected.includes(id))
  ) {
    if (activity.paused?.includes(id)) return ['Manage', 'Imports paused'] as const;
    if (id === 'garmin' && !garmin.verified)
      return ['Manage', garmin.lastError ? 'Needs attention' : 'Key saved'] as const;
    if (id === 'apple-health' && !activity.appleHealth?.testedAt)
      return ['Manage', 'Waiting for iPhone test'] as const;
    return ['Manage', 'Connected'] as const;
  }
  if (activity.fileImports?.some((source) => source === id))
    return ['Manage', 'File import'] as const;
  if (activity.selected.includes(id)) return ['Continue', 'Setup incomplete'] as const;
  return ['Set up', null] as const;
}
export function activitySourceRows(
  plugins: PluginInfo[],
  activity: ActivitySources,
  garmin: GarminConnection,
) {
  return sources.flatMap((source) => {
    const plugin = plugins.find((p) => p.id === source.id);
    if (!plugin || (!plugin.enabled && !plugin.managed)) return [];
    const [action, status] = nextAction(source.id, plugin, activity, garmin);
    return [{ source, plugin, action, status, name: activityProviderLabel(source.id) }];
  });
}
export type SourceRow = ReturnType<typeof activitySourceRows>[number];
