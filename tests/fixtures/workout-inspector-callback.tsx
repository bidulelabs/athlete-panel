import type { ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { UiProvider, WorkspaceApp, type PluginPageProps } from '@athlete-panel/ui';
import { WorkoutActivityDialogProvider } from '../../instance/workout-activity-dialog.client';
import { WorkoutInspector } from '../../plugins/training/public/client';

export type ActivityDetailsHandler = NonNullable<
  ComponentProps<typeof WorkoutInspector>['onActivityDetails']
>;

// Playwright supplies the callback a source plugin would pass to the inspector.
declare const recordActivityDetails: ActivityDetailsHandler;

function PluginWorkout({ data }: PluginPageProps) {
  return (
    <WorkoutInspector
      workout={data.workouts[0]!}
      onClose={() => {}}
      onActivityDetails={recordActivityDetails}
    />
  );
}

const path = window.location.pathname;
createRoot(document.getElementById('root')!).render(
  <UiProvider>
    <WorkoutActivityDialogProvider>
      <WorkspaceApp
        initialPath={path}
        pages={[{ path, pluginId: 'training', title: 'Workout details', component: PluginWorkout }]}
      />
    </WorkoutActivityDialogProvider>
  </UiProvider>,
);
