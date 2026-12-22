import { createHash } from 'node:crypto';

/**
 * Client for the COROS Training Hub web API (the one behind training.coros.com).
 * COROS does not document it: every response is validated and unknown shapes are rejected.
 * The only writes allowed are the training calendar ones, used to send planned workouts.
 */
export const COROS_REGIONS = {
  eu: 'https://teameuapi.coros.com',
  us: 'https://teamapi.coros.com',
  cn: 'https://teamcnapi.coros.com',
} as const;
export type CorosRegion = keyof typeof COROS_REGIONS;

export type CorosErrorCode =
  | 'invalid_configuration'
  | 'invalid_payload'
  | 'credentials_rejected'
  | 'rate_limited'
  | 'upstream_error'
  | 'request_failed'
  | 'request_timeout';

/** Never contains provider response bodies, tokens, passwords or URLs with parameters. */
export class CorosError extends Error {
  constructor(
    public readonly code: CorosErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'CorosError';
  }
}

/** COROS stores the MD5 of the password; the plain password never leaves the server. */
export function passwordDigest(password: string) {
  return createHash('md5').update(password, 'utf8').digest('hex');
}

const TOKEN_REJECTED = new Set(['1019', '1030']);
const ALLOWED_PATHS = new Set([
  '/account/login',
  '/activity/query',
  '/activity/detail/download',
  '/analyse/query',
  '/training/schedule/query',
  '/training/schedule/update',
]);

export type CorosQuery = Record<string, string | number>;
export type CorosCredentials = { email: string; passwordMd5: string; region: CorosRegion };
export type CorosSession = { accessToken: string; userId: string };
export type CorosTokenStore = {
  load(): Promise<CorosSession | null>;
  save(session: CorosSession): Promise<void>;
};
export type CorosReader = {
  get(path: string, query?: CorosQuery): Promise<unknown>;
  post(path: string, query?: CorosQuery): Promise<unknown>;
  /** POST with a JSON body, for the training calendar writes. */
  write(path: string, body: unknown): Promise<unknown>;
  userId(): Promise<string>;
};
export type CorosClientOptions = {
  credentials: CorosCredentials;
  tokens?: CorosTokenStore;
  fetch?: typeof globalThis.fetch;
  requestIntervalMs?: number;
  timeoutMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  /** Asked right before each calendar write leaves, after any sign-in: throwing cancels it. */
  beforeWrite?: () => Promise<void>;
};

type Envelope = { result?: unknown; data?: unknown };

function envelope(text: string): Envelope {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Envelope;
  } catch {
    /* Reported below without echoing the body. */
  }
  throw new CorosError('invalid_payload', 'COROS returned an unreadable response.');
}

export function createCorosClient(options: CorosClientOptions): CorosReader {
  const origin = COROS_REGIONS[options.credentials.region];
  if (
    !origin ||
    !options.credentials.email ||
    !/^[0-9a-f]{32}$/.test(options.credentials.passwordMd5)
  )
    throw new CorosError('invalid_configuration', 'COROS credentials are incomplete.');
  const fetcher = options.fetch ?? globalThis.fetch;
  const interval = options.requestIntervalMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const now = options.now ?? Date.now;
  const pause =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let session: CorosSession | null = null;
  let loaded = false;
  let lastRequest = Number.NEGATIVE_INFINITY;
  let queue = Promise.resolve();

  async function send(
    method: 'GET' | 'POST',
    path: string,
    query: CorosQuery | undefined,
    body: unknown,
    auth: CorosSession | null,
    beforeSend?: () => Promise<void>,
  ): Promise<Envelope> {
    if (!ALLOWED_PATHS.has(path))
      throw new CorosError('invalid_configuration', 'This COROS endpoint is not allowed.');
    const wait = interval - (now() - lastRequest);
    if (wait > 0) await pause(wait);
    await beforeSend?.();
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(query ?? {}))
      url.searchParams.set(key, String(value));
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      headers.accessToken = auth.accessToken;
      headers.yfheader = JSON.stringify({ userId: auth.userId });
    }
    lastRequest = now();
    let response: Response;
    try {
      response = await fetcher(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError')
        throw new CorosError('request_timeout', 'COROS did not answer in time.', true);
      throw new CorosError('request_failed', 'COROS could not be reached.', true);
    }
    if (response.status === 429)
      throw new CorosError(
        'rate_limited',
        'COROS rate limit reached. Sync will retry later.',
        true,
        60_000,
      );
    if (!response.ok)
      throw new CorosError(
        'upstream_error',
        `COROS answered with HTTP ${response.status}.`,
        response.status >= 500,
      );
    return envelope(await response.text());
  }

  async function login(): Promise<CorosSession> {
    const reply = await send(
      'POST',
      '/account/login',
      undefined,
      {
        account: options.credentials.email,
        accountType: 2,
        pwd: options.credentials.passwordMd5,
      },
      null,
    );
    const data = reply.data as { accessToken?: unknown; userId?: unknown } | undefined;
    if (reply.result !== '0000' || typeof data?.accessToken !== 'string' || !data.accessToken)
      throw new CorosError(
        'credentials_rejected',
        'COROS rejected the e-mail, password or region. Check them and reconnect.',
      );
    const userId =
      typeof data.userId === 'string' || typeof data.userId === 'number' ? String(data.userId) : '';
    if (!/^\d+$/.test(userId))
      throw new CorosError('invalid_payload', 'COROS did not return an account identifier.');
    session = { accessToken: data.accessToken, userId };
    await options.tokens?.save(session);
    return session;
  }

  async function current(): Promise<CorosSession> {
    if (!loaded) {
      session = (await options.tokens?.load()) ?? null;
      loaded = true;
    }
    return session ?? login();
  }

  function authorized(
    method: 'GET' | 'POST',
    path: string,
    query?: CorosQuery,
    body: unknown = method === 'POST' ? {} : undefined,
    beforeSend?: () => Promise<void>,
  ) {
    if (!ALLOWED_PATHS.has(path))
      return Promise.reject(
        new CorosError('invalid_configuration', 'This COROS endpoint is not allowed.'),
      );
    const operation = queue.then(async () => {
      let reply = await send(method, path, query, body, await current(), beforeSend);
      if (TOKEN_REJECTED.has(String(reply.result))) {
        reply = await send(method, path, query, body, await login(), beforeSend);
      }
      if (reply.result !== '0000')
        throw new CorosError(
          TOKEN_REJECTED.has(String(reply.result)) ? 'credentials_rejected' : 'upstream_error',
          `COROS refused the request (code ${String(reply.result).slice(0, 8)}).`,
        );
      return reply.data ?? null;
    });
    queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  return {
    get: (path, query) => authorized('GET', path, query),
    post: (path, query) => authorized('POST', path, query),
    write: (path, body) => authorized('POST', path, undefined, body, options.beforeWrite),
    userId: async () => (await current()).userId,
  };
}
