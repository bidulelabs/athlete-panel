import { createHash, randomBytes } from 'node:crypto';
import { CorosError } from './transport';
import type { ImportedHealthRecord } from './normalize';

/**
 * Client for the official COROS MCP server (OAuth 2.1 + Streamable HTTP), used for the
 * health data the Training Hub API does not expose: sleep, steps and stress.
 */
export const COROS_MCP_RESOURCE = 'https://mcp.coros.com/mcp';
const SCOPES = 'openid mcp.tools offline_access';

export type McpEndpoints = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
};
export type McpTokens = { accessToken: string; refreshToken: string | null; expiresAt: number };

function corosUrl(value: unknown): string {
  if (typeof value !== 'string')
    throw new CorosError('invalid_payload', 'COROS MCP metadata is incomplete.');
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    !(url.hostname === 'coros.com' || url.hostname.endsWith('.coros.com'))
  )
    throw new CorosError('invalid_payload', 'COROS MCP metadata points outside coros.com.');
  return url.toString();
}

async function call(fetcher: typeof fetch, url: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetcher(corosUrl(url), {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (error instanceof CorosError) throw error;
    throw new CorosError('request_failed', 'COROS MCP could not be reached.', true);
  }
  if (response.status === 401 || response.status === 400)
    throw new CorosError(
      'credentials_rejected',
      'COROS refused the sleep data authorization. Reconnect it.',
    );
  if (response.status === 429)
    throw new CorosError(
      'rate_limited',
      'COROS MCP rate limit reached. Sync will retry later.',
      true,
      60_000,
    );
  if (!response.ok)
    throw new CorosError(
      'upstream_error',
      `COROS MCP answered with HTTP ${response.status}.`,
      response.status >= 500,
    );
  return response;
}

async function jsonOf(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json().catch(() => null);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new CorosError('invalid_payload', 'COROS MCP returned an unreadable response.');
  return value as Record<string, unknown>;
}

export async function discoverEndpoints(fetcher: typeof fetch = fetch): Promise<McpEndpoints> {
  const resource = await jsonOf(
    await call(
      fetcher,
      new URL('/.well-known/oauth-protected-resource', COROS_MCP_RESOURCE).toString(),
    ),
  );
  const servers = resource.authorization_servers;
  const issuer = corosUrl(Array.isArray(servers) ? servers[0] : null);
  const metadata = await jsonOf(
    await call(fetcher, new URL('/.well-known/oauth-authorization-server', issuer).toString()),
  );
  return {
    authorizationEndpoint: corosUrl(metadata.authorization_endpoint),
    tokenEndpoint: corosUrl(metadata.token_endpoint),
    registrationEndpoint: corosUrl(metadata.registration_endpoint),
  };
}

/** RFC 7591 registration of this installation as a public client. */
export async function registerClient(
  endpoints: McpEndpoints,
  redirectUri: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const reply = await jsonOf(
    await call(fetcher, endpoints.registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Athlete Panel',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPES,
      }),
    }),
  );
  if (typeof reply.client_id !== 'string' || !reply.client_id)
    throw new CorosError('invalid_payload', 'COROS did not register the application.');
  return reply.client_id;
}

export function pkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizationUrl(
  endpoints: McpEndpoints,
  input: { clientId: string; redirectUri: string; state: string; challenge: string },
) {
  const url = new URL(endpoints.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: SCOPES,
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    resource: COROS_MCP_RESOURCE,
  }).toString();
  return url.toString();
}

async function tokenRequest(
  endpoints: McpEndpoints,
  form: Record<string, string>,
  fetcher: typeof fetch,
  now: number,
): Promise<McpTokens> {
  const reply = await jsonOf(
    await call(fetcher, endpoints.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ ...form, resource: COROS_MCP_RESOURCE }).toString(),
    }),
  );
  if (typeof reply.access_token !== 'string' || !reply.access_token)
    throw new CorosError('credentials_rejected', 'COROS did not grant access to sleep data.');
  const lifetime =
    typeof reply.expires_in === 'number' && reply.expires_in > 0 ? reply.expires_in : 3600;
  return {
    accessToken: reply.access_token,
    refreshToken: typeof reply.refresh_token === 'string' ? reply.refresh_token : null,
    expiresAt: now + lifetime * 1000,
  };
}

