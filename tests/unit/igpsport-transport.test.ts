import { describe, expect, it, vi } from 'vitest';
import {
  MAX_RIDE_ATTEMPTS,
  nextCursor,
  parseDownloadUrl,
  parseFitUrl,
  parseRideList,
  parseSyncCursor,
  rideDay,
  rideFitLink,
  rideId,
  rideLabel,
  RIDE_PAGE_SIZE,
} from '../../plugins/igpsport/sync';
import {
  allowedPaths,
  createIgpsportClient,
  IGPSPORT_API_ORIGIN,
  IGPSPORT_APP_ID,
  IgpsportError,
  igpsportData,
} from '../../plugins/igpsport/transport';
import {
  igpsportEnvelope,
  igpsportLogin,
  igpsportRideList,
  igpsportRideRow,
} from '../fixtures/igpsport';

const account = 'rider@example.test';
const password = 'synthetic-password-never-real';
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** Records every request so a test can assert what left the server, headers included. */
function recorder(responses: ((url: URL, init: RequestInit) => Response)[]) {
  const calls: { url: URL; init: RequestInit }[] = [];
  let index = 0;
  const fetch = vi.fn(async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = input instanceof URL ? input : new URL(String(input));
    calls.push({ url, init });
    const next = responses[Math.min(index++, responses.length - 1)];
    if (!next) throw new Error(`No synthetic response for ${url.pathname}`);
    return next(url, init);
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

const client = (
  responses: ((url: URL, init: RequestInit) => Response)[],
  overrides: Partial<Parameters<typeof createIgpsportClient>[0]> = {},
) => {
  const { calls, fetch } = recorder(responses);
  return {
    calls,
    api: createIgpsportClient({
      credentials: { account, password },
      fetch,
      requestIntervalMs: 0,
      ...overrides,
    }),
  };
};

describe('the iGPSPORT account login', () => {
  it('posts the published app id with the account and reads the bearer token', async () => {
    const { api, calls } = client([() => json(igpsportLogin('synthetic-access-token-0123456789'))]);
    const session = await api.signIn(password);
    expect(session.accessToken).toBe('synthetic-access-token-0123456789');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.toString()).toBe(`${IGPSPORT_API_ORIGIN}/service/auth/account/login`);
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      appId: IGPSPORT_APP_ID,
      username: account,
      password,
    });
  });

  it('signs in again for the next call once the token is about to expire', async () => {
    const minted = [
      () =>
        json(igpsportEnvelope({ access_token: 'first-synthetic-token-00000', expires_in: 120 })),
      () => json(igpsportRideList([igpsportRideRow(1)])),
      () =>
        json(igpsportEnvelope({ access_token: 'second-synthetic-token-0000', expires_in: 120 })),
      () => json(igpsportRideList([igpsportRideRow(2)])),
    ];
    let clock = 1_000_000;
    const { api, calls } = client(minted, { now: () => clock });
    await api.listRides(1, RIDE_PAGE_SIZE);
    expect(calls[1]?.init.headers).toMatchObject({
      Authorization: 'Bearer first-synthetic-token-00000',
    });
    clock += 119_000;
    await api.listRides(1, RIDE_PAGE_SIZE);
    expect(calls).toHaveLength(4);
    expect(calls[3]?.init.headers).toMatchObject({
      Authorization: 'Bearer second-synthetic-token-0000',
    });
  });

  it('reads 400 as a refused sign-in only on the login route', async () => {
    const refused = client([() => json({ message: 'bad credentials' }, 400)]);
    await expect(refused.api.signIn(password)).rejects.toMatchObject({
      code: 'credentials_rejected',
      status: 400,
    });
    // An authenticated call answering 400 is a request this plugin got wrong or an
    // endpoint that moved, not a password to enter again.
    const listed = client([
      () => json(igpsportLogin('synthetic-access-token-0123456789')),
      () => json({ message: 'bad request' }, 400),
    ]);
    await expect(listed.api.listRides(1, RIDE_PAGE_SIZE)).rejects.toMatchObject({
      code: 'upstream_error',
      status: 400,
    });
    // One sign-in, then the failing call: no extra attempt against the account.
    expect(listed.calls).toHaveLength(2);
  });

  it('renews once when the provider rejects a token it previously issued', async () => {
    const answers = [
      () => json(igpsportLogin('first-synthetic-token-00000')),
      () => json({ code: 401, message: 'token expired' }),
      () => json(igpsportLogin('second-synthetic-token-0000')),
      () => json(igpsportRideList([igpsportRideRow(5)])),
    ];
    const { api, calls } = client(answers);
    await expect(api.listRides(1, RIDE_PAGE_SIZE)).resolves.toBeDefined();
    expect(calls).toHaveLength(4);
  });

  it('stops with a legible error and no secret when there is no password to use', async () => {
    const { api } = client([() => json(igpsportLogin())], {
      credentials: { account, password: null },
    });
    await expect(api.listRides(1, RIDE_PAGE_SIZE)).rejects.toMatchObject({
      code: 'credentials_missing',
    });
  });

  it('keeps the password and the token out of every error it raises', async () => {
    const failures: [number | 'envelope', string][] = [
      [401, 'credentials_rejected'],
      [403, 'forbidden'],
      [429, 'rate_limited'],
      [503, 'upstream_error'],
      ['envelope', 'credentials_rejected'],
    ];
    for (const [status, code] of failures) {
      const { api } = client([
        () =>
          status === 'envelope'
            ? json({ code: 10_002, message: `password ${password} rejected` })
            : json({ message: `token leaked ${password}` }, status),
      ]);
      const error = await api.signIn(password).catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(IgpsportError);
      expect(error).toMatchObject({ code });
      expect(JSON.stringify(error)).not.toContain(password);
      expect((error as Error).message).not.toContain(password);
    }
  });
});

