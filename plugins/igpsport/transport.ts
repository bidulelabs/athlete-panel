import { raceFileLimit } from '@athlete-panel/contracts';

/**
 * iGPSPORT publishes no self-service API. Its official OpenAPI is granted only to
 * a company by email, and its OAuth server mandates client authentication that no
 * self-hosted instance can obtain, so this plugin calls the same account route the
 * iGPSPORT web application calls. The paths below are unversioned and have already
 * moved host once: treat every failure as expected and keep it legible, so the
 * owner can fall back to importing original FIT files over USB.
 */
export const IGPSPORT_API_ORIGIN = 'https://prod.en.igpsport.com';

/** Published front-end constant naming the web client. Not a secret and not a credential. */
export const IGPSPORT_APP_ID = 'igpsport-web';

/** The login route issues no refresh token, so a session lasts only as long as its token. */
const DEFAULT_SESSION_SECONDS = 3600;
/** Renew before the provider's own clock expires the token. */
const RENEW_BEFORE_MS = 60_000;

/** Hosts allowed to serve an original FIT file named by the provider's download URL. */
const downloadHosts = /(?:^|\.)(?:igpsport\.com|aliyuncs\.com|myqcloud\.com)$/;

export type IgpsportErrorCode =
  | 'invalid_configuration'
  | 'invalid_payload'
  | 'credentials_rejected'
  | 'credentials_missing'
  | 'forbidden'
  | 'rate_limited'
  | 'upstream_error'
  | 'request_failed'
  | 'request_timeout'
  | 'aborted'
  | 'download_host_rejected'
  | 'download_too_large';

/**
 * Codes that describe the connection or this plugin rather than one ride. They would
 * repeat for every ride, so a run stops on them instead of blaming the ride it was on.
 */
export const CONNECTION_FAULT_CODES: ReadonlySet<IgpsportErrorCode> = new Set([
  'credentials_rejected',
  'credentials_missing',
  'forbidden',
  'download_host_rejected',
  'invalid_configuration',
  'aborted',
]);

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

/** A signed-in session. There is no refresh token on this route; the password mints the next one. */
export type IgpsportSession = { accessToken: string; expiresAt: number };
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
  downloadTimeoutMs?: number;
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

/**
 * Every gateway answer is wrapped in `{code, message, data}`, and a rejected request
 * can arrive as HTTP 200 with a non-zero code. Returns `data`, or raises `whenRefused`.
 * The provider's own message is never passed on: it is an unvalidated response body.
 */
export function igpsportData(payload: unknown, whenRefused: IgpsportError): unknown {
  const body = object(payload);
  const code = body.code ?? body.Code;
  if (code !== undefined && code !== null && Number(code) !== 0) throw whenRefused;
  const data = body.data ?? body.Data;
  if (data === undefined) throw new IgpsportError('invalid_payload', 'iGPSPORT returned no data.');
  return data;
}

/**
 * The gateway mirrors HTTP status codes inside its envelope, so a token it has
 * stopped accepting can arrive as HTTP 200 with `code: 401`. Reading that here is
 * what lets an authorized call renew the session instead of failing the whole run.
 */
