'use client';
import { activityProviderSchema, type WorkspaceWorkoutScope } from '@athlete-panel/contracts';
import { WorkspaceApp, type WorkspacePage } from '../../../packages/ui/src';
import { pages, slots } from '../../../instance/registry.client';
import { WorkoutActivityDialogProvider } from '../../../instance/workout-activity-dialog.client';
const workoutScopes: Record<string, WorkspaceWorkoutScope> = {
  '/calendar': 'calendar',
  '/charts': 'calendar',
  '/plans': 'plans',
  '/races': 'all',
  '/activities': 'all',
  '/health': 'calendar',
  '/garmin': 'calendar',
  '/apple-health': 'calendar',
  '/agent': 'all',
  '/settings': 'calendar',
};
const priority = Object.keys(workoutScopes);

const workspacePages: WorkspacePage[] = [...pages]
  .sort((a, b) => priority.indexOf(a.path) - priority.indexOf(b.path))
  .map((page) => {
    const source = activityProviderSchema.safeParse(page.pluginId).data;
    // Preserve the complete workout collection for previously installed extensions.
    const workoutScope = workoutScopes[page.path] ?? 'all';
    return {
      ...page,
      workoutScope,
      showInSidebar: source
        ? (envelope) => envelope?.activitySources.selected.includes(source) ?? false
        : undefined,
    };
  });

export default function Workspace({ initialPath }: { initialPath: string }) {
  return (
    <WorkoutActivityDialogProvider>
      <WorkspaceApp pages={workspacePages} slots={slots} initialPath={initialPath} />
    </WorkoutActivityDialogProvider>
  );
}
