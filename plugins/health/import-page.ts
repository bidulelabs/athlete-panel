import type { ActivitySources, WorkspaceEnvelope } from '@athlete-panel/contracts';

const IMPORT_PAGES = [
  { source: 'garmin', path: '/garmin' },
  { source: 'coros', path: '/coros' },
] as const;

/** Where health data is managed: the chosen source first, never a disabled plugin's page. */
export function importPage(
  envelope: Pick<WorkspaceEnvelope, 'plugins'> & { activitySources: ActivitySources },
): string | null {
  const available = IMPORT_PAGES.filter(({ source }) =>
    envelope.plugins.some((plugin) => plugin.id === source && plugin.enabled),
  );
  const chosen = available.find(({ source }) => envelope.activitySources.selected.includes(source));
  return (chosen ?? available[0])?.path ?? null;
}
