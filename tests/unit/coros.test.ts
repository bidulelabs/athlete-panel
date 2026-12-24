import { Encoder, Profile } from '@garmin/fitsdk';
import { describe, expect, it, vi } from 'vitest';
import { activitySchema, healthRecordSchema } from '@athlete-panel/contracts';
import { parseFitActivity } from '../../plugins/coros/fit';
import {
  authorizationUrl,
  callTool,
  durationSeconds,
  parseDailyHealth,
  parseFitness,
  parseRecovery,
  parseSleepOverview,
  parseTrainingLoad,
  pkcePair,
} from '../../plugins/coros/mcp';
import {
  compactDay,
  corosSport,
  normalizeActivity,
  normalizeAnalyseDay,
} from '../../plugins/coros/normalize';
import { corosHeartRate, thresholdZones } from '../../plugins/coros/profile-sync';
import { uniqueHealth } from '../../plugins/coros/service';
import { CorosError, createCorosClient, passwordDigest } from '../../plugins/coros/transport';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const credentials = {
  email: 'athlete@example.test',
  passwordMd5: passwordDigest('synthetic'),
  region: 'eu' as const,
};
const noWait = { requestIntervalMs: 0, sleep: async () => undefined };

describe('COROS Training Hub transport', () => {
  it('logs in once, sends the token headers and returns data', async () => {
    const fetch = vi.fn(async (url: URL | string, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/account/login') {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          accountType: 2,
          pwd: credentials.passwordMd5,
        });
        return json({ result: '0000', data: { accessToken: 'token-1', userId: '123' } });
      }
      const headers = init?.headers as Record<string, string>;
      expect(headers.accessToken).toBe('token-1');
      expect(JSON.parse(headers.yfheader!)).toEqual({ userId: '123' });
      return json({ result: '0000', data: { dataList: [] } });
    });
    const client = createCorosClient({
      credentials,
      fetch: fetch as typeof globalThis.fetch,
      ...noWait,
    });
    await expect(client.get('/activity/query', { pageNumber: 1 })).resolves.toEqual({
      dataList: [],
    });
    await client.get('/activity/query', { pageNumber: 2 });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(String(fetch.mock.calls[0]![0])).toContain('teameuapi.coros.com');
  });

  it('asks again before a write repeated after signing in', async () => {
    const paths: string[] = [];
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const { pathname } = new URL(String(input));
      paths.push(pathname);
      return json(
        pathname === '/account/login'
          ? { result: '0000', data: { accessToken: 'fresh', userId: '9' } }
          : { result: '1019' },
      );
    });
    const beforeWrite = vi
      .fn(async () => undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Paused meanwhile'));
    const client = createCorosClient({
      credentials,
      fetch: fetch as typeof globalThis.fetch,
      requestIntervalMs: 0,
      tokens: { load: async () => ({ accessToken: 'stale', userId: '9' }), save: vi.fn() },
      beforeWrite,
    });
    await expect(client.write('/training/schedule/update', {})).rejects.toThrow(/Paused/);
    expect(paths).toEqual(['/training/schedule/update', '/account/login']);
  });

  it('logs in again once when the stored token is rejected', async () => {
    let queries = 0;
    const fetch = vi.fn(async (url: URL | string) => {
      if (new URL(String(url)).pathname === '/account/login')
        return json({ result: '0000', data: { accessToken: 'fresh', userId: 9 } });
      queries++;
      return json(queries === 1 ? { result: '1019' } : { result: '0000', data: { dayList: [] } });
    });
    const save = vi.fn();
    const client = createCorosClient({
      credentials,
      fetch: fetch as typeof globalThis.fetch,
      tokens: { load: async () => ({ accessToken: 'stale', userId: '9' }), save },
      ...noWait,
    });
    await expect(client.get('/analyse/query', {})).resolves.toEqual({ dayList: [] });
    expect(save).toHaveBeenCalledWith({ accessToken: 'fresh', userId: '9' });
  });

  it('reports rejected credentials and rate limits as typed errors', async () => {
    const rejected = createCorosClient({
      credentials,
      fetch: (async () => json({ result: '1030', message: 'wrong' })) as typeof globalThis.fetch,
      ...noWait,
    });
    await expect(rejected.userId()).rejects.toMatchObject({ code: 'credentials_rejected' });
    const limited = createCorosClient({
      credentials,
      fetch: (async () => json({}, 429)) as typeof globalThis.fetch,
      ...noWait,
    });
    await expect(limited.userId()).rejects.toMatchObject({ code: 'rate_limited', retryable: true });
  });

  it('refuses endpoints outside the allowed list', async () => {
    const client = createCorosClient({ credentials, fetch: vi.fn() as never, ...noWait });
    await expect(client.get('/account/delete', {})).rejects.toBeInstanceOf(CorosError);
  });
});

