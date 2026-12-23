export interface NavigationPage {
  path: string;
  title: string;
  icon?: string;
  pluginId?: string;
}

/** Import pages live under Settings and return there, wherever they are listed. */
export const importPagePaths = ['/garmin', '/apple-health', '/coros', '/igpsport'];

const destinations = [
  { title: 'Calendar', icon: 'calendar', paths: ['/calendar', '/activities'] },
  { title: 'Season', icon: 'flag', paths: ['/plans', '/races'] },
  { title: 'Progress', icon: 'progress', paths: ['/charts', '/health'] },
  { title: 'Assistant', icon: 'agent', paths: ['/agent'] },
  {
    title: 'Settings',
    icon: 'settings',
    paths: ['/settings', '/plugins', ...importPagePaths],
  },
];

const labels: Record<string, string> = {
  '/charts': 'Training',
  '/health': 'Health & Recovery',
};

export interface Destination {
  title: string;
  icon: string;
  active: boolean;
  page: NavigationPage;
  children: NavigationPage[];
}

// Only group pages that survived activation and source selection. Keep other
// manifest routes in their original order, including personal plugins.
export function workspaceGroups(pages: readonly NavigationPage[], path: string) {
  const available = new Map<string, NavigationPage>();
  for (const page of pages) if (!available.has(page.path)) available.set(page.path, page);
  available.set('/plugins', { path: '/plugins', title: 'Plugins' });
  const primary: Destination[] = [];
  const footer: Destination[] = [];
  for (const { title, icon, paths } of destinations) {
    const children: NavigationPage[] = [];
    // Without the directory, leave import tools in the footer alongside Plugins.
    const routes =
      paths.includes('/settings') && !available.has('/settings') ? ['/plugins'] : paths;
    for (const route of routes) {
      const page = available.get(route);
      if (!page) continue;
      children.push({ ...page, title: labels[route] ?? page.title });
      available.delete(route);
    }
    const page = children[0];
    if (!page) continue;
    const target = paths.includes('/plugins') ? footer : primary;
    target.push({ title, icon, active: routes.includes(path), page, children });
  }
  for (const page of available.values()) {
    footer.push({
      title: page.title,
      icon: page.icon ?? page.path,
      active: page.path === path,
      page,
      children: [page],
    });
  }
  return { primary, footer };
}
