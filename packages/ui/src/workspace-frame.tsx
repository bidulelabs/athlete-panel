'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  Bike,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  ChevronUp,
  Flag,
  HeartPulse,
  Layers,
  LogOut,
  Moon,
  Plug,
  Settings2,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import { Button } from './components/button';
import { Popover, PopoverContent, PopoverTrigger } from './components/popover';
import { workspaceGroups, type NavigationPage, type Destination } from './workspace-groups';
import { SidebarMenu, SidebarMenuItem } from './components/sidebar';
import { themeStorageKey } from './theme';

export type { NavigationPage } from './workspace-groups';

const navigationIcons = [
  [/calendar/i, CalendarDays],
  [/plan|layer|^training$/i, Layers],
  [/health|heart|sleep/i, HeartPulse],
  [/profile|athlete|setting/i, Settings2],
  [/agent|spark/i, Terminal],
  [/plug|garmin/i, Plug],
  [/chart|volume|progress|cycling/i, ChartNoAxesColumnIncreasing],
  [/bike|trainer/i, Bike],
  [/^flag$/i, Flag],
] as const;

export function NavigationIcon({ name }: { name: string }) {
  const Icon = navigationIcons.find(([pattern]) => pattern.test(name))?.[1] ?? Activity;
  return <Icon size={19} strokeWidth={1.6} />;
}

export const workspaceMobileQuery = '(max-width: 760px)';

export function useWorkspaceMobile() {
  return useMobileLayout(workspaceMobileQuery);
}

function useMobileLayout(query: string) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return isMobile;
}

// On phones a keyboard can shrink the visual viewport without resizing the
// layout viewport. Keep the bar above it and reserve the same space for focus.
function usePhoneBar(visible: boolean) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!visible || !element) return;
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const measure = () => {
      const inset =
        viewport && viewport.scale === 1
          ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
          : 0;
      element.style.bottom = inset + 'px';
      root.style.setProperty('--workspace-bottom', element.offsetHeight + inset + 'px');
    };
    const resize = () => {
      measure();
      // Some phone keyboards leave the focused field behind the bar until the first keystroke.
      const field = document.activeElement;
      if (
        viewport?.scale === 1 &&
        viewport.height < window.innerHeight &&
        field?.matches('main :is(input, textarea, select, [contenteditable="true"])')
      ) {
        const overlap =
          field.getBoundingClientRect().bottom + 8 - element.getBoundingClientRect().top;
        if (overlap > 0) window.scrollBy({ top: overlap, behavior: 'instant' });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', measure);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', measure);
      root.style.removeProperty('--workspace-bottom');
    };
  }, [visible]);
  return bar;
}

function useWorkspaceTheme() {
  const [theme, setTheme] = useState('dark');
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
  return { theme, toggleTheme };
}

// The standalone offline reader has no live deployment configuration.
function deploymentLabels(publicDemo: boolean | undefined, offline: boolean) {
  if (publicDemo)
    return {
      label: 'Shared public demo',
      privacy: 'Shared public demo · Sample data',
      workspace: 'DEMO WORKSPACE',
    };
  if (offline && publicDemo === undefined)
    return {
      label: 'Saved Calendar',
      privacy: 'Read-only on this device',
      workspace: 'SAVED CALENDAR',
    };
  return {
    label: 'Private instance',
    privacy: 'Your server. Your data.',
    workspace: 'PERSONAL WORKSPACE',
  };
}

