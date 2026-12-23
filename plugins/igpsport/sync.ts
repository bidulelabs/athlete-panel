import { z } from 'zod';
import {
  CONNECTION_FAULT_CODES,
  igpsportData,
  IgpsportError,
  type IgpsportClient,
} from './transport';

/** The provider caps a page at 20 rows and ignores anything larger. */
export const RIDE_PAGE_SIZE = 20;
/** Downloading a FIT per ride is the expensive step; keep one run short and resumable. */
export const MAX_RIDES_PER_RUN = 12;
export const MAX_PAGES_PER_RUN = 5;
/**
 * Attempts spent on one ride before sync leaves it alone. A ride the provider will
 * never hand over must not hold up the rest of the history, and the owner can still
 * import it over USB.
 */
export const MAX_RIDE_ATTEMPTS = 3;
/** Hours to wait before the next automatic run, by consecutive failures. */
export const SYNC_WAIT_HOURS_BY_FAILURES = [1, 2, 6, 24, 24] as const;

export const cursorSchema = z
  .object({
    page: z.number().int().min(1).max(10_000).default(1),
    /** A first pass walks all history; later runs only look at the newest pages. */
    mode: z.enum(['history', 'recent']).default('history'),
    /**
     * The walk this cursor belongs to, so the rides one pass listed stay known across
     * every run it spans. A pass that reaches the last page has seen the whole account,
     * however many runs that took.
     */
    pass: z.string().uuid().optional(),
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
  const trimmed = value.trim().replace(/\p{Cc}/gu, '');
  return trimmed ? trimmed.slice(0, 300) : null;
}

/**
 * The day the provider shows for a ride. It is used only to name a ride in a
 * failure message; the imported activity always takes its date from the FIT file,
 * which carries the device's own UTC offset. An unrecognized shape stays unknown.
 */
export function rideDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const day = /^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/.exec(value.trim())?.[1];
  return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : null;
}

export type RideRow = { rideId: string; title: string | null; startedOn: string | null };
export type RideListPage = { rides: RideRow[]; total: number | null };

/** Names a ride in owner-facing text without leaning on an opaque provider id alone. */
export function rideLabel(ride: RideRow): string {
  const parts = [ride.title, ride.startedOn].filter(Boolean);
  return parts.length ? `${parts.join(' · ')} (ride ${ride.rideId})` : `Ride ${ride.rideId}`;
}

/**
 * One page of `queryMyActivity`. The rows live under `data.rows`; any other shape
 * is reported rather than guessed at, so a change to this unofficial endpoint is
 * visible on the page instead of silently importing nothing.
 */
export function parseRideList(payload: unknown): RideListPage {
  const data = object(
    igpsportData(
      payload,
      new IgpsportError('upstream_error', 'iGPSPORT refused to list the rides.'),
    ),
  );
  const rows = data.rows;
  if (!Array.isArray(rows))
    throw new IgpsportError('invalid_payload', 'iGPSPORT returned an unexpected ride list.');
  const rides: RideRow[] = [];
  for (const raw of rows) {
    const row = object(raw);
    const id = rideId(row.rideId);
    if (id === null)
      throw new IgpsportError('invalid_payload', 'A ride in the iGPSPORT list has no usable id.');
    rides.push({ rideId: id, title: title(row.title), startedOn: rideDay(row.startTime) });
  }
  const total = Number(data.total);
  return { rides, total: Number.isSafeInteger(total) && total >= 0 ? total : null };
}

function fitHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  return href && href.length <= 2048 ? href : null;
}

/** The ride detail names the original file in `data.fitUrl`. Absent means "ask the other endpoint". */
export function parseFitUrl(payload: unknown): string | null {
  const data = igpsportData(
    payload,
    new IgpsportError('upstream_error', 'iGPSPORT refused to describe this ride.'),
  );
  return fitHref(object(data).fitUrl);
}

/** The download endpoint answers with the file URL, bare or wrapped in an object. */
export function parseDownloadUrl(payload: unknown): string {
  const data = igpsportData(
    payload,
    new IgpsportError('upstream_error', 'iGPSPORT refused to share this ride file.'),
  );
  const href =
    fitHref(data) ??
    fitHref(object(data).url) ??
    fitHref(object(data).fitUrl) ??
    fitHref(object(data).downloadUrl);
  if (href === null)
    throw new IgpsportError('invalid_payload', 'iGPSPORT returned no ride file link.');
  return href;
}

/**
 * Resolves the original FIT link for one ride. The detail endpoint is asked first;
 * when it answers without a link, or fails in a way retrying will not fix, the
 * dedicated download endpoint is asked instead. Both are unofficial, so neither is
 * trusted to stay: a run that cannot get a link reports it and the owner imports
 * that ride over USB.
 */
export async function rideFitLink(
  client: Pick<IgpsportClient, 'rideDetail' | 'downloadLink'>,
  id: string,
): Promise<string> {
  try {
    const href = parseFitUrl(await client.rideDetail(id));
    if (href !== null) return href;
  } catch (error) {
    // Only a shape the detail endpoint no longer answers, or a fault of this ride,
    // is worth a second endpoint. A refused credential, a denied request or a
    // cancelled run must not be retried here: the sign-in has already been retried
    // once, and asking again would spend another attempt against the account.
    if (
      !(error instanceof IgpsportError) ||
      error.retryable ||
      error.code === 'rate_limited' ||
      CONNECTION_FAULT_CODES.has(error.code)
    )
      throw error;
  }
  return parseDownloadUrl(await client.downloadLink(id));
}

/**
 * Advances only over pages whose rides were all attempted, so a run that stops on
 * the ride budget resumes on the page it stopped in rather than stepping over it.
 */
export function nextCursor(
  cursor: SyncCursor,
  pagesCompleted: number,
  reachedEnd: boolean,
): SyncCursor {
  // The end of a walk ends its pass: the next one identifies its own rides.
  if (reachedEnd) return { page: 1, mode: 'recent' };
  return { ...cursor, page: cursor.page + pagesCompleted };
}
