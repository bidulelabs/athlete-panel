'use client';

import { useState } from 'react';
import {
  UiProvider,
  WorkspaceFrame,
  useCalendarOpening,
  workspaceMobileQuery,
  type NavigationPage,
} from '@athlete-panel/ui';
import { SavedCalendar } from './saved-calendar';

export function OfflineCalendarApp({ pages }: { pages: readonly NavigationPage[] }) {
  const [visit, setVisit] = useState(0);
  const opening = useCalendarOpening();
  return (
    <UiProvider>
      <WorkspaceFrame
        pages={pages}
        path="/calendar"
        offline
        navigate={() => {
          if (window.matchMedia(workspaceMobileQuery).matches) {
            window.history.replaceState(null, '', location.pathname);
            setVisit((value) => value + 1);
          } else window.scrollTo({ top: 0 });
        }}
      >
        <div className="page-content">
          <SavedCalendar
            key={visit}
            standalone
            initialDate={visit === 0 ? opening.date : undefined}
            initialWorkoutId={visit === 0 ? opening.workoutId : null}
          />
        </div>
      </WorkspaceFrame>
    </UiProvider>
  );
}
