import { activityProviderSchema } from '@athlete-panel/contracts';
import { createRoot } from 'react-dom/client';
import type { NavigationPage } from '@athlete-panel/ui';
import { registry } from '../../../instance/registry.metadata';
import { OfflineCalendarApp } from '../../../plugins/calendar/offline/reader';
import { sortedNavigation } from '../navigation';

const pages = registry.flatMap(({ enabled, manifest }) =>
  enabled &&
  manifest.activation === 'deployment' &&
  !activityProviderSchema.safeParse(manifest.id).success
    ? Array.from<NavigationPage>(manifest.routes)
    : [],
);
createRoot(document.getElementById('root')!).render(
  <OfflineCalendarApp pages={sortedNavigation(pages)} />,
);
