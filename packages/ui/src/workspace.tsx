'use client';

import { PublicDemoContext } from './markdown-content';
export { PublicDemoContext } from './markdown-content';
import { Alert } from './index';
import { useConfirm, useWorkspaceNavigation } from './provider';
import { BackToSettings } from './settings-link';
import { importPagePaths } from './workspace-groups';
import {
  WorkspaceFrame,
  NavigationIcon,
  useWorkspaceMobile,
  workspaceMobileQuery,
} from './workspace-frame';
import { readOwnerStatus } from './owner-status';
import { useTodayState } from './use-today-state';
import { pendingProposalCount } from './pending-proposals';
import { useAddressValue } from './hooks/use-address-value';
import {
  createSessionEndHandler,
  readWorkspaceRange,
  responseErrorCode,
  WorkspaceAccessError,
} from './workspace-read';
export { fetchWorkspace } from './workspace-read';
import {
  Switch,
  Skeleton,
  Button,
  Input,
  Textarea,
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from './index';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react';
import type { GarminConnection } from '../../contracts/src/garmin-connection';
import {
  defaultWorkspaceWorkoutScope,
  type WorkspaceWorkoutScope,
  createPluginRequester,
  operationContract,
  responseError,
  operationalValuesSchema,
  type Activity as RecordedActivity,
  type AppleHealthConnection,
  type PluginRequest,
  type PluginInfo,
  type WeekStartsOnPreference,
  type WorkspaceState,
} from '@athlete-panel/contracts';
export type { PluginInfo, WorkspaceEnvelope } from '@athlete-panel/contracts';
type LoadedWorkspace = Awaited<ReturnType<typeof readWorkspaceRange>>;
type ClientWorkspaceEnvelope = LoadedWorkspace['envelope'];
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Code2,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  addDays,
  dateLabel,
  dateTimeLabel,
  EmptyState,
  ErrorMessage,
  Field,
  localDate,
  Modal,
  PageHeader,
  useAction,
} from './primitives';
import { operationalHealth } from './operational-status';
import { ReloadableRequestError } from './request-error';
import {
  calendarReviewFromSearch,
  useCalendarOpening,
  type CalendarReview,
} from './hooks/use-calendar-opening';
import {
  isCalendarAnchor,
  resolveWeekStartsOn,
  startOfWeek,
  type WeekStartsOn,
} from './calendar-dates';

export interface PluginPageProps {
  data: WorkspaceState;
  refresh: () => Promise<void>;
  request: PluginRequest;
}
export interface ExtensionSelection {
  kind: string;
  id: string;
}
export interface OnboardingConnectionProps {
  variant: 'setup' | 'summary' | 'manage';
  method?: 'account' | 'fit' | 'sleep';
  connection: GarminConnection;
  appleHealth?: AppleHealthConnection | null;
  workerAvailable: boolean;
  busy: boolean;
  editingKey: boolean;
  onEditingChange: (editing: boolean) => void;
  onBusy: (busy: boolean) => void;
  onRefresh: () => Promise<void>;
  onError: (message: string) => void;
}
export interface ActivityDetailProps extends PluginPageProps {
  activity: RecordedActivity;
}
export type WorkspaceSlot = {
  id: string;
  pluginId: string;
  title: string;
} & (
  | { kind: 'activity-detail'; component: ComponentType<ActivityDetailProps> }
  | {
      kind:
        | 'calendar'
        | 'calendar-header'
        | 'charts-section'
        | 'inspector'
        | 'workout-actions'
        | 'workout-badge'
        | 'dashboard'
        | 'workspace'
        | 'onboarding'
        | 'plugin-settings'
        | 'navigation-fact';
      component: ComponentType<
        PluginPageProps & { selection?: ExtensionSelection; onboarding?: OnboardingConnectionProps }
      >;
    }
);
export interface WorkspacePage {
  path: string;
  pluginId: string;
  title: string;
  icon?: string;
  component: ComponentType<PluginPageProps>;
  workoutScope?: WorkspaceWorkoutScope;
  showInSidebar?: (envelope: ClientWorkspaceEnvelope | null) => boolean;
}
type ProposalFeed = Pick<
  ClientWorkspaceEnvelope,
  'proposals' | 'pendingProposalsPage' | 'agentArchives' | 'proposalInbox'
>;
interface WorkspaceContextValue extends PluginPageProps {
  requestWithTimeout: (timeoutMs: number) => PluginRequest;
  proposalFeed?: ProposalFeed;
  proposalRefreshFailed?: boolean;
  checkProposals?: () => Promise<void>;
  refresh: (reportFailure?: boolean) => Promise<void>;
  /** A pending save and its recovery can outlive the page that started it. */
  backgroundSave: ReturnType<typeof useAction> & { reload: () => Promise<void> };
  read: LoadedWorkspace['read'];
  readRange: (from: string, to: string, signal?: AbortSignal) => Promise<LoadedWorkspace>;
  disconnected: boolean;
  slots: WorkspaceSlot[];
  envelope: ClientWorkspaceEnvelope;
  publicDemo: boolean;
  anchorDate: string | undefined;
  initialWorkoutId: string | null;
  isMobile: boolean;
  from: string;
  to: string;
  path: string;
  weekStartsOn: WeekStartsOn;
  dateNavigationReady: boolean;
  setFrom: (from: string) => boolean;
  navigate: (path: string) => void;
}
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('This page needs the Athlete Panel workspace.');
  return context;
}

