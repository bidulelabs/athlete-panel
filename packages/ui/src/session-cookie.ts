// Fetch resolves once response headers (including Set-Cookie) have arrived.
// Reads may renew the same token together, but a password change must wait
// for all of them, including reads in other tabs, before replacing it.
export function withSessionCookieLock(
  mode: LockMode,
  request: (locked: boolean) => Promise<Response>,
  signal?: AbortSignal,
) {
  if (!navigator.locks) return request(false);
  return navigator.locks.request('athlete-panel-session', { mode, signal }, () => request(true));
}