describe('the endpoint allowlist', () => {
  it('admits exactly the four paths this plugin calls', () => {
    for (const path of [
      '/service/auth/account/login',
      '/service/web-gateway/web-analyze/activity/queryMyActivity',
      '/service/web-gateway/web-analyze/activity/queryActivityDetail/7781',
      '/service/web-gateway/web-analyze/activity/getDownloadUrl/7781',
    ])
      expect(allowedPaths.test(path)).toBe(true);
    for (const path of [
      '/service/auth/account/register',
      '/service/web-gateway/web-analyze/activity/queryMyActivity/extra',
      '/service/web-gateway/web-analyze/activity/deleteActivity/7781',
      '/service/web-gateway/web-analyze/activity/queryActivityDetail/0',
      '/service/web-gateway/web-analyze/activity/queryActivityDetail/../../admin',
      '/connect/token',
      '/Activity/ActivityList',
    ])
      expect(allowedPaths.test(path)).toBe(false);
  });

  it('spaces requests by the configured interval', async () => {
    const waits: number[] = [];
    const { api } = client([() => json(igpsportLogin()), () => json(igpsportRideList([]))], {
      requestIntervalMs: 800,
      now: () => 5_000_000,
      sleep: async (milliseconds) => {
        waits.push(milliseconds);
      },
    });
    await api.listRides(1, RIDE_PAGE_SIZE);
    expect(waits).toEqual([800]);
  });
});

describe('the ride list', () => {
  it('reads the rows the gateway returns', () => {
    const page = parseRideList(
      igpsportRideList([igpsportRideRow(7781), igpsportRideRow(7782)], 41),
    );
    expect(page).toEqual({
      total: 41,
      rides: [
        { rideId: '7781', title: 'Synthetic ride 7781', startedOn: '2026-10-24' },
        { rideId: '7782', title: 'Synthetic ride 7782', startedOn: '2026-10-24' },
      ],
    });
    expect(parseRideList(igpsportRideList([]))).toEqual({ rides: [], total: 0 });
  });

  it('asks for the documented page parameters', async () => {
    const { api, calls } = client([
      () => json(igpsportLogin()),
      () => json(igpsportRideList([igpsportRideRow(1)])),
    ]);
    await api.listRides(3, RIDE_PAGE_SIZE);
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({
      pageNo: '3',
      pageSize: '20',
      sort: '1',
      reqType: '0',
    });
  });

  it('reports a changed shape instead of silently importing nothing', () => {
    expect(() => parseRideList(igpsportEnvelope({ item: [] }))).toThrow(/unexpected ride list/);
    expect(() => parseRideList(igpsportEnvelope(null, 40_001))).toThrow(/refused to list/);
    expect(() => parseRideList({})).toThrow(/returned no data/);
    expect(() =>
      parseRideList(igpsportRideList([{ ...igpsportRideRow(1), rideId: 'abc' } as never])),
    ).toThrow(/no usable id/);
  });

  it('accepts only a positive whole provider id', () => {
    expect(rideId(7781)).toBe('7781');
    expect(rideId(' 7781 ')).toBe('7781');
    for (const value of [0, -3, 1.5, '07781', 'abc', null, undefined, {}])
      expect(rideId(value)).toBeNull();
  });

  it('names a ride for the owner without leaning on the id alone', () => {
    expect(rideLabel({ rideId: '7781', title: 'Col ride', startedOn: '2026-10-24' })).toBe(
      'Col ride · 2026-10-24 (ride 7781)',
    );
    expect(rideLabel({ rideId: '7781', title: null, startedOn: null })).toBe('Ride 7781');
    expect(rideDay('2026-10-24 08:00:00')).toBe('2026-10-24');
    expect(rideDay('2026-10-24T08:00:00Z')).toBe('2026-10-24');
    for (const value of ['24/10/2026', 1_761_292_800, null, '2026-13-40'])
      expect(rideDay(value)).toBeNull();
  });
});

