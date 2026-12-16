'use client';

import { useEffect, useState } from 'react';

export type TabRenames<Tab extends string> = Readonly<Record<string, Tab>>;

export function tabFromSearch<Tab extends string>(
  tabs: readonly [Tab, ...Tab[]],
  search: string,
  renamedTabs: TabRenames<Tab> = {},
) {
  const requested = new URLSearchParams(search).get('tab');
  return (
    tabs.find((tab) => tab === requested) ??
    (requested !== null && Object.hasOwn(renamedTabs, requested) ? renamedTabs[requested] : null) ??
    tabs[0]
  );
}

export function addressWithTab<Tab extends string>(
  address: string,
  tabs: readonly [Tab, ...Tab[]],
  tab: Tab,
) {
  const url = new URL(address);
  if (tab === tabs[0]) url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  return url.pathname + url.search + url.hash;
}

export function useTabInAddress<Tab extends string>(
  tabs: readonly [Tab, ...Tab[]],
  renamedTabs?: TabRenames<Tab>,
) {
  const [tab, setTab] = useState<Tab>(() =>
    typeof window === 'undefined'
      ? tabs[0]
      : tabFromSearch(tabs, window.location.search, renamedTabs),
  );
  useEffect(() => {
    const sync = () => setTab(tabFromSearch(tabs, window.location.search, renamedTabs));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [tabs, renamedTabs]);
  const chooseTab = (next: Tab) => {
    setTab(next);
    // Preserve the current entry's router metadata. Replacing it with null also
    // schedules a route update that can race an immediate browser Back.
    window.history.replaceState(
      window.history.state,
      '',
      addressWithTab(window.location.href, tabs, next),
    );
  };
  return [tab, chooseTab] as const;
}
