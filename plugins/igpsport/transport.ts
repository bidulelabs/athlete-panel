import { raceFileLimit } from '@athlete-panel/contracts';

/**
 * iGPSPORT publishes no self-service API. These hosts and paths are read from
 * the community OpenAPI description of the site and mobile app
 * (https://github.com/kamikadzem22/igpsport-unoffical-api) and are therefore
 * unversioned: treat every failure as expected and keep it legible, so the
 * owner can fall back to importing original FIT files by hand.
 */
export const IGPSPORT_OAUTH_ORIGIN = 'https://oauth.en.igpsport.com';
export const IGPSPORT_API_ORIGIN = 'https://prod.en.igpsport.com';
export const IGPSPORT_WEB_ORIGIN = 'https://i.igpsport.com';

/** Only what reading rides needs. The published app also asks for user, device and identity scopes. */
export const IGPSPORT_SCOPE = 'activity.api offline_access';

/** Hosts allowed to serve an original FIT file named by the provider's download URL. */
const downloadHosts = /(?:^|\.)(?:igpsport\.com|aliyuncs\.com|myqcloud\.com)$/;

export type IgpsportErrorCode =
  | 'invalid_configuration'
  | 'invalid_payload'
  | 'credentials_rejected'
  | 'refresh_unavailable'
  | 'forbidden'
  | 'rate_limited'
  | 'upstream_error'
  | 'request_failed'
  | 'request_timeout'
  | 'aborted'
  | 'download_host_rejected'
  | 'download_too_large';

/** Never carries a response body, a URL with parameters, a token or a password. */
export class IgpsportError extends Error {
  constructor(
    public readonly code: IgpsportErrorCode,
    message: string,
    public readonly status: number | null = null,
    public readonly retryAfterMs: number | null = null,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'IgpsportError';
  }
}

export type IgpsportSession = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  memberId: string | null;
};
export type IgpsportCredentials = { account: string; password: string | null };
export type IgpsportClientOptions = {
  credentials: IgpsportCredentials;
  session?: IgpsportSession | null;
  /** Called whenever a new session is minted, so the caller can persist it encrypted. */
  onSession?: (session: IgpsportSession) => Promise<void>;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  requestIntervalMs?: number;
  timeoutMs?: number;
};

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function parseIgpsportJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new IgpsportError('invalid_payload', 'iGPSPORT returned invalid JSON.');
  }
}

export function retryAfterMilliseconds(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
  const result = seconds === null ? Date.parse(value) - now : seconds * 1000;
  return Number.isFinite(result) ? Math.max(1000, result) : null;
}

const wait = (milliseconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new IgpsportError('aborted', 'iGPSPORT request was cancelled.'));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(new IgpsportError('aborted', 'iGPSPORT request was cancelled.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', abort, { once: true });
  });

/** Bound the body even for a chunked response or a missing length header. */
async function readBoundedBytes(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) throw new IgpsportError('invalid_payload', 'iGPSPORT returned no file.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > limit)
      throw new IgpsportError('download_too_large', 'The iGPSPORT file is too large to import.');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit)
        throw new IgpsportError('download_too_large', 'The iGPSPORT file is too large to import.');
      chunks.push(value);
    }
    if (!size) throw new IgpsportError('invalid_payload', 'iGPSPORT returned an empty file.');
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

/** Paths this plugin may call, per origin. Anything else is a programming error. */
const allowed: Record<string, RegExp> = {
  [IGPSPORT_OAUTH_ORIGIN]: /^\/connect\/token$/,
  [IGPSPORT_WEB_ORIGIN]: /^\/Activity\/ActivityList$/,
  [IGPSPORT_API_ORIGIN]:
    /^\/service\/web-gateway\/web-analyze\/activity\/(?:queryActivityDetail|getDownloadUrl)\/[1-9][0-9]{0,18}$/,
};

