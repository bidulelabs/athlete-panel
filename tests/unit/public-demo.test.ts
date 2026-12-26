import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoDatabaseTarget, localTestDatabaseTarget } from '../../scripts/lib/demo-database';
import {
  buildDemoPlanWorkouts,
  DEMO_PROFILE_FTP_WATTS,
  stepTotalSeconds,
} from '../../scripts/lib/demo-plan';
import { loginClient, sessionCookie } from '../../packages/host/src/auth';
import { workoutSchema } from '../../packages/contracts/src';
import { analyzeWorkout } from '../../personal-plugins/cycling-zwo-export/convert';
import { buildTrainerPlan } from '../../personal-plugins/trainer-control/timeline';

afterEach(() => vi.unstubAllEnvs());

it.each([
  { mode: 'public demo', flag: 'true', seconds: 12 * 3600 },
  { mode: 'private', flag: 'false', seconds: 400 * 86400 },
])('sets the $mode login cookie lifetime to $seconds seconds', ({ flag, seconds }) => {
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
  expect(sessionCookie('synthetic-session').maxAge).toBe(seconds);
});

describe('demo database safety', () => {
  function optIn(url = 'postgresql://owner@example.neon.tech/athlete_panel_demo?sslmode=require') {
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('DEMO_DATABASE_RESET_CONFIRM', 'reset-public-demo');
    vi.stubEnv('ATHLETE_PANEL_DEMO', undefined);
  }

  it('requires both gates and checks the actual database path', () => {
    optIn();
    expect(demoDatabaseTarget('reset').name).toBe('athlete_panel_demo');
    expect(demoDatabaseTarget('seed').publicDemo).toBe(true);
    for (const flag of [undefined, 'false', 'TRUE', '1']) {
      vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', flag);
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    }
    optIn();
    vi.stubEnv('DEMO_DATABASE_RESET_CONFIRM', undefined);
    expect(() => demoDatabaseTarget('reset')).toThrow();
    for (const url of [
      'https://localhost/athlete_panel_demo',
      'postgres://demo@demo.test/private?application_name=demo',
      'postgres://host/project/athlete_panel_demo',
      'postgres://host/athlete_panel_demo?database=private',
      'invalid',
    ]) {
      optIn(url);
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    }
  });

  it.each(['staging_test', 'athlete_panel_demo_ui_test', 'demographics_prod', 'panel_demo'])(
    'rejects remote %s for reset and seed even with both demo flags and confirmation',
    (name) => {
      optIn(`postgres://remote.example/${name}`);
      vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
      expect(() => demoDatabaseTarget('reset')).toThrow();
      expect(() => demoDatabaseTarget('seed')).toThrow();
    },
  );

  it('keeps a fixture out of the public demo and off every remote host', () => {
    // The seed gate answers for athlete_panel_demo on any host once public demo mode is on,
    // which a throwaway fixture must not inherit: synthetic rides belong on a local database
    // nobody is reading.
    optIn();
    expect(demoDatabaseTarget('seed').name).toBe('athlete_panel_demo');
    expect(() => localTestDatabaseTarget()).toThrow();
    for (const url of [
      'postgres://remote.example/athlete_panel_demo',
      'postgres://remote.example/staging_test',
      'postgres://host/project/sample_test',
      'postgres://localhost/sample_test?database=private',
      'invalid',
    ]) {
      optIn(url);
      vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
      expect(() => localTestDatabaseTarget()).toThrow();
    }
    optIn('postgres://127.0.0.1/sample_test');
    expect(() => localTestDatabaseTarget()).toThrow();
    vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
    expect(localTestDatabaseTarget().name).toBe('sample_test');
  });

  it('keeps the original local seed independent of the public switch', () => {
    optIn('postgres://localhost/sample_test');
    expect(demoDatabaseTarget('reset').name).toBe('sample_test');
    expect(() => demoDatabaseTarget('seed')).toThrow();
    vi.stubEnv('ATHLETE_PANEL_DEMO', 'true');
    expect(demoDatabaseTarget('seed').publicDemo).toBe(true);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', undefined);
    expect(demoDatabaseTarget('seed').publicDemo).toBe(false);
    vi.stubEnv('DATABASE_URL', 'postgres://remote.example/sample_test');
    expect(() => demoDatabaseTarget('seed')).toThrow();
  });
});