function AccountMenu({
  open,
  onOpenChange,
  mobile,
  active,
  displayName,
  deployment,
  theme,
  toggleTheme,
  onSignOut,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mobile: boolean;
  active: boolean;
  displayName?: string;
  deployment: ReturnType<typeof deploymentLabels>;
  theme: string;
  toggleTheme: () => void;
  onSignOut?: () => void;
  children: ReactNode;
}) {
  const owner = displayName || 'Athlete';
  const initials =
    owner
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join('')
      .toUpperCase() || 'A';
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="unstyled"
          className="owner-row"
          data-active={mobile && active}
          aria-label={`Account menu, ${owner}, ${deployment.label}`}
        >
          <div className="avatar">{initials}</div>
          <div className={mobile ? 'sr-only' : undefined}>
            <strong>{owner}</strong>
            <span>{deployment.label}</span>
          </div>
          {!mobile && <ChevronUp size={15} aria-hidden="true" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side={mobile ? 'bottom' : 'top'}
        align={mobile ? 'end' : 'start'}
        className="account-menu"
        aria-label="Account menu"
      >
        <div className="private-marker">
          <ShieldCheck size={15} />
          <div>
            <strong>{owner}</strong>
            <span>{deployment.privacy}</span>
          </div>
        </div>
        {children}
        <Button
          variant="unstyled"
          className="account-menu-action"
          onClick={() => {
            toggleTheme();
            onOpenChange(false);
          }}
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          {theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        </Button>
        <Button
          variant="unstyled"
          className="account-menu-action"
          onClick={onSignOut}
          disabled={!onSignOut}
        >
          <LogOut size={15} /> Sign out
        </Button>
      </PopoverContent>
    </Popover>
  );
}

export function WorkspaceFrame({
  pages,
  path,
  displayName,
  publicDemo,
  pluginsPending,
  pendingProposals = 0,
  offline = false,
  showFacts = true,
  renderFact,
  navigate,
  onSignOut,
  children,
}: {
  pages: readonly NavigationPage[];
  path: string;
  displayName?: string;
  publicDemo?: boolean;
  pluginsPending?: boolean;
  pendingProposals?: number;
  offline?: boolean;
  showFacts?: boolean;
  renderFact?: (page: NavigationPage) => ReactNode;
  navigate: (path: string) => void;
  onSignOut?: () => void;
  children: ReactNode;
}) {
  const mainContent = useRef<HTMLElement>(null);

  // Landscape phones keep the bar without changing Calendar's date-entry breakpoint.
  const isMobile = useMobileLayout(
    workspaceMobileQuery + ', (max-width: 960px) and (max-height: 500px) and (pointer: coarse)',
  );
  const { theme, toggleTheme } = useWorkspaceTheme();
  const [accountOpen, setAccountOpen] = useState(false);
  useEffect(() => {
    // History traversal otherwise restores the old scroll after Calendar reveals its day.
    window.history.scrollRestoration =
      window.matchMedia(workspaceMobileQuery).matches && path === '/calendar' ? 'manual' : 'auto';
  }, [isMobile, path]);
  const deployment = deploymentLabels(publicDemo, offline);
  const { primary, footer } = workspaceGroups(pages, path);
  const bar = usePhoneBar(isMobile && primary.length > 0);
  const current = [...primary, ...footer].find((group) => group.active);
  const proposalsWaiting =
    pendingProposals > 0
      ? `${pendingProposals} ${pendingProposals === 1 ? 'proposal' : 'proposals'} waiting`
      : null;

  function link(route: string) {
    const disabled = offline && route !== '/calendar';
    return {
      href: disabled ? undefined : route,
      role: disabled ? 'link' : undefined,
      'aria-disabled': disabled || undefined,
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (disabled) return;
        setAccountOpen(false);
        navigate(route);
      },
    };
  }

  function factFor(page: NavigationPage) {
    if (!showFacts || offline) return null;
    if (page.path === '/agent') return proposalsWaiting;
    if (
      !page.pluginId ||
      pages.find((other) => other.pluginId === page.pluginId)?.path !== page.path
    )
      return null;
    return renderFact?.(page);
  }

  function shortcut(page: NavigationPage) {
    const fact = factFor(page);
    if (!fact) return null;
    const id = 'nav-fact-' + (page.pluginId ?? page.path.slice(1));
    // A slot can render null. An empty shortcut is removed from layout and tab order.
    return (
      <a
        key={page.path}
        {...link(page.path)}
        className="fact-link"
        aria-label={page.title}
        aria-describedby={id}
      >
        <span id={id} className="nav-fact">
          {fact}
        </span>
      </a>
    );
  }

  function renderNav(group: Destination) {
    const { page, active, icon, title } = group;
    const waiting = page.path === '/agent' && proposalsWaiting;
    const pending = pluginsPending && group.children.some((child) => child.path === '/plugins');
    const fact = !isMobile && factFor(page);
    const factId = 'nav-fact-' + page.pluginId;
    const titleId = 'nav-title-' + page.path.slice(1);
    return (
      <SidebarMenuItem key={page.path} className={active ? 'current-destination' : ''}>
        <a
          {...link(page.path)}
          aria-current={active ? 'page' : undefined}
          aria-labelledby={fact ? titleId : undefined}
          aria-describedby={
            waiting ? 'proposals-waiting' : pending ? 'plugins-pending' : fact ? factId : undefined
          }
          className={`nav-link ${active ? 'active' : ''}`}
        >
          <NavigationIcon name={icon} />
          {fact ? (
            <span className="nav-text">
              <span id={titleId}>{title}</span>
              <span
                id={waiting ? undefined : factId}
                className="nav-fact"
                aria-hidden={waiting ? true : undefined}
              >
                {fact}
              </span>
            </span>
          ) : (
            <span>{title}</span>
          )}
          {(pending || waiting) && <span className="nav-dot" />}
        </a>
        {waiting && (
          <span id="proposals-waiting" className="sr-only">
            {waiting} for review
          </span>
        )}
        {!isMobile && group.children.slice(1).map(shortcut)}
      </SidebarMenuItem>
    );
  }

  const account = (
    <AccountMenu
      open={accountOpen}
      onOpenChange={setAccountOpen}
      mobile={isMobile}
      active={footer.some((group) => group.active)}
      displayName={displayName}
      deployment={deployment}
      theme={theme}
      toggleTheme={toggleTheme}
      onSignOut={offline ? undefined : onSignOut}
    >
      {isMobile && (
        <>
          <nav aria-label="Workspace">
            <SidebarMenu>{footer.map(renderNav)}</SidebarMenu>
          </nav>
          <div className="account-facts">
            {[...primary, ...footer].flatMap((group) => group.children).map(shortcut)}
          </div>
        </>
      )}
    </AccountMenu>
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
      {pluginsPending && (
        <span id="plugins-pending" className="sr-only">
          A plugin change is waiting
        </span>
      )}
      <div className="mobile-bar">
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
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </Button>
        {isMobile && account}
      </div>
      {isMobile ? (
        primary.length > 0 && (
          <nav className="phone-navigation" aria-label="Main navigation" ref={bar}>
            <SidebarMenu>{primary.map(renderNav)}</SidebarMenu>
          </nav>
        )
      ) : (
        <aside className="sidebar">
          <a {...link(primary[0]?.page.path ?? '/plugins')} className="brand">
            Athlete Panel<span>.</span>
          </a>
          <div className="instance-label">
            <span />
            {deployment.workspace}
          </div>
          <nav aria-label="Main navigation">
            <SidebarMenu>{primary.map(renderNav)}</SidebarMenu>
            <div className="nav-section-label">Workspace</div>
            <SidebarMenu>{footer.map(renderNav)}</SidebarMenu>
          </nav>
          <div className="sidebar-bottom">{account}</div>
        </aside>
      )}
      <main id="main" tabIndex={-1} ref={mainContent} className="workspace-main">
        {current && current.children.length > 1 && (
          <nav
            aria-label={current.title + ' pages'}
            className="workspace-pages"
            data-calendar={path === '/calendar'}
          >
            {current.children.map((child) => (
              <a
                {...link(child.path)}
                key={child.path}
                aria-current={path === child.path ? 'page' : undefined}
                aria-describedby={
                  child.path === '/plugins' && pluginsPending ? 'plugins-pending' : undefined
                }
              >
                {child.title}
                {child.path === '/plugins' && pluginsPending && (
                  <span className="nav-dot" aria-hidden="true" />
                )}
              </a>
            ))}
          </nav>
        )}
        {children}
      </main>
    </div>
  );
}
