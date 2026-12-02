'use client';

import { UiProvider, WorkspaceFrame, type NavigationPage } from '@athlete-panel/ui';
import { SavedCalendar } from './saved-calendar';

export function OfflineCalendarApp({ pages }: { pages: readonly NavigationPage[] }) {
  return (
    <UiProvider>
      <WorkspaceFrame
        pages={pages}
        path="/calendar"
        offline
        navigate={() => window.scrollTo({ top: 0 })}
      >
        <div className="page-content">
          <SavedCalendar standalone />
        </div>
      </WorkspaceFrame>
    </UiProvider>
  );
}