export function exchangeCode(
  endpoints: McpEndpoints,
  input: { clientId: string; code: string; redirectUri: string; verifier: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
) {
  return tokenRequest(
    endpoints,
    {
      grant_type: 'authorization_code',
      client_id: input.clientId,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    },
    fetcher,
    now,
  );
}

export function refreshTokens(
  endpoints: McpEndpoints,
  input: { clientId: string; refreshToken: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
) {
  return tokenRequest(
    endpoints,
    { grant_type: 'refresh_token', client_id: input.clientId, refresh_token: input.refreshToken },
    fetcher,
    now,
  );
}

/** JSON-RPC result from a plain JSON or a server-sent-events body. */
function rpcResult(text: string, id: number): unknown {
  const candidates = text.trimStart().startsWith('{')
    ? [text]
    : text
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
  for (const candidate of candidates) {
    let message: { id?: unknown; result?: unknown; error?: unknown };
    try {
      message = JSON.parse(candidate) as typeof message;
    } catch {
      continue;
    }
    if (message.id !== id) continue;
    if (message.error) throw new CorosError('upstream_error', 'COROS MCP refused a request.');
    return message.result;
  }
  throw new CorosError('invalid_payload', 'COROS MCP returned no result.');
}

/**
 * Runs one MCP tool and returns its text content. `beforeCall` is asked once the session is open,
 * right before the tool runs: throwing cancels it.
 */
export async function callTool(
  accessToken: string,
  name: string,
  args: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  beforeCall?: () => Promise<void>,
): Promise<string> {
  let sessionId: string | null = null;
  let id = 0;
  async function rpc(method: string, params: unknown, notification = false) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    const requestId = notification ? undefined : ++id;
    const response = await call(fetcher, COROS_MCP_RESOURCE, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method,
        params,
        ...(notification ? {} : { id: requestId }),
      }),
    });
    sessionId = response.headers.get('mcp-session-id') ?? sessionId;
    const text = await response.text();
    return notification ? null : rpcResult(text, requestId!);
  }
  await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'athlete-panel', version: '1' },
  });
  await rpc('notifications/initialized', {}, true);
  await beforeCall?.();
  const result = (await rpc('tools/call', { name, arguments: args })) as {
    content?: { type?: string; text?: string }[];
    isError?: boolean;
  } | null;
  if (result?.isError)
    throw new CorosError('upstream_error', `COROS MCP could not run ${name}.`, true);
  const text = (result?.content ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
  // Some clients wrap the text in a JSON string literal.
  return text.startsWith('"') ? (JSON.parse(text) as string) : text;
}

/** "7h 30min", "31 min" or "1h 0min" to seconds. */
export function durationSeconds(value: string): number | null {
  const match = /^\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*min)?\s*$/.exec(value);
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  return (Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)) * 60;
}

function record(
  metric: ImportedHealthRecord['metric'],
  localDate: string,
  value: number | null,
  accountId: string,
): ImportedHealthRecord[] {
  if (value === null || !Number.isFinite(value) || value < 0) return [];
  return [
    {
      provider: 'coros',
      externalId: `coros:${metric}:${localDate}`,
      metric,
      localDate,
      measuredAt: null,
      value,
      provenance: { sourceAccountId: accountId, source: 'mcp' },
    },
  ];
}

