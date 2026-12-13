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
// Resolve browser traversal before page listeners can unmount a dirty form. The
// native question is synchronous because popstate has already changed the URL.
function historyIndex() {
  const navigation = (window as Window & { navigation?: { currentEntry?: NavigationHistoryEntry } })
    .navigation;
  return navigation?.currentEntry?.index ?? -1;
}

type DraftGuard = {
  dirty: () => boolean;
  busy: boolean;
  index: number;
  address: string;
  state: unknown;
};
const Drafts = createContext<Set<DraftGuard> | null>(null);

export function useDraftNavigation(dirty?: () => boolean, busy = false) {
  const drafts = useContext(Drafts);
  useLayoutEffect(() => {
    if (!dirty || !drafts) return;
    const guard = {
      dirty,
      busy,
      index: historyIndex(),
      address: location.href,
      state: history.state,
    };
    drafts.add(guard);
    return () => {
      drafts.delete(guard);
    };
  }, [drafts, dirty, busy]);
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [drafts] = useState(() => new Set<DraftGuard>());
  useLayoutEffect(() => {
    let returning: number | undefined;
    const guard = (event: PopStateEvent) => {
      if (!event.isTrusted) return;
      const current = historyIndex();
      if (returning === current) {
        returning = undefined;
        event.stopImmediatePropagation();
        return;
      }
      const draft = Array.from(drafts).find((item) => item.dirty());
      if (!draft || (!draft.busy && window.confirm('Discard your changes?'))) return;
      event.stopImmediatePropagation();
      if (draft.index >= 0 && current >= 0 && draft.index !== current) {
        returning = draft.index;
        history.go(draft.index - current);
      } else history.pushState(draft.state, '', draft.address);
    };
    window.addEventListener('popstate', guard, true);
    return () => window.removeEventListener('popstate', guard, true);
  }, [drafts]);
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