describe('COROS normalization', () => {
  it('maps an activity summary to a valid activity', () => {
    const activity = normalizeActivity(
      {
        labelId: '470000000000000001',
        sportType: 102,
        date: 20260310,
        startTime: 1773130800,
        startTimezone: 4,
        totalTime: 4000,
        workoutTime: 3900,
        distance: 12500.5,
        ascent: 640,
        descent: 610,
        avgHr: 151,
        name: 'Synthetic trail',
      },
      '123',
    );
    expect(activity).toMatchObject({
      provider: 'coros',
      externalId: 'coros:1773130800',
      sport: 'running',
      sportSubgroup: 'trail_running',
      startedAt: '2026-03-10T09:20:00+01:00',
      localDate: '2026-03-10',
      durationSeconds: 3900,
      elevationLossMeters: 610,
    });
    expect(() =>
      activitySchema.parse({ ...activity, id: crypto.randomUUID(), revision: 1 }),
    ).not.toThrow();
  });

  it('keeps unknown sports unresolved and drops untrustworthy rows', () => {
    expect(corosSport(99999)).toMatchObject({ sport: 'other', sportResolution: 'unresolved' });
    expect(normalizeActivity({ sportType: 100, date: 20260310 }, '1')).toBeNull();
    expect(compactDay('2026-03-10')).toBe('20260310');
  });

  it('maps resting heart rate and HRV days', () => {
    const records = normalizeAnalyseDay({ happenDay: 20260310, rhr: 44, avgSleepHrv: 61 }, '1');
    expect(records.map((record) => [record.metric, record.value])).toEqual([
      ['restingHeartRateBpm', 44],
      ['hrvMilliseconds', 61],
    ]);
    for (const record of records)
      expect(() =>
        healthRecordSchema.parse({ ...record, id: crypto.randomUUID(), revision: 1 }),
      ).not.toThrow();
  });

  it('maps fitness and training load days', () => {
    const records = normalizeAnalyseDay(
      {
        happenDay: 20260310,
        vo2max: 62,
        lthr: 172,
        ltsp: 228,
        ati: 123,
        cti: 139,
        trainingLoadRatio: 0.88,
      },
      '1',
    );
    expect(records.map((record) => [record.metric, record.value])).toEqual([
      ['vo2max', 62],
      ['thresholdHeartRateBpm', 172],
      ['thresholdPaceSecondsPerKilometer', 228],
      ['trainingLoadAcute', 123],
      ['trainingLoadChronic', 139],
      ['trainingLoadRatioPercent', 88],
    ]);
  });
});

describe('COROS MCP fitness parsers', () => {
  it('reads VO2max, threshold pace, recovery and daily load', () => {
    const fitness = parseFitness(
      'Fitness Assessment Overview\n====\n\nVO2max: 62\nRunning Level: 94\nThreshold Pace: 3:48 /km\n5 km Prediction: 18:07',
      '2026-12-16',
      '1',
    );
    expect(fitness.map((record) => [record.metric, record.localDate, record.value])).toEqual([
      ['vo2max', '2026-12-16', 62],
      ['thresholdPaceSecondsPerKilometer', '2026-12-16', 228],
    ]);
    const recovery = parseRecovery('Recovery: 94%\nLevel: Fresh', '2026-12-16', '1');
    expect(recovery.map((record) => record.value)).toEqual([94]);
    const load = parseTrainingLoad(
      'Training Load Assessment\n====\n\n2026-12-16\nComment: Maintaining\nShort-Term Load: 123\nLong-Term Load: 139\nLoad Ratio: 0.88\n\n2026-12-15\nShort-Term Load: 126\nLong-Term Load: 140\nLoad Ratio: 0.90',
      '1',
    );
    expect(load.map((record) => [record.localDate, record.metric, record.value])).toEqual([
      ['2026-12-16', 'trainingLoadAcute', 123],
      ['2026-12-16', 'trainingLoadChronic', 139],
      ['2026-12-16', 'trainingLoadRatioPercent', 88],
      ['2026-12-15', 'trainingLoadAcute', 126],
      ['2026-12-15', 'trainingLoadChronic', 140],
      ['2026-12-15', 'trainingLoadRatioPercent', 90],
    ]);
    for (const record of [...fitness, ...recovery, ...load])
      expect(() =>
        healthRecordSchema.parse({ ...record, id: crypto.randomUUID(), revision: 1 }),
      ).not.toThrow();
  });
});