describe('the original file link', () => {
  it('prefers the link on the ride detail and falls back to the download endpoint', async () => {
    const detail = vi.fn(async () =>
      igpsportEnvelope({ rideId: 7781, fitUrl: 'https://fit.igpsport.com/a.fit' }),
    );
    const downloadLink = vi.fn(async () =>
      igpsportEnvelope({ url: 'https://fit.igpsport.com/b.fit' }),
    );
    await expect(rideFitLink({ rideDetail: detail, downloadLink }, '7781')).resolves.toBe(
      'https://fit.igpsport.com/a.fit',
    );
    expect(downloadLink).not.toHaveBeenCalled();

    const withoutLink = vi.fn(async () => igpsportEnvelope({ rideId: 7781 }));
    await expect(rideFitLink({ rideDetail: withoutLink, downloadLink }, '7781')).resolves.toBe(
      'https://fit.igpsport.com/b.fit',
    );
  });

  it('falls back when the detail endpoint fails in a way retrying will not fix', async () => {
    const broken = vi.fn(async () => {
      throw new IgpsportError('upstream_error', 'iGPSPORT could not complete this request.', 404);
    });
    const downloadLink = vi.fn(async () => igpsportEnvelope('https://fit.igpsport.com/c.fit'));
    await expect(rideFitLink({ rideDetail: broken, downloadLink }, '7781')).resolves.toBe(
      'https://fit.igpsport.com/c.fit',
    );
    const rateLimited = vi.fn(async () => {
      throw new IgpsportError('rate_limited', 'iGPSPORT rate limit reached.', 429, 60_000, true);
    });
    await expect(
      rideFitLink({ rideDetail: rateLimited, downloadLink }, '7781'),
    ).rejects.toMatchObject({
      code: 'rate_limited',
    });
  });

  it('does not ask the second endpoint after a refused credential or a denied request', async () => {
    const downloadLink = vi.fn(async () => igpsportEnvelope('https://fit.igpsport.com/c.fit'));
    for (const code of ['credentials_rejected', 'forbidden', 'aborted'] as const) {
      const refused = vi.fn(async () => {
        throw new IgpsportError(code, 'iGPSPORT refused this request.');
      });
      await expect(
        rideFitLink({ rideDetail: refused, downloadLink }, '7781'),
      ).rejects.toMatchObject({ code });
    }
    expect(downloadLink).not.toHaveBeenCalled();
  });

  it('reads the link bare or wrapped, and refuses an answer without one', () => {
    expect(parseDownloadUrl(igpsportEnvelope('https://fit.igpsport.com/a.fit'))).toBe(
      'https://fit.igpsport.com/a.fit',
    );
    expect(
      parseDownloadUrl(igpsportEnvelope({ downloadUrl: ' https://fit.igpsport.com/a.fit ' })),
    ).toBe('https://fit.igpsport.com/a.fit');
    expect(parseFitUrl(igpsportEnvelope({ fitUrl: '' }))).toBeNull();
    expect(() => parseDownloadUrl(igpsportEnvelope({}))).toThrow(/no ride file link/);
    expect(() => parseDownloadUrl(igpsportEnvelope(null, 1))).toThrow(/refused to share/);
  });
});