function blocks(text: string, header: RegExp) {
  const result: { date: string; body: string }[] = [];
  const lines = text.split(/\r?\n/);
  let current: { date: string; body: string } | null = null;
  for (const line of lines) {
    const match = header.exec(line.trim());
    if (match) {
      const raw = match[1]!.replaceAll('-', '');
      current = { date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`, body: '' };
      result.push(current);
    } else if (current) current.body += `${line}\n`;
  }
  return result;
}

/** `queryDailyHealthData`: steps, average stress and sleep phases per wake-up day. */
export function parseDailyHealth(text: string, accountId: string): ImportedHealthRecord[] {
  return blocks(text, /^---\s*(\d{8})\s*---$/).flatMap(({ date, body }) => {
    const steps = /Steps:\s*([\d,]+)/.exec(body)?.[1];
    // COROS has written both "Stress: Avg 31" and "Average Stress: 31".
    const stress = /(?:Average Stress:|Stress:\s*Avg)\s*(\d+)/.exec(body)?.[1];
    const phase = (label: string) => {
      const match = new RegExp(`${label}:\\s*([^|\\n]+)`).exec(
        body.split('Sleep Summary:')[1] ?? '',
      );
      return match ? durationSeconds(match[1]!) : null;
    };
    return [
      ...record('steps', date, steps ? Number(steps.replaceAll(',', '')) : null, accountId),
      ...record('stress', date, stress ? Number(stress) : null, accountId),
      ...record('sleepDeepSeconds', date, phase('Deep'), accountId),
      ...record('sleepLightSeconds', date, phase('Light'), accountId),
      ...record('sleepRemSeconds', date, phase('REM'), accountId),
      ...record('sleepAwakeSeconds', date, phase('Awake'), accountId),
    ];
  });
}

/** `querySleepOverview`: sleep score and time asleep per wake-up day. */
export function parseSleepOverview(text: string, accountId: string): ImportedHealthRecord[] {
  return blocks(text, /^(\d{4}-\d{2}-\d{2})$/).flatMap(({ date, body }) => {
    const score = /Sleep Score:\s*(\d+)/.exec(body)?.[1];
    const asleep = /Main Sleep \(asleep\):\s*([^\n]+)/.exec(body)?.[1];
    return [
      ...record('sleepScore', date, score ? Number(score) : null, accountId),
      ...record('sleepDurationSeconds', date, asleep ? durationSeconds(asleep) : null, accountId),
    ];
  });
}

const number = (text: string, pattern: RegExp) => {
  const match = pattern.exec(text)?.[1];
  return match === undefined ? null : Number(match);
};

/** `queryEvoLab`, section `overview`: today's VO2max and threshold pace. */
export function parseFitness(text: string, today: string, accountId: string) {
  const pace = /Threshold Pace:\s*(\d+):(\d{2})\s*\/km/.exec(text);
  return [
    ...record('vo2max', today, number(text, /VO2max:\s*(\d+(?:\.\d+)?)/), accountId),
    ...record(
      'thresholdPaceSecondsPerKilometer',
      today,
      pace ? Number(pace[1]) * 60 + Number(pace[2]) : null,
      accountId,
    ),
  ];
}

/** `queryEvoLab`, section `recovery`: today's recovery percentage. */
export function parseRecovery(text: string, today: string, accountId: string) {
  return record(
    'recoveryPercent',
    today,
    number(text, /Recovery:\s*(\d+(?:\.\d+)?)\s*%/),
    accountId,
  );
}

/** `queryEvoLab`, section `trainingLoad`: short and long-term load and their ratio per day. */
export function parseTrainingLoad(text: string, accountId: string): ImportedHealthRecord[] {
  return blocks(text, /^(\d{4}-\d{2}-\d{2})$/).flatMap(({ date, body }) => {
    const ratio = number(body, /Load Ratio:\s*(\d+(?:\.\d+)?)/);
    return [
      ...record(
        'trainingLoadAcute',
        date,
        number(body, /Short-Term Load:\s*(\d+(?:\.\d+)?)/),
        accountId,
      ),
      ...record(
        'trainingLoadChronic',
        date,
        number(body, /Long-Term Load:\s*(\d+(?:\.\d+)?)/),
        accountId,
      ),
      ...record(
        'trainingLoadRatioPercent',
        date,
        ratio === null ? null : Math.round(ratio * 100),
        accountId,
      ),
    ];
  });
}

const NO_DATA = /^no\b.*\b(data|found)\b/i;

/**
 * What marks each reply as one this app reads, even on a day without values: its labels. A date
 * heading alone proves nothing, since it survives a change of wording below it.
 */
export const MCP_MARKERS = {
  sleepOverview: /Sleep Score:|Main Sleep\b.*:|Naps Total\b.*:|not available yet/,
  dailyHealth: /Steps:|Average Stress:|Stress:\s*Avg|Sleep Summary:/,
  fitness: /VO2max:|Threshold Pace:/,
  recovery: /Recovery:/,
  trainingLoad: /Short-Term Load:|Long-Term Load:|Load Ratio:/,
} as const;

/**
 * The MCP answers in prose: a reply that is neither in the shape this app reads nor a "no data"
 * notice means COROS changed its wording, and must fail the import instead of passing as empty.
 */
export function readMcpReply<T>(text: string, records: T[], marker: RegExp, what: string): T[] {
  const reply = text.trim();
  if (records.length || !reply || NO_DATA.test(reply) || marker.test(reply)) return records;
  throw new CorosError('invalid_payload', `COROS MCP returned ${what} this app cannot read.`);
}