export function envelopeStatus(payload: unknown): number | null {
  const raw = object(payload).code ?? object(payload).Code;
  const code = Number(raw);
  return raw !== undefined && raw !== null && Number.isInteger(code) ? code : null;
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
export async function readBoundedBytes(response: Response, limit: number): Promise<Buffer> {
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

const LOGIN_PATH = '/service/auth/account/login';

/** Paths this plugin may call. Anything else is a programming error, not a provider change. */
const rideId = String.raw`[1-9][0-9]{0,18}`;
export const allowedPaths = new RegExp(
  String.raw`^/service/(?:auth/account/login|web-gateway/web-analyze/activity/(?:queryMyActivity|(?:queryActivityDetail|getDownloadUrl)/${rideId}))$`,
);

export function createIgpsportClient(options: IgpsportClientOptions) {
  const account = options.credentials.account.trim();
  const interval = options.requestIntervalMs ?? 800;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const downloadTimeoutMs = options.downloadTimeoutMs ?? 120_000;
  if (!account || !Number.isFinite(interval) || interval < 0 || timeoutMs <= 0)
    throw new IgpsportError('invalid_configuration', 'iGPSPORT request settings are invalid.');
  const fetcher = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const delay = options.sleep ?? wait;
  let session = options.session ?? null;
  let lastRequest = Number.NEGATIVE_INFINITY;
  let queue = Promise.resolve();

  type RequestInput = {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    redirect?: RequestRedirect;
    timeoutMs?: number;
  };

  /**
   * What a response's status is allowed to say. The sign-in route speaks for the
   * password; an authenticated call speaks for the session; the file host is handed a
   * URL with no credentials at all, so nothing it answers is about the account.
   */
  type RequestKind = 'login' | 'api' | 'download';

  /** Spaces requests, then reads the body while the request deadline is still armed. */
  async function perform<T>(
    url: URL,
    init: RequestInput,
    read: (response: Response) => Promise<T>,
    kind: RequestKind,
  ): Promise<T> {
    if (options.signal?.aborted)
      throw new IgpsportError('aborted', 'iGPSPORT request was cancelled.');
    const pause = interval - (now() - lastRequest);
    if (pause > 0) await delay(pause, options.signal);
    const { timeoutMs: deadline = timeoutMs, ...request } = init;
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, deadline);
    try {
      const response = await fetcher(url, {
        redirect: 'error',
        ...request,
        signal: controller.signal,
      });
      if (!response.ok) throw failure(response, kind);
      return await read(response);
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
      // Spacing is measured from the end of the previous call, so a slow download
      // does not make the next request arrive early.
      lastRequest = now();
    }
  }

  function failure(response: Response, kind: RequestKind): IgpsportError {
    const { status } = response;
    // Only the file download allows a redirect to surface; following it would leave
    // the allowed hosts behind, so it is reported instead.
    if (status >= 300 && status < 400 && kind === 'download')
      return new IgpsportError(
        'download_host_rejected',
        'The iGPSPORT ride file moved to another host. Import the FIT file over USB.',
        status,
      );
    // The file host is sent no account and no token: an expired or withdrawn link
    // answers 400, 401 or 403 about that link, never about the password, so it is
    // reported as this ride's problem and the rest of the run carries on.
    if (kind !== 'download') {
      if (status === 401 || (status === 400 && kind === 'login'))
        return new IgpsportError(
          'credentials_rejected',
          'iGPSPORT rejected the sign-in. Enter the account and password again.',
          status,
        );
      if (status === 403)
        return new IgpsportError('forbidden', 'iGPSPORT denied access to this data.', 403);
    }
    if (status === 429)
      return new IgpsportError(
        'rate_limited',
        'iGPSPORT rate limit reached. Sync will retry later.',
        429,
        retryAfterMilliseconds(response.headers.get('Retry-After'), now()) ?? 60_000,
        true,
      );
    return new IgpsportError(
      'upstream_error',
      kind === 'download'
        ? 'iGPSPORT would not share this ride file. Import the FIT file over USB.'
        : 'iGPSPORT could not complete this request.',
      status,
      null,
      status >= 500,
    );
  }

  function send(
    path: string,
    init: RequestInput,
    query?: Record<string, string | number>,
    /** Set for a call that carries a bearer token, so a rejected session is noticed. */
    bearer = false,
  ): Promise<unknown> {
    if (!allowedPaths.test(path))
      throw new IgpsportError(
        'invalid_configuration',
        'This iGPSPORT endpoint is not allowed by the import plugin.',
      );
    const url = new URL(path, IGPSPORT_API_ORIGIN);
    for (const [key, value] of Object.entries(query ?? {}))
      url.searchParams.set(key, String(value));
    return perform(
      url,
      init,
      async (response) => {
        const payload = parseIgpsportJson(await response.text());
        if (bearer && envelopeStatus(payload) === 401)
          throw new IgpsportError(
            'credentials_rejected',
            'iGPSPORT no longer accepts this session.',
            401,
          );
        return payload;
      },
      path === LOGIN_PATH ? 'login' : 'api',
    );
  }

  function readSession(payload: unknown): IgpsportSession {
    const data = object(
      igpsportData(
        payload,
        new IgpsportError(
          'credentials_rejected',
          'iGPSPORT rejected the sign-in. Check the account and password.',
          null,
        ),
      ),
    );
    const accessToken = data.access_token ?? data.accessToken;
    const lifetime = Number(data.expires_in ?? data.expiresIn);
    if (typeof accessToken !== 'string' || accessToken.length < 16 || accessToken.length > 8192)
      throw new IgpsportError('invalid_payload', 'iGPSPORT returned no usable access token.');
    return {
      accessToken,
      expiresAt:
        now() +
        (Number.isFinite(lifetime) && lifetime > 60 ? lifetime : DEFAULT_SESSION_SECONDS) * 1000,
    };
  }

  /**
   * Signs in with the account password. The response carries no refresh token, so
   * this is the only way to mint a session and it runs again whenever one expires.
   */
  async function signIn(password: string): Promise<IgpsportSession> {
    const payload = await send(LOGIN_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ appId: IGPSPORT_APP_ID, username: account, password }),
    });
    const minted = readSession(payload);
    session = minted;
    await options.onSession?.(minted);
    return minted;
  }

  async function authorization(force = false): Promise<string> {
    if (!force && session && session.expiresAt - now() > RENEW_BEFORE_MS)
      return session.accessToken;
    const { password } = options.credentials;
    if (!password)
      throw new IgpsportError(
        'credentials_missing',
        'The iGPSPORT password stored on this server could not be read. Connect iGPSPORT again.',
      );
    return (await signIn(password)).accessToken;
  }

  /** Serializes calls and renews the session once when the provider rejects the token. */
  function authorized<T>(run: (bearer: string) => Promise<T>): Promise<T> {
    const operation = queue.then(async () => {
      const bearer = await authorization();
      try {
        return await run(bearer);
      } catch (error) {
        const rejected =
          error instanceof IgpsportError &&
          (error.status === 401 || error.code === 'credentials_rejected');
        if (!rejected) throw error;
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
    signIn,
    session: () => session,
    /** One page of the owner's own rides, newest first. */
    listRides(page: number, pageSize: number) {
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1)
        throw new IgpsportError('invalid_configuration', 'Invalid iGPSPORT page request.');
      return authorized((bearer) =>
        send(
          '/service/web-gateway/web-analyze/activity/queryMyActivity',
          { method: 'GET', headers: headers(bearer) },
          { pageNo: page, pageSize, sort: 1, reqType: 0 },
          true,
        ),
      );
    },
    rideDetail(id: string) {
      return authorized((bearer) =>
        send(
          `/service/web-gateway/web-analyze/activity/queryActivityDetail/${id}`,
          { method: 'GET', headers: headers(bearer) },
          undefined,
          true,
        ),
      );
    },
    downloadLink(id: string) {
      return authorized((bearer) =>
        send(
          `/service/web-gateway/web-analyze/activity/getDownloadUrl/${id}`,
          { method: 'GET', headers: headers(bearer) },
          undefined,
          true,
        ),
      );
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
          'iGPSPORT offered the ride file from an unexpected host. Import the FIT file over USB.',
        );
      return perform(
        url,
        {
          method: 'GET',
          headers: { Accept: 'application/octet-stream' },
          // A redirect would leave the allowed hosts behind, so it is refused, not followed.
          redirect: 'manual',
          timeoutMs: downloadTimeoutMs,
        },
        (response) => readBoundedBytes(response, raceFileLimit),
        'download',
      );
    },
  };
}
export type IgpsportClient = ReturnType<typeof createIgpsportClient>;