describe('the original file download', () => {
  const fit = new Uint8Array([1, 2, 3, 4]);
  const file = () =>
    new Response(fit, { status: 200, headers: { 'content-type': 'application/octet-stream' } });

  it('fetches the provider-named file with no credential attached', async () => {
    const { api, calls } = client([file]);
    await expect(api.downloadFit('https://download.igpsport.com/rides/a.fit')).resolves.toEqual(
      Buffer.from(fit),
    );
    expect(calls[0]?.init.headers).toEqual({ Accept: 'application/octet-stream' });
    expect(JSON.stringify(calls[0]?.init.headers)).not.toContain('Bearer');
  });

  it('refuses a link that leaves the hosts the plugin trusts', async () => {
    const { api, calls } = client([file]);
    for (const href of [
      'https://files.example.test/a.fit',
      'http://download.igpsport.com/a.fit',
      'https://user:secret@download.igpsport.com/a.fit',
      'https://evil-igpsport.com.attacker.test/a.fit',
      'not-a-url',
    ])
      await expect(api.downloadFit(href)).rejects.toMatchObject({
        code: expect.stringMatching(/download_host_rejected|invalid_payload/),
      });
    expect(calls).toHaveLength(0);
  });

  it('refuses a redirect rather than following it off the allowed hosts', async () => {
    const { api } = client([
      () =>
        new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/a.fit' } }),
    ]);
    await expect(api.downloadFit('https://download.igpsport.com/a.fit')).rejects.toMatchObject({
      code: 'download_host_rejected',
    });
  });

  it('keeps the file host from speaking for the account', async () => {
    // No credential is sent here, so an expired or withdrawn link answers about the
    // link. Reading it as a refused password would pause the whole account.
    for (const status of [400, 401, 403]) {
      const { api } = client([() => json({ message: 'AccessDenied' }, status)]);
      await expect(api.downloadFit('https://download.igpsport.com/a.fit')).rejects.toMatchObject({
        code: 'upstream_error',
        status,
        retryable: false,
      });
    }
  });

  it('stops reading a body larger than the import limit', async () => {
    const oversized = () =>
      new Response(new Uint8Array(1024), {
        status: 200,
        headers: { 'content-length': String(64 * 1024 * 1024) },
      });
    const { api } = client([oversized]);
    await expect(api.downloadFit('https://download.igpsport.com/a.fit')).rejects.toMatchObject({
      code: 'download_too_large',
    });
    const { api: empty } = client([() => new Response(new Uint8Array(0), { status: 200 })]);
    await expect(empty.downloadFit('https://download.igpsport.com/a.fit')).rejects.toMatchObject({
      code: 'invalid_payload',
    });
  });
});

describe('the resumable cursor', () => {
  it('advances only over pages whose rides were all attempted', () => {
    expect(nextCursor({ page: 3, mode: 'history' }, 2, false)).toEqual({
      page: 5,
      mode: 'history',
    });
    // A run stopped by the ride budget starts again on the page it stopped in.
    expect(nextCursor({ page: 3, mode: 'history' }, 0, false)).toEqual({
      page: 3,
      mode: 'history',
    });
    // The end of the history switches to watching the newest page.
    expect(nextCursor({ page: 9, mode: 'history' }, 4, true)).toEqual({ page: 1, mode: 'recent' });
  });

  it('reads a stored cursor and repairs an unusable one', () => {
    expect(parseSyncCursor({ page: 4, mode: 'recent' })).toEqual({ page: 4, mode: 'recent' });
    for (const value of [undefined, null, { page: 0 }, { page: 2, mode: 'everything' }, 'x'])
      expect(parseSyncCursor(value)).toEqual({ page: 1, mode: 'history' });
  });

  it('bounds the attempts spent on one ride', () => {
    expect(MAX_RIDE_ATTEMPTS).toBeGreaterThan(1);
    expect(MAX_RIDE_ATTEMPTS).toBeLessThanOrEqual(5);
  });
});

describe('the gateway envelope', () => {
  it('raises the caller’s own error for a non-zero code and never the provider text', () => {
    const refusal = new IgpsportError('upstream_error', 'iGPSPORT refused to list the rides.');
    expect(igpsportData(igpsportEnvelope({ rows: [] }), refusal)).toEqual({ rows: [] });
    expect(igpsportData({ Code: 0, Data: { rows: [] } }, refusal)).toEqual({ rows: [] });
    expect(() =>
      igpsportData({ code: 500, message: 'internal detail', data: {} }, refusal),
    ).toThrow(refusal);
  });
});
