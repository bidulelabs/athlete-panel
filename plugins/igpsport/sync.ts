import { z } from 'zod';
import { IgpsportError } from './transport';
import type { RideSummary } from './normalize';

export const RIDE_PAGE_SIZE = 20;
/** Downloading a FIT per ride is the expensive step; keep one run short and resumable. */
export const MAX_RIDES_PER_RUN = 12;
export const MAX_PAGES_PER_RUN = 5;
/** Hours to wait before the next automatic run, by consecutive failures. */
export const SYNC_WAIT_HOURS_BY_FAILURES = [1, 2, 6, 24, 24] as const;

export const cursorSchema = z
  .object({
    page: z.number().int().min(1).max(10_000).default(1),
    /** A first pass walks all history; later runs only look at the newest pages. */
    mode: z.enum(['history', 'recent']).default('history'),
  })
  .strict();
export type SyncCursor = z.infer<typeof cursorSchema>;

export function parseSyncCursor(value: unknown): SyncCursor {
  const parsed = cursorSchema.safeParse(value);
  return parsed.success ? parsed.data : { page: 1, mode: 'history' };
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Provider ids are numeric. Reject anything else rather than coercing it. */
export function rideId(value: unknown): string | null {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  if (typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value.trim())) return value.trim();
  return null;
}

function title(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  return trimmed ? trimmed.slice(0, 300) : null;
}

export type RideListPage = { rides: RideSummary[]; total: number | null };

/**
 * The ride list is wrapped in the site's `{Code, Message, Data}` envelope on some
 * hosts and returned bare on others. Accept both shapes, then validate each row.
 */
export function parseRideList(payload: unknown): RideListPage {
  const body = object(payload);
  const code = body.Code ?? body.code;
  if (code !== undefined && code !== null && Number(code) !== 0)
    throw new IgpsportError('upstream_error', 'iGPSPORT refused to list the rides.');
  const data = object(body.Data ?? body.data ?? body);
  const rawRows = data.item ?? data.Item ?? data.rows ?? data.list;
  if (!Array.isArray(rawRows))
    throw new IgpsportError('invalid_payload', 'iGPSPORT returned an unexpected ride list.');
  const rides: RideSummary[] = [];
  for (const raw of rawRows) {
    const row = object(raw);
    const id = rideId(row.RideId ?? row.rideId ?? row.id);
    if (id === null)
      throw new IgpsportError('invalid_payload', 'A ride in the iGPSPORT list has no usable id.');
    rides.push({ rideId: id, title: title(row.Title ?? row.title) });
  }
  const total = Number(data.total ?? data.Total);
  return {
    rides,
    total: Number.isSafeInteger(total) && total >= 0 ? total : null,
  };
}

/** The download endpoint answers with the file URL inside the same envelope. */
export function parseDownloadUrl(payload: unknown): string {
  const body = object(payload);
  const code = body.Code ?? body.code;
  if (code !== undefined && code !== null && Number(code) !== 0)
    throw new IgpsportError('upstream_error', 'iGPSPORT refused to share this ride file.');
  const data = body.data ?? body.Data;
  const href = typeof data === 'string' ? data : object(data).url ?? object(data).fitUrl;
  if (typeof href !== 'string' || !href.trim())
    throw new IgpsportError('invalid_payload', 'iGPSPORT returned no ride file link.');
  return href.trim();
}

export function nextCursor(cursor: SyncCursor, pagesRead: number, reachedEnd: boolean): SyncCursor {
  if (reachedEnd) return { page: 1, mode: 'recent' };
  return { ...cursor, page: cursor.page + pagesRead };
}