export function createIgpsportClient(options: IgpsportClientOptions) {
  const account = options.credentials.account.trim();
  const interval = options.requestIntervalMs ?? 800;
  const timeoutMs = options.timeoutMs ?? 20_000;
  if (!account || !Number.isFinite(interval) || interval < 0 || timeoutMs <= 0)
    throw new IgpsportError('invalid_configuration', 'iGPSPORT request settings are invalid.');
  const fetcher = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const delay = options.sleep ?? wait;
  let session = options.session ?? null;
  let lastRequest = Number.NEGATIVE_INFINITY;
  let queue = Promise.resolve();

  async function send(
    origin: string,
    path: string,
    init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string },
    query?: Record<string, string | number>,
  ): Promise<Response> {
    const pattern = allowed[origin];
    if (!pattern?.test(path))
      throw new IgpsportError(
        'invalid_configuration',
        'This iGPSPORT endpoint is not allowed by the import plugin.',
      );
    if (options.signal?.aborted)
      throw new IgpsportError('aborted', 'iGPSPORT request was cancelled.');
    const pause = interval - (now() - lastRequest);
    if (pause > 0) await delay(pause, options.signal);
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(query ?? {}))
      url.searchParams.set(key, String(value));
    return request(url, init);
  }

  async function request(
    url: URL,
    init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string },
  ): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    lastRequest = now();
    try {
      const response = await fetcher(url, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 400 || response.status === 401)
          throw new IgpsportError(
            'credentials_rejected',
            'iGPSPORT rejected the sign-in. Enter the account and password again.',
            response.status,
          );
        if (response.status === 403)
          throw new IgpsportError('forbidden', 'iGPSPORT denied access to this data.', 403);
        if (response.status === 429)
          throw new IgpsportError(
            'rate_limited',
            'iGPSPORT rate limit reached. Sync will retry later.',
            429,
            retryAfterMilliseconds(response.headers.get('Retry-After'), now()) ?? 60_000,
            true,
          );
        throw new IgpsportError(
          'upstream_error',
          'iGPSPORT could not complete this request.',
          response.status,
          null,
          response.status >= 500,
        );
      }
      return response;
    } catch (error) {
      if (error instanceof IgpsportError) throw error;
      if (timedOut)
        throw new IgpsportError('request_timeout', 'iGPSPORT request timed out.', null, null, true);
      if (options.signal?.aborted)
        throw new IgpsportError('aborted', 'iGPSPORT request was cancelled.');
      throw new IgpsportError('request_failed', 'iGPSPORT could not be reached.', null, null, true);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
    }
  }

  function readSession(payload: unknown): IgpsportSession {
    const body = object(payload);
    const accessToken = body.access_token;
    const refreshToken = body.refresh_token;
    const lifetime = Number(body.expires_in);
    if (typeof accessToken !== 'string' || accessToken.length < 16 || accessToken.length > 8192)
      throw new IgpsportError('invalid_payload', 'iGPSPORT returned no usable access token.');
    const memberId = body.memberId;
    return {
      accessToken,
      refreshToken:
        typeof refreshToken === 'string' && refreshToken.length >= 16 ? refreshToken : null,
      // Without a documented lifetime, assume a short one and renew early.
      expiresAt: now() + (Number.isFinite(lifetime) && lifetime > 60 ? lifetime : 3600) * 1000,
      memberId:
        typeof memberId === 'string' || typeof memberId === 'number' ? String(memberId) : null,
    };
  }

  async function token(form: Record<string, string>): Promise<IgpsportSession> {
    const response = await send(IGPSPORT_OAUTH_ORIGIN, '/connect/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
    });
    const minted = readSession(parseIgpsportJson(await response.text()));
    session = minted;
    await options.onSession?.(minted);
    return minted;
  }

  const signIn = (password: string) =>
    token({
      grant_type: 'password',
      username: account,
      password,
      scope: IGPSPORT_SCOPE,
    });

  async function authorization(force = false): Promise<string> {
    if (!force && session && session.expiresAt - now() > 60_000) return session.accessToken;
    const refreshToken = session?.refreshToken;
    if (refreshToken) {
      try {
        return (await token({ grant_type: 'refresh_token', refresh_token: refreshToken }))
          .accessToken;
      } catch (error) {
        // A rejected refresh token is only recoverable with a stored password.
        if (!(error instanceof IgpsportError) || error.code !== 'credentials_rejected') throw error;
      }
    }
    const { password } = options.credentials;
    if (!password)
      throw new IgpsportError(
        'refresh_unavailable',
        'The iGPSPORT session expired and no password is stored. Reconnect iGPSPORT.',
      );
    return (await signIn(password)).accessToken;
  }

  function authorized<T>(run: (bearer: string) => Promise<T>): Promise<T> {
    const operation = queue.then(async () => {
      const bearer = await authorization();
      try {
        return await run(bearer);
      } catch (error) {
        if (!(error instanceof IgpsportError) || error.status !== 401) throw error;
        return run(await authorization(true));
      }
    });
    queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  const headers = (bearer: string) => ({
    Authorization: `Bearer ${bearer}`,
    Accept: 'application/json',
  });

  return {
    /** Signs in once with the owner's password and returns the minted session. */
    signIn,
    session: () => session,
    listRides(page: number, pageSize: number) {
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1)
        throw new IgpsportError('invalid_configuration', 'Invalid iGPSPORT page request.');
      return authorized(async (bearer) => {
        const response = await send(
          IGPSPORT_WEB_ORIGIN,
          '/Activity/ActivityList',
          { method: 'GET', headers: headers(bearer) },
          { pageindex: page, pageSize },
        );
        return parseIgpsportJson(await response.text());
      });
    },
    rideDetail(rideId: string) {
      return authorized(async (bearer) => {
        const response = await send(
          IGPSPORT_API_ORIGIN,
          `/service/web-gateway/web-analyze/activity/queryActivityDetail/${rideId}`,
          { method: 'GET', headers: headers(bearer) },
        );
        return parseIgpsportJson(await response.text());
      });
    },
    downloadLink(rideId: string) {
      return authorized(async (bearer) => {
        const response = await send(
          IGPSPORT_API_ORIGIN,
          `/service/web-gateway/web-analyze/activity/getDownloadUrl/${rideId}`,
          { method: 'GET', headers: headers(bearer) },
        );
        return parseIgpsportJson(await response.text());
      });
    },
    /** Fetches the original FIT from the provider-named URL, with no credentials attached. */
    async downloadFit(href: string): Promise<Buffer> {
      let url: URL;
      try {
        url = new URL(href);
      } catch {
        throw new IgpsportError('invalid_payload', 'iGPSPORT returned an unusable download link.');
      }
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        !downloadHosts.test(url.hostname.toLowerCase().replace(/\.$/, ''))
      )
        throw new IgpsportError(
          'download_host_rejected',
          'iGPSPORT offered the ride file from an unexpected host. Import the FIT file by hand.',
        );
      const pause = interval - (now() - lastRequest);
      if (pause > 0) await delay(pause, options.signal);
      const response = await request(url, {
        method: 'GET',
        headers: { Accept: 'application/octet-stream' },
      });
      return readBoundedBytes(response, raceFileLimit);
    },
  };
}
export type IgpsportClient = ReturnType<typeof createIgpsportClient>;