describe('COROS MCP text parsers', () => {
  const overview = `Sleep Overview
================

2026-03-09
Sleep Score: 81
Daily Sleep: 6h 50min (incl. naps)
Main Sleep (asleep): 6h 40min
Main Sleep Period (incl. awake): 7h 5min
Deep Sleep Ratio: 20%
Awake Time: 25 min
Main Sleep Window: 2026-03-08 23:10 - 2026-03-09 06:15
Naps Total: 10 min

2026-03-10
Sleep Score: 74
Main Sleep (asleep): 7h 0min
`;
  const daily = `Daily Health Data — Last 2 days | Resting HR: 45 bpm | HRV Baseline: 50 ms

--- 20260310 ---
Steps: 12,345 | Calories: 1,200 kcal | Exercise: 0h 50min | Floors: 9
Stress: Avg 31
Sleep Summary:
  Total: 7h 25min | Deep: 1h 20min | Light: 4h 10min | REM: 1h 30min | Awake: 25 min
  Sleep HR: Avg 50 bpm | Min 42 bpm | Max 80 bpm

--- 20260309 ---
Steps: 8,000 | Calories: 900 kcal
`;

  it('parses durations', () => {
    expect(durationSeconds('7h 30min')).toBe(27000);
    expect(durationSeconds('31 min')).toBe(1860);
    expect(durationSeconds('1h 0min')).toBe(3600);
    expect(durationSeconds('unknown')).toBeNull();
  });

  it('reads sleep score and time asleep per wake-up day', () => {
    const records = parseSleepOverview(overview, '1');
    expect(records.map((r) => [r.localDate, r.metric, r.value])).toEqual([
      ['2026-03-09', 'sleepScore', 81],
      ['2026-03-09', 'sleepDurationSeconds', 24000],
      ['2026-03-10', 'sleepScore', 74],
      ['2026-03-10', 'sleepDurationSeconds', 25200],
    ]);
  });

  it('reads steps, stress and sleep phases', () => {
    const records = parseDailyHealth(daily, '1');
    const day = Object.fromEntries(
      records.filter((r) => r.localDate === '2026-03-10').map((r) => [r.metric, r.value]),
    );
    expect(day).toEqual({
      steps: 12345,
      stress: 31,
      sleepDeepSeconds: 4800,
      sleepLightSeconds: 15000,
      sleepRemSeconds: 5400,
      sleepAwakeSeconds: 1500,
    });
    expect(records.filter((r) => r.localDate === '2026-03-09').map((r) => r.metric)).toEqual([
      'steps',
    ]);
    for (const record of records)
      expect(() =>
        healthRecordSchema.parse({ ...record, id: crypto.randomUUID(), revision: 1 }),
      ).not.toThrow();
  });

  it('builds a PKCE authorization URL bound to the MCP resource', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).not.toBe(challenge);
    const url = new URL(
      authorizationUrl(
        {
          authorizationEndpoint: 'https://mcpeu.coros.com/oauth2/authorize',
          tokenEndpoint: 'https://mcpeu.coros.com/oauth2/token',
          registrationEndpoint: 'https://mcpeu.coros.com/connect/register',
        },
        {
          clientId: 'client',
          redirectUri: 'https://panel.example.test/api/coros/oauth',
          state: 's',
          challenge,
        },
      ),
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('resource')).toBe('https://mcp.coros.com/mcp');
  });

  it('calls a tool over server-sent events and keeps the session id', async () => {
    const sessions: (string | undefined)[] = [];
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
      sessions.push((init?.headers as Record<string, string>)['Mcp-Session-Id']);
      if (body.id === undefined) return new Response(null, { status: 202 });
      const result =
        body.method === 'tools/call'
          ? { content: [{ type: 'text', text: 'Sleep Score: 80' }] }
          : { protocolVersion: '2025-06-18' };
      return new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`,
        {
          headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'session-1' },
        },
      );
    });
    await expect(
      callTool('token', 'querySleepOverview', { days: 7 }, fetch as typeof globalThis.fetch),
    ).resolves.toBe('Sleep Score: 80');
    expect(sessions).toEqual([undefined, 'session-1', 'session-1']);
  });
});

describe('COROS FIT import', () => {
  type Message = Parameters<Encoder['onMesg']>[1];
  function fit(sessions: object[], offsetSeconds = 3600, start = new Date('2026-03-10T08:00:00Z')) {
    const encoder = new Encoder();
    encoder.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', timeCreated: start } as Message);
    for (const session of sessions)
      encoder.onMesg(Profile.MesgNum.SESSION, {
        startTime: start,
        timestamp: start,
        ...session,
      } as Message);
    encoder.onMesg(Profile.MesgNum.ACTIVITY, {
      timestamp: start,
      localTimestamp: Math.round(start.getTime() / 1000) - 631065600 + offsetSeconds,
      numSessions: sessions.length,
    } as Message);
    return encoder.close();
  }

  it('reads the session summary and uses the same identity as the API', () => {
    const activity = parseFitActivity(
      fit([
        {
          sport: 'running',
          subSport: 'trail',
          totalTimerTime: 3600,
          totalDistance: 10000,
          totalAscent: 400,
          totalDescent: 390,
          avgHeartRate: 148,
          maxHeartRate: 181,
        },
      ]),
      'Europe/Zurich',
      '123',
    );
    expect(activity).toMatchObject({
      externalId: `coros:${Date.parse('2026-03-10T08:00:00Z') / 1000}`,
      sport: 'running',
      sportSubgroup: 'trail_running',
      startedAt: '2026-03-10T09:00:00+01:00',
      dateSource: 'provider',
      durationSeconds: 3600,
      maxHeartRateBpm: 181,
      provenance: { sourceAccountId: '123', source: 'fit' },
    });
    expect(() =>
      activitySchema.parse({ ...activity, id: crypto.randomUUID(), revision: 1 }),
    ).not.toThrow();
  });

  it.each([15, -15, 400])(
    'dates the activity in the athlete time zone when the watch clock is %i hours off',
    (hours) => {
      const late = new Date('2026-03-10T23:30:00Z');
      const file = fit([{ sport: 'running' }], hours * 3600, late);
      expect(parseFitActivity(file, 'Europe/Zurich', '123')).toMatchObject({
        startedAt: '2026-03-10T23:30:00.000Z',
        localDate: '2026-03-11',
        dateSource: 'inferred',
      });
    },
  );

  it('keeps the largest offset a time zone can have', () => {
    const file = fit([{ sport: 'running' }], 14 * 3600);
    expect(parseFitActivity(file, 'Europe/Zurich', '123')).toMatchObject({
      startedAt: '2026-03-10T22:00:00+14:00',
      dateSource: 'provider',
    });
  });

  it('rejects damaged files', () => {
    expect(() => parseFitActivity(new Uint8Array([1, 2, 3]), 'UTC', '1')).toThrow(
      expect.objectContaining({ code: 'invalid_fit' }),
    );
  });
});

describe('COROS heart rate for the profile', () => {
  const day = (metric: string, localDate: string, value: number, provider = 'coros') =>
    healthRecordSchema.parse({
      id: crypto.randomUUID(),
      revision: 1,
      provider,
      externalId: `${provider}:${metric}:${localDate}`,
      metric,
      localDate,
      measuredAt: null,
      value,
    });

  it('averages the last week of resting heart rate and keeps the latest threshold', () => {
    const records = [
      day('restingHeartRateBpm', '2026-12-01', 60),
      day('restingHeartRateBpm', '2026-12-14', 44),
      day('restingHeartRateBpm', '2026-12-16', 47),
      day('restingHeartRateBpm', '2026-12-16', 70, 'garmin'),
      day('thresholdHeartRateBpm', '2026-11-20', 170),
      day('thresholdHeartRateBpm', '2026-12-10', 172),
    ];
    expect(corosHeartRate(records, '2026-12-16')).toEqual({
      restingHeartRateBpm: 46,
      thresholdHeartRateBpm: 172,
    });
    expect(corosHeartRate([], '2026-12-16')).toEqual({
      restingHeartRateBpm: null,
      thresholdHeartRateBpm: null,
    });
  });

  it('sets running zones like COROS, from threshold heart rate', () => {
    expect(thresholdZones(172)).toEqual([155, 163, 175, 182]);
  });
});

describe('COROS health import', () => {
  it('keeps one record when the MCP and the Training Hub report the same day', () => {
    const record = (value: number) => ({
      provider: 'coros' as const,
      externalId: 'coros:vo2max:2026-12-16',
      metric: 'vo2max' as const,
      localDate: '2026-12-16',
      measuredAt: null,
      value,
    });
    expect(uniqueHealth([record(61), record(62)])).toEqual([record(62)]);
  });
});
