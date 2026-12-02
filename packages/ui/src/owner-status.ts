import { ownerStatusSchema } from '@athlete-panel/contracts';

/** A gateway challenge or network error leaves the application session unknown. */
export async function readOwnerStatus(timeoutMs = 3000) {
  try {
    const response = await fetch('/api/auth/status', {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return ownerStatusSchema.parse(await response.json());
  } catch {
    return null;
  }
}
