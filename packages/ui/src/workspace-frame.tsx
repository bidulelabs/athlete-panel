'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Bike,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  Flag,
  HeartPulse,
  Layers,
  LogOut,
  Menu,
  Moon,
  Plug,
  Settings2,
  ShieldCheck,
  Sun,
  Sunrise,
  Terminal,
  X,
} from 'lucide-react';
import { Button } from './components/button';
import { Sheet, SheetContent, SheetTitle } from './components/sheet';
import { SidebarMenu, SidebarMenuItem } from './components/sidebar';
import { themeStorageKey } from './theme';

export interface NavigationPage {
  path: string;
  title: string;
  icon?: string;
}
export function NavigationIcon({ name }: { name: string }) {
  const value = name.toLowerCase();
  const Icon = value.includes('calendar')
    ? CalendarDays
    : value.includes('plan') || value.includes('layer') || value === 'training'
      ? Layers
      : value.includes('health') || value.includes('heart') || value.includes('sleep')
        ? HeartPulse
        : value.includes('profile') || value.includes('athlete') || value.includes('setting')
          ? Settings2
          : value.includes('agent') || value.includes('spark')
            ? Terminal
            : value.includes('plug') || value.includes('garmin')
              ? Plug
              : value.includes('chart') ||
                  value.includes('volume') ||
                  value.includes('progress') ||
                  value.includes('cycling')
                ? ChartNoAxesColumnIncreasing
                : value.includes('bike') || value.includes('trainer')
                  ? Bike
                  : value === 'flag'
                    ? Flag
                    : value === 'sunrise'
                      ? Sunrise
                      : Activity;
  return <Icon size={19} strokeWidth={1.6} />;
}

export const workspaceMobileQuery = '(max-width: 760px)';

export function useWorkspaceMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(workspaceMobileQuery);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return isMobile;
}