export function WorkspaceApp({
  pages,
  slots = [],
  initialPath = '/calendar',
  publicDemo = false,
  onSessionEnd,
  loadErrorAction,
  offlineFallback,
}: {
  pages: WorkspacePage[];
  slots?: WorkspaceSlot[];
  initialPath?: string;
  publicDemo?: boolean;
  onSessionEnd?: () => Promise<void>;
  loadErrorAction?: ReactNode;
  offlineFallback?:
    | ReactNode
    | ((props: {
        readSavedReview: RefObject<(() => CalendarReview) | null>;
        initialDate?: string;
        initialWorkoutId: string | null;
      }) => ReactNode);
}) {
  const readSavedReview = useRef<(() => CalendarReview) | null>(null);
  const opening = useCalendarOpening();
  const [initialWorkoutId, setInitialWorkoutId] = useState(opening.workoutId);
  const [disconnected, setDisconnected] = useState(false);
  useEffect(() => {
    const lost = () => setDisconnected(true);
    if (!navigator.onLine) lost();
    window.addEventListener('offline', lost);
    return () => window.removeEventListener('offline', lost);
  }, []);
  const [path, setPath] = useState(initialPath === '/' ? '/calendar' : initialPath);
  const [calendarVisit, setCalendarVisit] = useState(0);
  // Keep the selected day, so changing week starts never moves the viewed week
  // repeatedly backwards as the owner switches preferences.
  const isMobile = useWorkspaceMobile();
  const [anchorDate, setAnchorDate] = useState(path === '/calendar' ? opening.date : undefined);
  const setFrom = useCallback((date: string) => {
    if (isCalendarAnchor(date)) {
      setAnchorDate(date);
      return true;
    }
    return false;
  }, []);
  const [locale, setLocale] = useState<string>();
  const [loaded, setLoaded] = useState<LoadedWorkspace | null>(null);
  const envelope = loaded?.envelope ?? null;
  const [proposalRead, setProposalRead] = useState<{ feed: ProposalFeed; startedAt: number }>();
  const [failedRead, setFailedRead] = useState(0);
  const proposalFeed =
    loaded && proposalRead && proposalRead.startedAt > loaded.read.startedAt
      ? proposalRead.feed
      : envelope;
  const pendingProposals = proposalFeed ? pendingProposalCount(proposalFeed) : 0;
  const today = localDate(new Date(), envelope?.state.profile?.timezone);
  // A response can supply the live week preference before its range is ready to display.
  const [weekPreference, setWeekPreference] = useState<WeekStartsOnPreference>();
  const weekStartsOn = resolveWeekStartsOn(weekPreference, locale);
  const selectedDate = anchorDate ?? localDate(new Date(), envelope?.state.profile?.timezone);
  const from = startOfWeek(selectedDate, weekStartsOn);
  const to = addDays(from, 20);
  const activeIds = new Set(
    envelope?.plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id),
  );
  const activePages = pages.filter((page) => activeIds.has(page.pluginId));
  const currentPage = (envelope ? activePages : pages).find(
    (page) => page.path === (path === '/' ? '/calendar' : path),
  );
  const pageTitle = path === '/plugins' ? 'Plugins' : currentPage?.title;
  useEffect(() => {
    document.title = pageTitle
      ? `${pageTitle} · Athlete Panel`
      : 'Athlete Panel · Your training workspace';
  }, [pageTitle]);
  const workoutScope = currentPage
    ? (currentPage.workoutScope ?? 'all')
    : defaultWorkspaceWorkoutScope;
  const loadedRange = loaded?.read;
  const lastCalendar = useRef<LoadedWorkspace | null>(null);
  const [awaitingSavedData, setAwaitingSavedData] = useState(false);
  const backgroundSave = useAction();
  useEffect(() => {
    const update = () => setLocale(navigator.language);
    update();
    window.addEventListener('languagechange', update);
    return () => window.removeEventListener('languagechange', update);
  }, []);
  useEffect(() => {
    // The first response supplies the athlete's timezone and week start. Wait for
    // that range before enabling the date controls, so the first selection sticks.
    if (!anchorDate && locale !== undefined && loadedRange?.from === from) {
      setAnchorDate(selectedDate);
    }
  }, [anchorDate, locale, loadedRange, from, selectedDate]);
  const [error, setError] = useState<string | null>(null);
  const openingCalendar =
    path === '/calendar' && !anchorDate && loadedRange?.from !== from && !error;
  const [refreshing, setRefreshing] = useState(false);
  const refreshSequence = useRef(0);
  const profile = envelope?.state.profile;
  const openLocation = useCallback(
    (event: PopStateEvent) => {
      const next = window.location.pathname === '/' ? '/calendar' : window.location.pathname;
      if (next === '/calendar') {
        const { date: requested, workoutId } = calendarReviewFromSearch(window.location.search);
        setInitialWorkoutId(workoutId);
        // Workspace links dispatch a synthetic event after the draft guard.
        // Browser history, normal phone entry and explicit dates keep their own rules.
        const localReturn = !event.isTrusted && path === '/activities' && !window.location.search;
        if (requested || (!localReturn && window.matchMedia(workspaceMobileQuery).matches)) {
          setAnchorDate(
            requested ??
              (profile === undefined ? undefined : localDate(new Date(), profile?.timezone)),
          );
          setCalendarVisit((visit) => visit + 1);
        }
      }
      setPath(next);
    },
    [path, profile],
  );
  useEffect(() => {
    window.addEventListener('popstate', openLocation);
    return () => window.removeEventListener('popstate', openLocation);
  }, [openLocation]);
  const endSession = useMemo(() => createSessionEndHandler(onSessionEnd), [onSessionEnd]);
  const readRange = useCallback(
    async (start: string, end: string, signal?: AbortSignal) => {
      try {
        return await readWorkspaceRange(start, end, defaultWorkspaceWorkoutScope, signal);
      } catch (error) {
        if (!signal?.aborted && error instanceof WorkspaceAccessError && error.sessionEnded)
          await endSession();
        throw error;
      }
    },
    [endSession],
  );
  const visiblePages = activePages.filter((page) => page.showInSidebar?.(envelope) ?? true);
  const navigationFactPluginIds = new Set(
    slots
      .filter(
        (slot) =>
          slot.kind === 'navigation-fact' &&
          visiblePages.some((page) => page.pluginId === slot.pluginId),
      )
      .map((slot) => slot.pluginId),
  );
  const factState = useTodayState(
    readRange,
    today,
    navigationFactPluginIds.size > 0 && Boolean(loaded) && !disconnected,
    loaded && loaded.read.from <= today && today <= loaded.read.to
      ? loaded.envelope.state
      : undefined,
  );
  const refresh = useCallback(
    async (reportFailure = false) => {
      const sequence = ++refreshSequence.current;
      if (!navigator.onLine && !reportFailure) {
        setRefreshing(false);
        return;
      }
      setRefreshing(true);
      // Apply the saved selection even within the same week. Return true only if
      // the saved day requires a different week from the one this refresh targets.
      const applySavedReview = (firstDay: WeekStartsOn): boolean => {
        if (!readSavedReview.current || !window.matchMedia(workspaceMobileQuery).matches)
          return false;
        const { date, workoutId } = readSavedReview.current();
        setInitialWorkoutId(workoutId);
        return date !== undefined && setFrom(date) && startOfWeek(date, firstDay) !== from;
      };
      try {
        // Changing the anchor starts the matching request and keeps the saved reader mounted.
        if (applySavedReview(weekStartsOn)) return;
        const result = await readWorkspaceRange(from, to, workoutScope);
        if (sequence === refreshSequence.current) {
          const preference = result.envelope.state.profile?.weekStartsOnPreference;
          setWeekPreference(preference);
          // The athlete may have browsed again while this request was in flight.
          if (applySavedReview(resolveWeekStartsOn(preference, navigator.language))) return;
          if (workoutScope === 'calendar') lastCalendar.current = result;
          setLoaded(result);
          setDisconnected(!navigator.onLine);
          setError(null);
          setAwaitingSavedData(false);
        }
      } catch (err) {
        if (sequence === refreshSequence.current) {
          if (err instanceof WorkspaceAccessError && err.sessionEnded) {
            await endSession();
            return;
          }
          const owner = navigator.onLine ? await readOwnerStatus() : null;
          if (sequence === refreshSequence.current) {
            if (owner?.authenticated === false) {
              await endSession();
              return;
            }
            if (!owner || err instanceof WorkspaceAccessError) setDisconnected(true);
            setError(err instanceof Error ? err.message : 'Unable to load your workspace.');
          }
        }
        if (reportFailure) throw err;
      } finally {
        if (sequence === refreshSequence.current) setRefreshing(false);
      }
    },
    [from, to, workoutScope, endSession, setFrom, weekStartsOn],
  );
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  const pluginChanges = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('athlete-panel-plugin-changes');
    pluginChanges.current = channel;
    channel.onmessage = () => void latestRefresh.current();
    return () => {
      pluginChanges.current = null;
      channel.close();
    };
  }, []);
  const reloadSavedData = useCallback(() => latestRefresh.current(true), []);
  // Both status pages need to retry even before the first workspace read succeeds.
  const [tab] = useAddressValue('tab', '');
  const showingStatus =
    path === '/plugins' || (currentPage?.path === '/settings' && tab === 'app-status');
  const changingPlugin = envelope?.plugins.some(
    (p) => p.managed && ['queued', 'migrating', 'permissions'].includes(p.managed.phase),
  );
  const pollWorkspace =
    disconnected || showingStatus || changingPlugin || tab === 'activity-sources';
  useEffect(() => {
    // Let the current read settle before starting another polling interval.
    // A slow read would otherwise lose its refresh sequence on every tick.
    if (!pollWorkspace || refreshing) return;
    const timer = window.setInterval(
      () => {
        if (navigator.onLine && document.visibilityState === 'visible')
          void latestRefresh.current();
      },
      changingPlugin ? 1500 : 30000,
    );
    return () => clearInterval(timer);
  }, [pollWorkspace, changingPlugin, refreshing]);
  useEffect(() => {
    const online = () => void latestRefresh.current();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, []);
  const openWorkspace = useEffectEvent(() => {
    // Keep the reviewed calendar order until a pending move is acknowledged or reloaded.
    const saved = lastCalendar.current;
    if (
      workoutScope === 'calendar' &&
      (backgroundSave.busy || backgroundSave.error) &&
      saved?.read.from === from &&
      saved.read.to === to
    ) {
      ++refreshSequence.current;
      setLoaded(saved);
      setRefreshing(false);
      setError(null);
      return;
    }
    void refresh();
  });
  useEffect(() => {
    openWorkspace();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [refresh]);
  const watchesProposals = !showingStatus && activePages.some((page) => page.path === '/agent');
  // Publish the bounded proposal projection from the existing navigation poll.
  // A delayed response must never overwrite a later poll or owner mutation.
  const checkProposals = useCallback(async () => {
    const startedAt = performance.timeOrigin + performance.now();
    try {
      const { envelope: latest, read } = await readRange(from, from);
      const { proposals, pendingProposalsPage, agentArchives, proposalInbox } = latest;
      setProposalRead((previous) =>
        previous && previous.startedAt > read.startedAt
          ? previous
          : {
              startedAt: read.startedAt,
              feed: { proposals, pendingProposalsPage, agentArchives, proposalInbox },
            },
      );
    } catch {
      setFailedRead((previous) => Math.max(previous, startedAt));
    }
  }, [readRange, from]);
  const deadline = proposalFeed?.proposalInbox?.nextExpiry;
  useEffect(() => {
    if (!watchesProposals) return;
    function poll() {
      if (!document.hidden && navigator.onLine) void checkProposals();
    }
    const timer = setInterval(poll, 30000);
    const expiry = deadline
      ? setTimeout(poll, Math.max(100, Date.parse(deadline) - Date.now() + 50))
      : undefined;
    return () => {
      clearInterval(timer);
      clearTimeout(expiry);
    };
  }, [watchesProposals, checkProposals, deadline]);
  const transport = useCallback(
    async (pluginId: string, operation: string, body: unknown, timeoutMs = 15000) => {
      const readOnly = operationContract(pluginId, operation)?.readOnly;
      const serverDidNotAnswerMessage =
        'The server did not answer, so the change may have been saved. Use Reload saved data to check before trying again.';
      const reloadError = (message: string) => new ReloadableRequestError(message, reloadSavedData);
      const noAnswerError = () =>
        readOnly
          ? new Error('The server did not answer. Try loading the data again.')
          : reloadError(serverDidNotAnswerMessage);
      const response = await fetch(
        `/api/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(operation)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        },
      ).catch(() => {
        throw noAnswerError();
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (result === null) throw noAnswerError();
        const code = responseErrorCode(result);
        // A gateway can replace a committed write's reply with JSON, even
        // with its own error code. Keep explicit provider rejections intact.
        if (
          !readOnly &&
          [502, 503, 504].includes(response.status) &&
          !(response.headers.get('X-Athlete-Panel-Error') === '1' && typeof code === 'string')
        ) {
          const detail = responseError(result, '');
          throw reloadError(
            detail ? `${detail} ${serverDidNotAnswerMessage}` : serverDidNotAnswerMessage,
          );
        }
        if (response.status === 401 && code === 'unauthorized') await endSession();
        if (
          code === 'STALE_REVISION' ||
          code === 'RACE_PLAN_EXISTS' ||
          code === 'RACE_REVIEW_EXISTS'
        ) {
          const reason = responseError(result, 'This item changed.');
          throw new ReloadableRequestError(
            `${reason} Use Reload saved data to review the saved version. Your draft will stay open.`,
            reloadSavedData,
            reason,
          );
        }
        throw new Error(
          responseError(
            result,
            readOnly ? 'The data could not be loaded.' : 'The change could not be saved.',
          ),
        );
      }
      if (result === null) throw noAnswerError();
      if (readOnly) return result;
      if (pluginId === 'host' && operation === 'plugins') pluginChanges.current?.postMessage(null);
      // A confirmed change invalidates the calendar even when another page is refreshing.
      lastCalendar.current = null;
      setAwaitingSavedData(true);
      await latestRefresh.current();
      return result;
    },
    [reloadSavedData, endSession],
  );
  const request = useMemo(() => createPluginRequester(transport), [transport]);
  const requestWithTimeout = useCallback(
    (timeoutMs: number) =>
      createPluginRequester((plugin, operation, body) =>
        transport(plugin, operation, body, timeoutMs),
      ),
    [transport],
  );
  const navigate = useWorkspaceNavigation();
  const hasSettings = visiblePages.some((page) => page.path === '/settings');
  const content = useRef<HTMLDivElement>(null);
  const pluginsHeading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);
  useLayoutEffect(() => {
    // The directory unmounts while the shell owns the Plugins page.
    if (previousPath.current === '/settings' && path === '/plugins') {
      pluginsHeading.current?.focus({ preventScroll: true });
    } else if (previousPath.current === '/plugins' && path === '/settings') {
      content.current?.querySelector<HTMLAnchorElement>('a[href="/plugins"]')?.focus();
    }
    previousPath.current = path;
  }, [path]);
  const workspaceValue: WorkspaceContextValue | null =
    loaded && envelope
      ? {
          disconnected,
          data: envelope.state,
          read: loaded.read,
          readRange,
          envelope,
          proposalFeed: proposalFeed ?? envelope,
          proposalRefreshFailed:
            failedRead > Math.max(loaded.read.startedAt, proposalRead?.startedAt ?? 0),
          checkProposals,
          publicDemo,
          refresh,
          request,
          requestWithTimeout,
          backgroundSave: {
            ...backgroundSave,
            busy: backgroundSave.busy || awaitingSavedData,
            reload: reloadSavedData,
          },
          anchorDate,
          initialWorkoutId,
          isMobile,
          dateNavigationReady: anchorDate !== undefined,
          from: disconnected ? from : (loadedRange?.from ?? from),
          to: loadedRange?.to ?? to,
          path,
          weekStartsOn,
          setFrom,
          navigate,
          slots: slots.filter((slot) => activeIds.has(slot.pluginId)),
        }
      : null;
  return (
    <PublicDemoContext.Provider value={publicDemo}>
      <WorkspaceFrame
        publicDemo={publicDemo}
        pages={visiblePages}
        path={path}
        displayName={profile?.displayName}
        pluginsPending={envelope?.plugins.some((p) => p.pending)}
        pendingProposals={pendingProposals}
        showFacts={!disconnected}
        renderFact={(page) =>
          workspaceValue &&
          factState &&
          page.pluginId &&
          navigationFactPluginIds.has(page.pluginId) && (
            <WorkspaceContext.Provider value={workspaceValue}>
              <NavigationFact pluginId={page.pluginId} state={factState} />
            </WorkspaceContext.Provider>
          )
        }
        navigate={navigate}
        offline={disconnected && path === '/calendar'}
        onSignOut={
          disconnected
            ? undefined
            : async () => {
                try {
                  await onSessionEnd?.().catch(() => {});
                  const response = await fetch('/api/auth/logout', { method: 'POST' });
                  if (!response.ok) throw new Error();
                  window.location.assign('/login');
                } catch {
                  setError('Unable to sign out. Reconnect and try again.');
                }
              }
        }
      >
        {error && !(disconnected && path === '/calendar' && (loaded || offlineFallback)) && (
          <div className="page-error">
            {awaitingSavedData && (
              <p role="status">
                Your change was saved, but the workspace could not refresh. Use Try again to reload
                it.
              </p>
            )}
            <ErrorMessage error={error} />
            {loadedRange?.workoutScope === workoutScope && (
              <p className="muted-text">
                Showing the last loaded dates: {dateLabel(loadedRange.from)} —{' '}
                {dateLabel(loadedRange.to)}.
              </p>
            )}
            <Button
              variant="link"
              className="text-button"
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              Try again
            </Button>
            {loadErrorAction}
          </div>
        )}
        {disconnected &&
        path === '/calendar' &&
        loadedRange?.workoutScope !== workoutScope &&
        offlineFallback ? (
          <div className="page-content" key={calendarVisit}>
            {typeof offlineFallback === 'function'
              ? offlineFallback({ readSavedReview, initialDate: anchorDate, initialWorkoutId })
              : offlineFallback}
          </div>
        ) : !workspaceValue ||
          loadedRange?.workoutScope !== workoutScope ||
          (openingCalendar && !disconnected) ? (
          <div className="workspace-loading" role="status">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-24 w-full" />
            <p>Opening your workspace…</p>
          </div>
        ) : (
          <WorkspaceContext.Provider value={workspaceValue}>
            <div
              ref={content}
              className="page-content"
              key={path === '/calendar' ? path + calendarVisit : path}
            >
              {path === '/plugins' ? (
                <>
                  {hasSettings && <BackToSettings />}
                  <PluginsPage publicDemo={publicDemo} headingRef={pluginsHeading} />
                </>
              ) : currentPage ? (
                <>
                  {hasSettings && importPagePaths.includes(path) && <BackToSettings sources />}
                  <currentPage.component
                    data={workspaceValue.data}
                    refresh={refresh}
                    request={request}
                  />
                </>
              ) : (
                <EmptyState
                  title="This workspace is not available"
                  action={
                    <Button
                      variant="default"
                      className="button primary"
                      onClick={() => navigate('/plugins')}
                    >
                      Manage plugins
                    </Button>
                  }
                >
                  Enable the plugin to make this page available.
                </EmptyState>
              )}
            </div>
            <ExtensionSlot kind="workspace" />
          </WorkspaceContext.Provider>
        )}
      </WorkspaceFrame>
    </PublicDemoContext.Provider>
  );
}

export function DateNavigation({ weeks = 3 }: { weeks?: number }) {
  const { data, from, setFrom, dateNavigationReady } = useWorkspace();
  return (
    <div className="date-navigation">
      <Button
        variant="ghost"
        size="icon"
        className="icon-button"
        aria-label="Previous week"
        disabled={!dateNavigationReady}
        onClick={() => setFrom(addDays(from, -7))}
      >
        <ChevronLeft size={17} />
      </Button>
      <Button
        variant="ghost"
        className="button subtle"
        disabled={!dateNavigationReady}
        onClick={() => setFrom(localDate(new Date(), data.profile?.timezone))}
      >
        Today
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="icon-button"
        aria-label="Next week"
        disabled={!dateNavigationReady}
        onClick={() => setFrom(addDays(from, 7))}
      >
        <ChevronRight size={17} />
      </Button>
      <label className="date-jump">
        <CalendarDays size={15} />
        <span>
          {dateLabel(from)} — {dateLabel(addDays(from, weeks * 7 - 1))}
        </span>
        <Input
          type="date"
          value={from}
          aria-label="Go to date"
          disabled={!dateNavigationReady}
          onChange={(event) => event.target.value && setFrom(event.target.value)}
        />
      </label>
    </div>
  );
}

export function pluginStatusLabel(plugin: PluginInfo) {
  if (plugin.managed) {
    const { phase, activated } = plugin.managed;
    if (phase === 'review') return plugin.enabled ? 'Enabled · Review' : 'Off · Review';
    if (phase.startsWith('failed')) return 'Needs attention';
    if (phase !== 'idle') return plugin.desiredEnabled ? 'Enabling…' : 'Disabling…';
    return plugin.enabled ? 'Enabled' : activated ? 'Disabled' : 'Available';
  }
  if (plugin.required) return 'Required';
  const active = plugin.enabled ? 'On now' : 'Off now';
  if (plugin.stagedEnabled !== null) {
    const staged = plugin.stagedEnabled ? 'Enable staged' : 'Disable staged';
    const revision = plugin.stagedEnabled === plugin.desiredEnabled ? '' : ' · Restaging requested';
    return `${active} · ${staged}${revision}`;
  }
  if (plugin.pending)
    return `${active} · ${plugin.desiredEnabled ? 'Enable requested' : 'Disable requested'}`;
  return active;
}

export function pluginNextStep(plugin: PluginInfo, plugins: PluginInfo[]) {
  if (plugin.managed) {
    const { phase, managerAvailable } = plugin.managed;
    if (phase === 'review')
      return `Previous request to ${plugin.desiredEnabled ? 'enable' : 'disable'} this integration. Apply or withdraw it.`;
    if (phase === 'failed-sql')
      return 'Database setup failed. The integration is off. Check the installed migration files and retry.';
    if (phase === 'failed-permissions')
      return 'Database setup completed. Check application permissions and retry to finish activation.';
    if (phase === 'failed-validation')
      return 'Check the installed release and plugin dependencies, then retry.';
    if (phase !== 'idle' && !managerAvailable)
      return `Request saved. Ask your operator to start the plugin manager or run pnpm plugin-manager apply ${plugin.id} on this release.`;
    if (phase === 'queued')
      return plugin.desiredEnabled
        ? 'Waiting for the plugin manager.'
        : 'Waiting for current work to finish.';
    if (phase === 'migrating') return 'Preparing the database…';
    if (phase === 'permissions') return 'Checking database access…';
    const blocker = dependencyBlocker(plugin, plugins);
    if (blocker) return blocker;
    if (plugin.enabled) return 'Manage connections and sync in Activity sources.';
    return plugin.managed.activated
      ? 'Saved connections and imported activities are retained.'
      : 'Enable to prepare storage. Connect an account separately.';
  }
  if (plugin.required || !plugin.pending) return null;
  if (plugin.activation === 'live')
    return 'Request carried over from an earlier release. Apply it now or withdraw it.';
  if (plugin.stagedEnabled !== null) {
    return plugin.stagedEnabled === plugin.desiredEnabled
      ? 'Staged for the next build. Waiting for the server operator to deploy it.'
      : 'Revised request saved. Waiting for the server operator to restage and deploy it.';
  }
  return 'Request saved. Waiting for the server operator to deploy it.';
}

export function dependencyBlocker(plugin: PluginInfo, plugins: PluginInfo[]) {
  if (!plugin.enabled) {
    const missing = plugin.dependencies.find(
      (id) => !plugins.some((p) => p.id === id && p.enabled),
    );
    if (missing) return `Enable ${plugins.find((p) => p.id === missing)?.name ?? missing} first.`;
  } else {
    const dependent = plugins.find((p) => p.enabled && p.dependencies.includes(plugin.id));
    if (dependent) return `Required by ${dependent.name}. Disable it first.`;
  }
  return null;
}

export function ManagedPluginControl({
  plugin,
  busy,
  label,
  children,
  onChanged,
}: {
  plugin: PluginInfo;
  busy?: boolean;
  label?: string;
  children?: ReactNode;
  onChanged?: () => void;
}) {
  const confirm = useConfirm();
  const { request, envelope, publicDemo } = useWorkspace();
  const action = useAction();
  const state = plugin.managed;
  if (!state) return null;
  const review = state.phase === 'review';
  const failed = state.phase.startsWith('failed');
  const disabled = publicDemo || busy || action.busy;
  const change = (enabled: boolean, withdraw = false) =>
    action.run(async () => {
      if (
        !withdraw &&
        state.activated &&
        !(await confirm(
          enabled
            ? 'Saved connections and previously authorized sync may resume, including sending workouts. Paused sync stays paused. No new permissions will be granted.'
            : 'Stop imports and sync? Connections, permissions, stored data and imported activities are kept. Disconnect the account first if you want to remove its credentials.',
          enabled ? 'Re-enable' : 'Disable',
        ))
      )
        return;
      await request('host', 'plugins', {
        id: plugin.id,
        enabled,
        expectedOperationId: state.operationId,
      });
      onChanged?.();
    });
  const button = review
    ? 'Apply request'
    : failed
      ? 'Retry'
      : plugin.enabled
        ? 'Disable'
        : state.activated
          ? 'Re-enable'
          : 'Enable';
  return (
    <>
      {(review || failed || state.phase === 'idle') && (
        <Button
          variant="outline"
          aria-label={label ? `${button} ${label}` : undefined}
          disabled={disabled || !!dependencyBlocker(plugin, envelope.plugins)}
          onClick={() => change(review || failed ? plugin.desiredEnabled : !plugin.enabled)}
        >
          {children ?? button}
        </Button>
      )}
      {(review || failed) && (
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => change(!plugin.desiredEnabled, true)}
        >
          Withdraw
        </Button>
      )}
      <ErrorMessage error={action.error} />
    </>
  );
}

function PluginActivationControl({
  plugin,
  busy,
  locked,
  change,
}: {
  plugin: PluginInfo;
  busy: boolean;
  locked: boolean;
  change: (enabled: boolean) => void;
}) {
  if (plugin.required) return null;
  if (plugin.managed) return <ManagedPluginControl plugin={plugin} busy={busy || locked} />;
  const disabled = busy || locked;
  const trigger = (enabled: boolean) => {
    if (!locked) change(enabled);
  };
  if (plugin.stagedEnabled !== null) {
    return (
      <Button variant="outline" disabled={disabled} onClick={() => trigger(!plugin.desiredEnabled)}>
        {plugin.stagedEnabled === plugin.desiredEnabled
          ? 'Request revised build'
          : 'Keep staged request'}
      </Button>
    );
  }
  if (plugin.pending) {
    return (
      <>
        {plugin.activation === 'live' && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => trigger(plugin.desiredEnabled)}
          >
            Apply request now
          </Button>
        )}
        <Button variant="outline" disabled={disabled} onClick={() => trigger(plugin.enabled)}>
          Withdraw request
        </Button>
      </>
    );
  }
  if (plugin.activation === 'live') {
    return (
      <Switch
        checked={plugin.enabled}
        aria-label={`${plugin.enabled ? 'Disable' : 'Enable'} ${plugin.name}`}
        disabled={disabled}
        onCheckedChange={trigger}
      />
    );
  }
  return (
    <Button variant="outline" disabled={disabled} onClick={() => trigger(!plugin.enabled)}>
      {plugin.enabled ? 'Disable on next deployment' : 'Enable on next deployment'}
    </Button>
  );
}

function PluginsPage({
  publicDemo,
  headingRef,
}: {
  publicDemo: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const { envelope, request } = useWorkspace();
  const [search, setSearch] = useState('');
  const [handoff, setHandoff] = useState(false);
  const [idea, setIdea] = useState(
    'Print my training week with planned sessions, intervals, strength exercises and optional notes.',
  );
  const [copied, setCopied] = useState(false);
  const action = useAction();
  const plugins = envelope.plugins.filter((p) =>
    `${p.name} ${p.description}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        eyebrow="YOUR WORKSPACE, EXTENDED"
        title="Plugins"
        headingRef={headingRef}
        description="Choose the capabilities in your training workspace."
        actions={
          <Button variant="default" className="button primary" onClick={() => setHandoff(true)}>
            <Code2 size={17} />
            Create with agent
          </Button>
        }
      />
      <div className="section-toolbar">
        <div className="section-tab">
          Installed <span>{envelope.plugins.length}</span>
        </div>
        <Input
          className="search-input"
          placeholder="Find a plugin"
          aria-label="Find a plugin"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {publicDemo && (
        <Alert role="status" className="callout">
          Plugin settings are locked in the public demo so everyone sees the same workspace.
        </Alert>
      )}
      <ErrorMessage error={action.error} />
      <div className="plugin-table">
        <div className="plugin-table-header">
          <span>Plugin</span>
          <span>Status</span>
          <span>Version</span>
          <span />
        </div>
        {plugins.map((plugin) => {
          const nextStep = pluginNextStep(plugin, envelope.plugins);
          return (
            <div className="plugin-row" key={plugin.id}>
              <div className="plugin-name">
                <span className="plugin-symbol">
                  <NavigationIcon name={plugin.id} />
                </span>
                <div>
                  <strong>{plugin.name}</strong>
                  <p>{plugin.description}</p>
                  {nextStep && <p className="plugin-next-step">{nextStep}</p>}
                  {plugin.dependencies.length > 0 && (
                    <small>
                      Requires{' '}
                      {plugin.dependencies
                        .map((id) => envelope.plugins.find((p) => p.id === id)?.name ?? id)
                        .join(', ')}
                    </small>
                  )}
                  <ExtensionSlot kind="plugin-settings" pluginId={plugin.id} />
                </div>
              </div>
              <div className={`plugin-status ${plugin.pending ? 'pending' : ''}`}>
                <span className={`status-dot ${plugin.enabled ? '' : 'muted'}`} />
                {pluginStatusLabel(plugin)}
              </div>
              <span className="version-label">{plugin.version}</span>
              <div className="plugin-actions">
                <PluginActivationControl
                  plugin={plugin}
                  busy={action.busy}
                  locked={publicDemo}
                  change={(enabled) =>
                    action.run(() => request('host', 'plugins', { id: plugin.id, enabled }))
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
      {plugins.length === 0 && (
        <EmptyState title="No matching plugins">Try another search.</EmptyState>
      )}
      <div className="info-line">
        <ShieldCheck size={16} />
        <p>
          Disabling a plugin keeps its data. Deployment requests take effect when the operator
          builds and deploys the requested changes.
        </p>
      </div>
      <OperationalStatus />
      <Modal
        open={handoff}
        onClose={() => setHandoff(false)}
        title="Create a plugin"
        description="Give your coding agent a focused request. Preview the result before activation."
      >
        <div className="dialog-body">
          <Field label="What would you like to add?">
            <Textarea rows={4} value={idea} onChange={(event) => setIdea(event.target.value)} />
          </Field>
          <div className="agent-handoff-note">
            <Terminal size={21} />
            <div>
              <strong>Use your own agent</strong>
              <p>
                Open this project in Codex, Claude Code, or a compatible coding tool. The feature
                keeps working after your agent exits.
              </p>
            </div>
          </div>
          <ErrorMessage error={action.error} />
          <Button
            variant="default"
            className="button primary full-width"
            disabled={!idea.trim()}
            onClick={() =>
              action.run(async () => {
                await navigator.clipboard.writeText(
                  `Read AGENTS.md and the canonical plugin-development skill linked there. Create a personal feature plugin for Athlete Panel: ${idea.trim()} Use only documented public extension points and shared contracts. Use synthetic data for verification. Preview the plugin, report checks and provide activation and rollback instructions. Do not access server or Garmin secrets.`,
                );
                setCopied(true);
              })
            }
          >
            {copied ? <Check size={17} /> : <Clipboard size={17} />}
            {copied ? 'Request copied' : 'Copy agent request'}
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section-block">
      <div className="section-heading">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function OnboardingConnectionSlot({
  pluginId,
  ...props
}: OnboardingConnectionProps & { pluginId?: string }) {
  const { slots, data, refresh, request, envelope } = useWorkspace();
  return (
    <>
      {slots.map((slot) =>
        slot.kind === 'onboarding' &&
        (!pluginId || slot.pluginId === pluginId) &&
        envelope.plugins.some((p) => p.id === slot.pluginId && p.enabled) ? (
          <slot.component
            key={`${slot.pluginId}:${slot.id}`}
            data={data}
            refresh={refresh}
            request={request}
            onboarding={props}
          />
        ) : null,
      )}
    </>
  );
}

export function ActivityDetailSlot({ activity }: Pick<ActivityDetailProps, 'activity'>) {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) return null;
  const { slots, data, refresh, request, envelope } = workspace;
  return slots.map((slot) =>
    slot.kind === 'activity-detail' &&
    envelope.plugins.some((p) => p.id === slot.pluginId && p.enabled) ? (
      <slot.component
        key={`${slot.pluginId}:${slot.id}`}
        activity={activity}
        data={data}
        refresh={refresh}
        request={request}
      />
    ) : null,
  );
}

export function NavigationFact({ pluginId, state }: { pluginId: string; state: WorkspaceState }) {
  const { slots, refresh, request } = useWorkspace();
  return (
    <>
      {slots
        .filter(
          (slot): slot is Exclude<WorkspaceSlot, { kind: 'activity-detail' }> =>
            slot.kind === 'navigation-fact' && slot.pluginId === pluginId,
        )
        .map((slot) => (
          <slot.component
            key={`${slot.pluginId}:${slot.id}`}
            data={state}
            refresh={refresh}
            request={request}
          />
        ))}
    </>
  );
}

export function ExtensionSlot({
  kind,
  selection,
  pluginId,
}: {
  kind: Exclude<WorkspaceSlot['kind'], 'activity-detail'>;
  selection?: ExtensionSelection;
  pluginId?: string;
}) {
  const { slots, data, refresh, request } = useWorkspace();
  return (
    <>
      {slots
        .filter(
          (slot): slot is Exclude<WorkspaceSlot, { kind: 'activity-detail' }> =>
            slot.kind === kind && (!pluginId || slot.pluginId === pluginId),
        )
        .map((slot) =>
          kind === 'workspace' ||
          kind === 'calendar-header' ||
          kind === 'plugin-settings' ||
          kind === 'workout-actions' ||
          kind === 'workout-badge' ? (
            <slot.component
              key={`${slot.pluginId}:${slot.id}`}
              selection={selection}
              data={data}
              refresh={refresh}
              request={request}
            />
          ) : (
            <section
              className={`extension-slot extension-slot-${kind}`}
              aria-label={slot.title}
              key={`${slot.pluginId}:${slot.id}`}
            >
              <h3>{slot.title}</h3>
              <div className="extension-slot-content">
                <slot.component
                  data={data}
                  refresh={refresh}
                  request={request}
                  selection={selection}
                />
              </div>
            </section>
          ),
        )}
    </>
  );
}

export function OperationalStatus({
  fullPage = false,
  headingRef,
  operational,
  publicDemo: publicDemoOverride,
}: {
  fullPage?: boolean;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  operational?: ClientWorkspaceEnvelope['operational'];
  publicDemo?: boolean;
}) {
  const workspace = useContext(WorkspaceContext);
  const contextPublicDemo = useContext(PublicDemoContext);
  if (!workspace && operational === undefined) {
    throw new Error('This page needs the Athlete Panel workspace.');
  }
  const publicDemo = publicDemoOverride ?? workspace?.publicDemo ?? contextPublicDemo;
  const version = workspace?.envelope.applicationVersion;
  const buildLabels = {
    commit: 'Commit',
    source: 'Source',
    'source-at-startup': 'Source at startup',
  };
  const values = operationalValuesSchema.parse(
    Object.fromEntries(
      (operational ?? workspace?.envelope.operational ?? []).map((row) => [row.key, row.value]),
    ),
  );
  const health = operationalHealth(values);
  const migrations: Array<{ pluginId: string; name: string; appliedAt: string }> = Array.isArray(
    values.schema,
  )
    ? values.schema
    : [];
  const timestamp = (value: unknown) =>
    typeof value === 'string' && Number.isFinite(Date.parse(value))
      ? dateTimeLabel(value)
      : 'Not recorded';
  return (
    <section className={fullPage ? 'app-status-page' : 'section-block'}>
      {fullPage ? (
        <PageHeader title="App status" headingRef={headingRef} />
      ) : (
        <div className="section-heading">
          <h2>App status</h2>
          <span className="muted-text">
            {publicDemo ? 'Shared public demo' : 'Visible only to the owner'}
          </span>
        </div>
      )}
      <dl className="operational-status">
        <div>
          <dt>Application version</dt>
          <dd>
            {version ? (
              <>
                v{version.version} · {buildLabels[version.kind]}{' '}
                <code>{version.revision.slice(0, 12)}</code>
              </>
            ) : (
              'Version unavailable'
            )}
          </dd>
        </div>
        <div>
          <dt>Background worker</dt>
          {publicDemo ? (
            <>
              <dd>Disabled in public demo</dd>
              <dd>Automatic imports are switched off</dd>
            </>
          ) : (
            <>
              <dd role={health.workerWarning ? 'status' : undefined}>{health.worker}</dd>
              <dd>{timestamp(values.worker?.lastSeen)}</dd>
            </>
          )}
        </div>
        <div>
          <dt>Backup protection</dt>
          {publicDemo ? (
            <>
              <dd>Disabled in public demo</dd>
              <dd>Resets automatically on a schedule</dd>
            </>
          ) : (
            <>
              <dd role={health.backupWarning ? 'status' : undefined}>{health.backup}</dd>
              <dd>Last success: {timestamp(values.lastBackup?.completedAt)}</dd>
            </>
          )}
        </div>
        <div>
          <dt>Database schema</dt>
          <dd>{migrations.length ? `${migrations.length} applied migrations` : 'Not recorded'}</dd>
        </div>
      </dl>
      {publicDemo ? (
        <p className="muted-text">
          The background worker and scheduled backups are switched off in the shared public demo,
          which resets automatically to synthetic data.
        </p>
      ) : (
        <>
          {health.backupInfo && <p className="muted-text">{health.backupInfo}</p>}
          {health.workerWarning && (
            <Alert role="status" className="callout">
              The worker has stopped or failed. For local use, check the terminal running pnpm run
              local. For hosted use, inspect docker compose logs --tail=100 worker and restart it
              after correcting the reported cause. Automatic imports need a healthy worker.
            </Alert>
          )}
          {health.backupWarning && (
            <Alert role="status" className="callout">
              Check the backup service, its logs, separate encryption key and configured
              destination. A successful backup still needs a restore rehearsal.
            </Alert>
          )}
          {values.backupSchedule?.nextRunAt && (
            <p className="muted-text">
              Next scheduled backup: {timestamp(values.backupSchedule.nextRunAt)}
            </p>
          )}
        </>
      )}
      {fullPage && !publicDemo && (
        <section className="app-recovery-help" aria-labelledby="app-recovery-help-title">
          <h2 id="app-recovery-help-title">Recovery help</h2>
          <p>
            {values.lastBackup?.completedAt
              ? 'Keep the backup key and application encryption key separately from the archive. Run a restore test on your server before you need to recover the instance.'
              : 'No successful backup has been recorded. Configure a backup destination on your server, keep a separate copy of the backup key, and run a restore test after the first verified backup.'}
          </p>
        </section>
      )}
      {migrations.length > 0 && (
        <details className="schema-details">
          <summary>View applied migrations</summary>
          <div className="coverage-scroll">
            <Table className="coverage-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Plugin</TableHead>
                  <TableHead>Migration</TableHead>
                  <TableHead>Applied</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {migrations.map((row) => (
                  <TableRow key={`${row.pluginId}:${row.name}`}>
                    <TableCell>{row.pluginId}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{timestamp(row.appliedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      )}
    </section>
  );
}