it('selects the Vercel proxy address only on a trusted Vercel public demo', () => {
  const request = new Request('https://demo.example', {
    headers: {
      'x-athlete-panel-client-ip': '192.0.2.1',
      'x-vercel-forwarded-for': '192.0.2.2',
    },
  });
  vi.stubEnv('TRUST_PROXY_CLIENT_IP', 'true');
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
  expect(loginClient(request)).toBe('192.0.2.1');
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  expect(loginClient(request)).toBe('192.0.2.2');
  expect(() =>
    loginClient(
      new Request(request.url, { headers: { 'x-athlete-panel-client-ip': '192.0.2.1' } }),
    ),
  ).toThrow();
  vi.stubEnv('VERCEL', undefined);
  expect(loginClient(request)).toBe('192.0.2.1');
});

describe('demo training plan workouts', () => {
  it('produces a progressive 3-week plan whose cycling workouts all pass ZWO and Smart trainer checks', () => {
    const planId = '00000000-0000-4000-8000-000000000202';
    const workouts = buildDemoPlanWorkouts();
    expect(workouts).toHaveLength(15);

    const cycling = workouts.filter((w) => w.sport === 'cycling');
    const running = workouts.filter((w) => w.sport === 'running');
    expect(cycling).toHaveLength(12);
    expect(running).toHaveLength(3);
    expect(running.every((w) => w.steps.length === 0)).toBe(true);

    const thresholdDurations = cycling
      .filter((w) => w.title === 'Threshold intervals')
      .map((w) => w.durationSeconds);
    expect(new Set(thresholdDurations).size).toBe(3);

    for (const [index, entry] of cycling.entries()) {
      const parsed = workoutSchema.parse({
        id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        revision: 1,
        title: entry.title,
        sport: entry.sport,
        schedule: { kind: 'plan', planId, day: entry.day },
        durationSeconds: entry.durationSeconds,
        distanceMeters: entry.distanceMeters,
        order: entry.order,
        notes: entry.notes,
        steps: entry.steps,
      });
      expect(parsed.sportSubgroup).toBeUndefined();
      expect(parsed.durationSeconds).toBe(stepTotalSeconds(parsed.steps));

      const zwo = analyzeWorkout(parsed, DEMO_PROFILE_FTP_WATTS);
      expect(zwo.ok, `${entry.title} (day ${entry.day}) ZWO check`).toBe(true);
      if (zwo.ok) expect(zwo.ride.total).toBe(entry.durationSeconds);

      const trainer = buildTrainerPlan(parsed, DEMO_PROFILE_FTP_WATTS);
      expect(trainer.ok, `${entry.title} (day ${entry.day}) trainer check`).toBe(true);
      if (trainer.ok) expect(trainer.plan.timedTotalSeconds).toBe(entry.durationSeconds);

      if (entry.title === 'Easy miles' || entry.title === 'Threshold intervals') {
        expect(analyzeWorkout(parsed, null).ok, `${entry.title} without FTP`).toBe(true);
      }
    }

    for (let week = 0; week < 3; week++) {
      const weekRides = cycling.filter((w) => w.day > week * 7 && w.day <= (week + 1) * 7);
      const targets = weekRides.flatMap((w) =>
        w.steps.flatMap((s) => (s.kind === 'repeat' ? s.steps : [s])).map((s) => s.target),
      );
      expect(
        targets.some((t) => t?.kind === 'powerRampPercentFtp' && t.startPercent < t.endPercent),
      ).toBe(true);
      expect(
        targets.some((t) => t?.kind === 'powerRampPercentFtp' && t.startPercent > t.endPercent),
      ).toBe(true);
      expect(targets.some((t) => t?.kind === 'powerPercentFtp')).toBe(true);
      expect(targets.some((t) => t?.kind === 'powerWatts' && t.min === t.max)).toBe(true);
      expect(targets.some((t) => t?.kind === 'powerWatts' && t.min < t.max)).toBe(true);
    }
  });
});
