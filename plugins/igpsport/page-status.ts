import type { IgpsportStatus } from '@athlete-panel/contracts';

export function connectionLabel(status: IgpsportStatus): string {
  if (!status.connected) return 'Not connected';
  if (status.paused) return `Paused · ${status.accountLabel ?? 'connected'}`;
  return status.accountLabel ?? 'Connected';
}

export function authModeLabel(status: IgpsportStatus): string {
  switch (status.authMode) {
    case 'refresh-token':
      return 'Refresh token · no password stored';
    case 'stored-password':
      return 'Password stored on this server';
    default:
      return 'Unknown';
  }
}

export function runLabel(status: IgpsportStatus): string | null {
  const run = status.lastRun;
  if (!run) return null;
  return `${run.imported} imported · ${run.updated} updated · ${run.skipped} unchanged · ${run.failed} failed`;
}
