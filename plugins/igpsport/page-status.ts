import type { IgpsportStatus } from '@athlete-panel/contracts';

export function connectionLabel(status: IgpsportStatus): string {
  if (!status.connected) return 'Not connected';
  if (status.paused) return `Paused · ${status.accountLabel ?? 'connected'}`;
  return status.accountLabel ?? 'Connected';
}

/** States plainly what the server keeps, because connecting always keeps the password. */
export function credentialLabel(status: IgpsportStatus): string {
  return status.connected ? 'Account password, encrypted on this server' : 'None';
}

export function runLabel(status: IgpsportStatus): string | null {
  const run = status.lastRun;
  if (!run) return null;
  return `${run.imported} imported · ${run.updated} updated · ${run.skipped} unchanged · ${run.failed} failed`;
}

/** Rides sync listed but could not import. Each one can still be imported over USB. */
export function unimportedLabel(status: IgpsportStatus): string | null {
  const { unimportedRides } = status;
  if (!unimportedRides) return null;
  return `${unimportedRides} ${unimportedRides === 1 ? 'ride' : 'rides'} could not be imported from the account. Import ${unimportedRides === 1 ? 'it' : 'them'} over USB below.`;
}
