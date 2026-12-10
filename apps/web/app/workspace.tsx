'use client';
import { activityProviderSchema } from '@athlete-panel/contracts';
import { WorkspaceApp, type WorkspacePage } from '../../../packages/ui/src';
import { pages, slots } from '../../../instance/registry.client';
import { WorkoutActivityDialogProvider } from '../../../instance/workout-activity-dialog.client';
import { clearOfflineCalendar } from '../../../plugins/calendar/offline/storage';
import { SavedCalendar } from '../../../plugins/calendar/offline/saved-calendar';
import { sortedNavigation, workoutScopes } from '../navigation';
const workspacePages: WorkspacePage[] = sortedNavigation(pages).map((page) => {
  const source = activityProviderSchema.safeParse(page.pluginId).data;
  return {
    ...page,
    workoutScope: workoutScopes[page.path] ?? 'all',
    showInSidebar: source
      ? (envelope) => envelope?.activitySources.selected.includes(source) ?? false
      : undefined,
  };
});

export default function Workspace({
  initialPath,
  publicDemo = false,
}: {
  initialPath: string;
  publicDemo?: boolean;
}) {
  return (
    <WorkoutActivityDialogProvider>
      <WorkspaceApp
        pages={workspacePages}
        slots={slots}
        initialPath={initialPath}
        publicDemo={publicDemo}
        onSessionEnd={clearOfflineCalendar}
        offlineFallback={(props) => <SavedCalendar {...props} />}
        loadErrorAction={<a href="/offline-calendar.html">Open saved calendar</a>}
      />
    </WorkoutActivityDialogProvider>
  );
}
