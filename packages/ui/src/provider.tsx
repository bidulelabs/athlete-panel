'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { TooltipProvider } from './components/tooltip';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from './components/alert-dialog';

type Confirm = (message: string, action?: string, signal?: AbortSignal) => Promise<boolean>;
const ConfirmContext = createContext<Confirm | null>(null);
const ConfirmationLayerContext = createContext<{
  isPending: () => boolean;
  cancel: () => void;
} | null>(null);

export function useConfirmationLayer() {
  const layer = useContext(ConfirmationLayerContext);
  if (!layer) throw new Error('Confirmation requires UiProvider.');
  return layer;
}
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('Confirmation requires UiProvider.');
  return confirm;
}
type DraftGuard = { dirty: () => boolean; busy: boolean };
const Drafts = createContext<Set<DraftGuard> | null>(null);

export function useDraftNavigation(dirty?: () => boolean, busy = false) {
  const drafts = useContext(Drafts);
  useLayoutEffect(() => {
    if (!dirty || !drafts) return;
    const guard = { dirty, busy };
    drafts.add(guard);
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!guard.dirty()) return;
      event.preventDefault();
      event.returnValue = true;
    }
    // Uncontrolled inputs can change without another render.
    function syncUnload() {
      if (guard.dirty()) window.addEventListener('beforeunload', beforeUnload);
      else window.removeEventListener('beforeunload', beforeUnload);
    }
    syncUnload();
    window.addEventListener('input', syncUnload);
    return () => {
      drafts.delete(guard);
      window.removeEventListener('input', syncUnload);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [drafts, dirty, busy]);
}

function draftState(drafts: Set<DraftGuard>) {
  let dirty = false;
  for (const draft of drafts) {
    if (!draft.dirty()) continue;
    if (draft.busy) return 'saving';
    dirty = true;
  }
  return dirty ? 'dirty' : 'clean';
}

const question = 'Discard your changes?';

// Mark each workspace entry, including in browsers without the Navigation API.
// Tab and filter changes replace the URL but retain this position.
function historyIndex(): number {
  const navigation = (window as Window & { navigation?: { currentEntry?: NavigationHistoryEntry } })
    .navigation;
  const index = navigation?.currentEntry?.index;
  return index !== undefined && index >= 0 ? index : (history.state?.athletePanelPosition ?? 0);
}

export function useWorkspaceNavigation() {
  const drafts = useContext(Drafts);
  const confirm = useConfirm();
  return useCallback(
    async (nextPath: string) => {
      if (drafts) {
        const state = draftState(drafts);
        if (state === 'saving') return;
        if (state === 'dirty' && !(await confirm(question, 'Discard changes'))) return;
      }
      window.history.pushState({ athletePanelPosition: historyIndex() + 1 }, '', nextPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
      window.scrollTo({ top: 0 });
    },
    [drafts, confirm],
  );
}

function useHistoryGuard(drafts: Set<DraftGuard>) {
  useLayoutEffect(() => {
    let position = historyIndex();
    let returning = false;
    const guard = (event: PopStateEvent) => {
      const current = historyIndex();
      if (returning && current === position) {
        returning = false;
        event.stopImmediatePropagation();
        return;
      }
      // Workspace links ask before pushing. Browser traversal has already
      // changed the URL and needs a synchronous answer before listeners run.
      const state = event.isTrusted ? draftState(drafts) : 'clean';
      if (state === 'clean' || (state === 'dirty' && window.confirm(question))) {
        position = current;
        return;
      }
      event.stopImmediatePropagation();
      if (position !== current) {
        returning = true;
        history.go(position - current);
      }
    };
    window.addEventListener('popstate', guard, true);
    return () => window.removeEventListener('popstate', guard, true);
  }, [drafts]);
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [drafts] = useState(() => new Set<DraftGuard>());
  useHistoryGuard(drafts);
  const [prompt, setPrompt] = useState<{ message: string; action: string } | null>(null);
  const pending = useRef<((value: boolean) => void) | null>(null);
  const isPending = useCallback(() => pending.current !== null, []);
  const trigger = useRef<HTMLElement | null>(null);
  const settle = useCallback((value: boolean) => {
    pending.current?.(value);
    pending.current = null;
    setPrompt(null);
  }, []);
  const confirm = useCallback<Confirm>(
    (message, action = 'Confirm', signal) => {
      pending.current?.(false);
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPrompt({ message, action });
      return new Promise((resolve) => {
        pending.current = resolve;
        signal?.addEventListener(
          'abort',
          () => {
            if (pending.current === resolve) settle(false);
          },
          { once: true },
        );
      });
    },
    [settle],
  );
  const confirmationLayer = useMemo(
    () => ({ isPending, cancel: () => settle(false) }),
    [isPending, settle],
  );
  return (
    <TooltipProvider delayDuration={300}>
      <ConfirmContext.Provider value={confirm}>
        <ConfirmationLayerContext.Provider value={confirmationLayer}>
          <Drafts.Provider value={drafts}>{children}</Drafts.Provider>
        </ConfirmationLayerContext.Provider>
        <AlertDialog
          open={prompt !== null}
          onOpenChange={(open) => {
            if (!open) settle(false);
          }}
        >
          <AlertDialogContent
            className="ui-confirm"
            onKeyDownCapture={(event) => {
              // This owner-level confirmation can sit above a Sheet in another React subtree.
              // Handle its focused Escape even during the underlying layer's effect handoff.
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                settle(false);
              }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
            }}
          >
            <AlertDialogTitle>Confirm change</AlertDialogTitle>
            <AlertDialogDescription>{prompt?.message}</AlertDialogDescription>
            <div className="ui-confirm-actions">
              <AlertDialogCancel onClick={() => settle(false)}>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => settle(true)}>
                {prompt?.action ?? 'Confirm'}
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </ConfirmContext.Provider>
    </TooltipProvider>
  );
}
