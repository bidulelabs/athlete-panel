'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useWorkspace } from './workspace';

const RegisterDraft = createContext<(() => () => void) | null>(null);

export function WorkspaceDraftBoundary({
  offlineView,
  children,
}: {
  offlineView: ReactNode;
  children: ReactNode;
}) {
  const { disconnected, read } = useWorkspace();
  const [openDrafts, setOpenDrafts] = useState(0);
  const [expiredAt, setExpiredAt] = useState<number>();
  const registerDraft = useCallback(() => {
    setOpenDrafts((count) => count + 1);
    return () => setOpenDrafts((count) => count - 1);
  }, []);
  useEffect(() => {
    if (!disconnected || !openDrafts || !Number.isFinite(read.expiresAt)) return;
    const timer = window.setTimeout(
      () => setExpiredAt(read.expiresAt),
      Math.max(0, read.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [disconnected, openDrafts, read.expiresAt]);
  if (
    disconnected &&
    (!openDrafts || !Number.isFinite(read.expiresAt) || expiredAt === read.expiresAt)
  )
    return offlineView;
  return <RegisterDraft.Provider value={registerDraft}>{children}</RegisterDraft.Provider>;
}

export function WorkspaceDraftForm({
  children,
  onSubmit,
  activeDraft = true,
  ...props
}: ComponentProps<'form'> & { activeDraft?: boolean }) {
  const { disconnected } = useWorkspace();
  const registerDraft = useContext(RegisterDraft);
  useLayoutEffect(
    () => (activeDraft ? registerDraft?.() : undefined),
    [registerDraft, activeDraft],
  );
  return (
    <form {...props} onSubmit={disconnected ? (event) => event.preventDefault() : onSubmit}>
      {disconnected && (
        <p role="status" className="callout">
          You’re offline. Reconnect to save this draft.
        </p>
      )}
      {children}
    </form>
  );
}