export function WorkspaceFrame({
  pages,
  path,
  displayName,
  pluginsPending,
  pendingProposals = 0,
  offline = false,
  navigate,
  onSignOut,
  children,
}: {
  pages: readonly NavigationPage[];
  path: string;
  displayName?: string;
  pluginsPending?: boolean;
  pendingProposals?: number;
  offline?: boolean;
  navigate: (path: string) => void;
  onSignOut?: () => void;
  children: ReactNode;
}) {
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const mainContent = useRef<HTMLElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const isMobile = useWorkspaceMobile();
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    // History traversal otherwise restores the old scroll after Calendar reveals its day.
    window.history.scrollRestoration = isMobile && path === '/calendar' ? 'manual' : 'auto';
  }, [isMobile, path]);
  useEffect(() => {
    const saved = document.documentElement.dataset.theme || 'dark';
    let preferred = saved;
    try {
      preferred = localStorage.getItem(themeStorageKey) || saved;
    } catch {
      /* Device storage is unavailable. */
    }
    setTheme(preferred);
    document.documentElement.dataset.theme = preferred;
  }, []);
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(themeStorageKey, next);
    } catch {
      /* Apply the theme for this visit. */
    }
    document.documentElement.dataset.theme = next;
  }
  function go(nextPath: string) {
    setMobileOpen(false);
    navigate(nextPath);
  }
  const navPages = pages.filter(
    (page, i, all) => all.findIndex((p) => p.path === page.path) === i && page.path !== '/plugins',
  );
  const systemPaths = [
    '/profile',
    '/athlete',
    '/settings',
    '/agent',
    '/agent-bridge',
    '/garmin',
    '/apple-health',
  ];
  const proposalsWaiting =
    pendingProposals > 0
      ? `${pendingProposals} ${pendingProposals === 1 ? 'proposal' : 'proposals'} waiting for review`
      : null;
  const renderNav = (page: { path: string; title: string; icon?: string }) => (
    <SidebarMenuItem key={page.path}>
      <a
        href={offline && page.path !== '/calendar' ? undefined : page.path}
        aria-disabled={(offline && page.path !== '/calendar') || undefined}
        aria-current={path === page.path ? 'page' : undefined}
        aria-describedby={
          page.path === '/plugins' && pluginsPending
            ? 'plugins-pending'
            : page.path === '/agent' && proposalsWaiting
              ? 'proposals-waiting'
              : undefined
        }
        className={`nav-link ${path === page.path ? 'active' : ''}`}
        onClick={(event) => {
          event.preventDefault();
          if (!offline || page.path === '/calendar') go(page.path);
        }}
      >
        <NavigationIcon name={page.icon ?? page.path} />
        <span>{page.title}</span>
        {page.path === '/plugins' && pluginsPending && <span className="nav-dot" />}
        {page.path === '/agent' && proposalsWaiting && <span className="nav-dot" />}
      </a>
      {page.path === '/plugins' && pluginsPending && (
        <span id="plugins-pending" className="sr-only">
          A plugin change is waiting
        </span>
      )}
      {page.path === '/agent' && proposalsWaiting && (
        <span id="proposals-waiting" className="sr-only">
          {proposalsWaiting}
        </span>
      )}
    </SidebarMenuItem>
  );
  const navigation = (
    <>
      <a
        href="/calendar"
        className="brand"
        onClick={(event) => {
          event.preventDefault();
          go('/calendar');
        }}
      >
        Athlete Panel<span>.</span>
      </a>
      <div className="instance-label">
        <span /> PERSONAL WORKSPACE
      </div>
      <nav aria-label="Main navigation">
        <div className="nav-section-label">Training</div>
        <SidebarMenu>
          {navPages.filter((p) => !systemPaths.includes(p.path)).map(renderNav)}
        </SidebarMenu>
        <div className="nav-divider" />
        <div className="nav-section-label">Workspace</div>
        <SidebarMenu>
          {renderNav({ path: '/plugins', title: 'Plugins' })}
          {navPages.filter((p) => systemPaths.includes(p.path)).map(renderNav)}
        </SidebarMenu>
      </nav>
      <div className="sidebar-bottom">
        <div className="private-marker">
          <ShieldCheck size={15} />
          <span>Your server. Your data.</span>
        </div>
        <div className="owner-row">
          <div className="avatar">{(displayName || 'A').slice(0, 2).toUpperCase()}</div>
          <div>
            <strong>{displayName || 'Athlete'}</strong>
            <span>Private instance</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="icon-button theme-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </Button>
        </div>
        <Button
          variant="unstyled"
          className="logout-button"
          onClick={onSignOut}
          disabled={!onSignOut || offline}
        >
          <LogOut size={14} />
          Sign out
        </Button>
      </div>
    </>
  );
  return (
    <div className="workspace-shell">
      <a
        href="#main"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          mainContent.current?.focus();
        }}
      >
        Skip to main content
      </a>
      <div className="mobile-bar">
        <Button
          variant="ghost"
          size="icon"
          className="icon-button"
          ref={navigationTrigger}
          aria-label="Open navigation"
          onClick={() => setMobileOpen(true)}
        >
          <Menu size={21} />
        </Button>
        <span className="brand">
          Athlete Panel<span>.</span>
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="icon-button"
          onClick={toggleTheme}
          aria-label="Change color theme"
        >
          {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
        </Button>
      </div>
      {isMobile ? (
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent
            side="left"
            className="navigation-sheet"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              navigationTrigger.current?.focus();
            }}
            showCloseButton={false}
            aria-describedby={undefined}
          >
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <Button
              variant="ghost"
              size="icon"
              className="navigation-close"
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
            >
              <X size={19} />
            </Button>
            {navigation}
          </SheetContent>
        </Sheet>
      ) : (
        <aside className="sidebar">{navigation}</aside>
      )}

      <main id="main" tabIndex={-1} ref={mainContent} className="workspace-main">
        {children}
      </main>
    </div>
  );
}
