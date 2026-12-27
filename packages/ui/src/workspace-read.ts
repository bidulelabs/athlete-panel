import {
  defaultWorkspaceWorkoutScope,
  parseWorkspaceEnvelope,
  responseError,
  type WorkspaceWorkoutScope,
} from '@athlete-panel/contracts';
import { withSessionCookieLock } from './session-cookie';

export function responseErrorCode(result: unknown) {
  if (typeof result !== 'object' || result === null || !('error' in result)) return;
  const { error } = result;
  if (typeof error === 'object' && error !== null && 'code' in error) return error.code;
}

export class WorkspaceAccessError extends Error {
  constructor(
    message: string,
    readonly sessionEnded: boolean,
  ) {
    super(message);
  }
}

export function openWorkspaceLogin() {
  const next = window.location.pathname + window.location.search;
  window.location.assign('/login?next=' + encodeURIComponent(next));
}

export function createSessionEndHandler(cleanup?: () => Promise<void>) {
  let ending: Promise<void> | undefined;
  return () => {
    // Keep sharing the result until navigation commits. A second redirect can cancel the first.
    ending ??= Promise.resolve()
      .then(cleanup)
      .catch(() => {})
      .then(openWorkspaceLogin);
    return ending;
  };
}

export async function readWorkspaceRange(
  from: string,
  to: string,
  workoutScope: WorkspaceWorkoutScope = defaultWorkspaceWorkoutScope,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ from, to });
  if (workoutScope !== defaultWorkspaceWorkoutScope) query.set('workouts', workoutScope);
  const startedAt = performance.timeOrigin + performance.now();
  const timeout = AbortSignal.timeout(15000);
  const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await withSessionCookieLock(
    'shared',
    (locked) =>
      fetch('/api/workspace?' + query, {
        cache: 'no-store',
        headers: locked ? { 'X-Athlete-Renew-Session': '1' } : undefined,
        signal: readSignal,
      }),
    readSignal,
  );
  const result: unknown = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403 || response.redirected) {
    throw new WorkspaceAccessError(
      responseError(result, 'Unable to load your workspace.'),
      response.status === 401 && responseErrorCode(result) === 'unauthorized',
    );
  }
  if (!response.ok) throw new Error(responseError(result, 'Unable to load your workspace.'));
  return {
    envelope: parseWorkspaceEnvelope(result),
    read: {
      from,
      to,
      workoutScope,
      startedAt,
      receivedAt: Date.now(),
      expiresAt: Date.parse(response.headers.get('X-Athlete-Session-Expires') ?? ''),
    },
  };
}

export async function fetchWorkspace(
  from: string,
  to: string,
  workoutScope?: WorkspaceWorkoutScope,
) {
  try {
    return (await readWorkspaceRange(from, to, workoutScope)).envelope;
  } catch (error) {
    if (error instanceof WorkspaceAccessError && error.sessionEnded) openWorkspaceLogin();
    throw error;
  }
}
