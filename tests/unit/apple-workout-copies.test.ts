import { describe, expect, it } from 'vitest';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { originalsForStravaCopies } from '../../plugins/apple-health/workout-copies';
import { appleWorkout, appleWorkoutDate } from '../fixtures/apple-health';

function recording(id: number, fonte: string, values: Record<string, unknown> = {}) {
  const { uuid, facts } = normalizeWorkout(appleWorkout(id, { fonte, ...values }), 'UTC')!;
  return { id: uuid, revision: 1, ...facts };
}

const watch = recording(1, 'Watchletic');
const copy = recording(2, 'Strava');
const start = (time: string) => `${appleWorkoutDate}T${time}Z`;

describe('Strava copies in Apple Health', () => {
  it.each(['Watchletic', 'Apple Watch', 'Garmin Connect', 'WorkOutDoors', 'A new recording app'])(
    'prefers %s to Strava without an app allowlist',
    (name) => {
      const original = recording(1, name);
      expect(originalsForStravaCopies([copy, original])).toEqual(new Map([[copy.id, original]]));
    },
  );

  it('only treats an exact Strava label as a copy and never merges other apps together', () => {
    const other = recording(3, 'Garmin Connect');
    const named = recording(4, 'Strava companion');
    expect(originalsForStravaCopies([watch, other, named]).size).toBe(0);
    expect(originalsForStravaCopies([copy, recording(3, ' STRAVA ')]).size).toBe(0);
    expect(originalsForStravaCopies([watch, other, copy]).size).toBe(0);
  });

  it.each([null, '  ', 'Unknown source', 'UNKNOWN', 123])(
    'keeps Strava visible without an identified original (%j)',
    (fonte) => {
      const missing = recording(3, 'Watch', { fonte });
      expect(originalsForStravaCopies([missing, copy]).size).toBe(0);
    },
  );

  it('accepts a unique pair at the limits in either order, comparing instants', () => {
    const other = recording(2, ' STRAVA ', {
      inizio: `${appleWorkoutDate}T10:12:30+01:00`,
      fine: start('09:58:24'),
      durata_s: 2754,
      distanza_m: 7752,
    });
    for (const pair of [
      [watch, other],
      [other, watch],
    ])
      expect(originalsForStravaCopies(pair)).toEqual(new Map([[other.id, watch]]));
  });

  it.each([
    { inizio: start('09:12:31') },
    { durata_s: 2755 },
    { distanza_m: 7753 },
    { fine: start('09:58:01') },
    { durata_s: 0 },
    { durata_s: null },
    { distanza_m: 0 },
    { attivita: 'cycling' },
    { metadati: { HKIndoorWorkout: '1' }, distanza_m: 7610 },
    { distanza_m: null, durata_s: 2697 },
  ])('leaves a conflicting or insufficient recording visible (%j)', (values) => {
    expect(originalsForStravaCopies([watch, recording(2, 'Strava', values)]).size).toBe(0);
  });

  it('does not use a generic sport group, a different day or an unrelated provider', () => {
    const unknown = { attivita: 'activity_444' };
    expect(
      originalsForStravaCopies([
        recording(1, 'Watchletic', unknown),
        recording(2, 'Strava', unknown),
      ]).size,
    ).toBe(0);
    expect(originalsForStravaCopies([watch, { ...copy, provider: 'garmin' }]).size).toBe(0);
    expect(originalsForStravaCopies([{ ...watch, provider: 'garmin' }, copy]).size).toBe(0);
    expect(originalsForStravaCopies([watch, { ...copy, localDate: '2026-11-18' }]).size).toBe(0);
  });

  it('needs nearly identical timing without a recorded distance', () => {
    const noDistance = recording(1, 'Watchletic', { distanza_m: null });
    expect(
      originalsForStravaCopies([
        noDistance,
        recording(2, 'Strava', { distanza_m: null, durata_s: 2698 }),
      ]).get(copy.id),
    ).toEqual(noDistance);
    expect(
      originalsForStravaCopies([noDistance, recording(2, 'Strava', { inizio: start('09:12:03') })])
        .size,
    ).toBe(0);
  });

  it('rejects distinct candidates from either source and keeps independent pairs', () => {
    const later = { inizio: start('11:12:00'), fine: start('11:57:00') };
    const laterWatch = recording(4, 'Watchletic', later);
    const laterCopy = recording(5, 'Strava', later);
    for (const source of ['Watchletic', 'Strava']) {
      const pairs = originalsForStravaCopies([
        watch,
        copy,
        recording(3, source, { distanza_m: 7601 }),
        laterCopy,
        laterWatch,
      ]);
      expect(pairs).toEqual(new Map([[laterCopy.id, laterWatch]]));
    }
  });
});

describe('Running with different indoor flags', () => {
  const indoor = {
    metadati: { HKIndoorWorkout: '1' },
    inizio: start('09:12:05'),
    fine: start('09:57:05'),
    distanza_m: 7601,
  };

  it.each(['Strava', 'Another recorder'])(
    'keeps the original when %s labels the run indoor',
    (name) => {
      const treadmill = recording(3, name, indoor);
      const original = name === 'Strava' ? watch : treadmill;
      const strava = name === 'Strava' ? treadmill : copy;
      expect(originalsForStravaCopies([strava, original])).toEqual(
        new Map([[strava.id, original]]),
      );
    },
  );

  it.each([
    { inizio: start('09:12:06'), fine: start('09:57:06') },
    { fine: start('09:57:08') },
    { fine: start('09:57:04') },
    { distanza_m: 7601.1 },
    { distanza_m: 0 },
    { distanza_m: null },
    { durata_s: 2400 },
  ])('requires close clocks and a positive distance within a metre (%j)', (values) => {
    const strava = recording(2, 'Strava', { ...indoor, ...values });
    expect(originalsForStravaCopies([watch, strava]).size).toBe(0);
  });

  it('does not cross other subgroups or override a sport correction', () => {
    const strava = recording(2, 'Strava', indoor);
    const corrected = {
      ...watch,
      importedSport: {
        sport: 'running',
        sportSubgroup: 'indoor_running',
        sportResolution: 'resolved' as const,
      },
    };
    expect(originalsForStravaCopies([corrected, strava]).size).toBe(0);
    expect(
      originalsForStravaCopies([{ ...watch, sportSubgroup: 'trail_running' }, strava]).size,
    ).toBe(0);
    for (const attivita of ['cycling', 'rowing']) {
      const original = recording(1, 'Watchletic', { attivita });
      expect(
        originalsForStravaCopies([original, recording(2, 'Strava', { ...indoor, attivita })]).size,
      ).toBe(0);
    }
  });

  it('counts a possible match across indoor flags when checking ambiguity', () => {
    expect(
      originalsForStravaCopies([watch, copy, recording(3, 'Another recorder', indoor)]).size,
    ).toBe(0);
  });
});

describe('Repeated Strava copies', () => {
  const copies = [copy, recording(3, ' STRAVA '), recording(4, 'Strava')];
  const original = recording(1, 'Watchletic', { durata_s: 2520, distanza_m: 7600.004 });

  it('requires a single named original and accepts the same copies in either order', () => {
    const expected = new Map(copies.map((item) => [item.id, original]));
    expect(originalsForStravaCopies([original, ...copies])).toEqual(expected);
    expect(originalsForStravaCopies([original, ...copies].reverse())).toEqual(expected);
    expect(originalsForStravaCopies(copies)).toEqual(new Map());
    expect(originalsForStravaCopies([...copies, recording(5, 'Unknown source')]).size).toBe(0);
    expect(
      originalsForStravaCopies([...copies, original, recording(5, 'Another recorder')]).size,
    ).toBe(0);
  });

  it.each([
    { inizio: start('09:12:01'), fine: start('09:57:01') },
    { fine: start('09:57:01') },
    { durata_s: 2699 },
    { distanza_m: 7600.01 },
    { metadati: { HKIndoorWorkout: '1' } },
  ])('leaves even a slightly different competing copy visible (%j)', (values) => {
    const competing = recording(5, 'Strava', values);
    for (const batch of [
      [watch, ...copies, competing],
      [competing, watch, ...copies],
    ])
      expect(originalsForStravaCopies(batch).size).toBe(0);
  });

  it.each([null, 0])('keeps multiple copies without positive distances (%s)', (distanceMeters) => {
    const batch = [watch, ...copies].map((a) => ({ ...a, distanceMeters }));
    expect(originalsForStravaCopies(batch).size).toBe(0);
  });
});

describe('Strava copies with different timers', () => {
  it.each([
    ['Watchletic', 2520, 2700, 2700, 2700],
    ['Apple Watch', 2700, 2700, 2520, 2520],
    ['Another recorder', 2400, 2400, 3600, 3600],
    ['WorkOutDoors', 3600, 5400, 5400, 5400],
  ] as const)(
    'keeps %s when pause handling changes the timer or the end time',
    (source, originalTimer, originalSpan, copyTimer, copySpan) => {
      const indoor = (id: number, name: string, timer: number, span: number) =>
        recording(id, name, {
          metadati: { HKIndoorWorkout: '1' },
          durata_s: timer,
          fine: new Date(Date.parse(start('09:12:00')) + span * 1000).toISOString(),
          distanza_m: id === 1 ? 7600 : 7676,
        });
      const original = indoor(1, source, originalTimer, originalSpan);
      const strava = indoor(2, 'Strava', copyTimer, copySpan);
      for (const pair of [
        [original, strava],
        [strava, original],
      ]) {
        expect(originalsForStravaCopies(pair)).toEqual(new Map([[strava.id, original]]));
      }
    },
  );

  it.each([
    { inizio: start('09:12:31') },
    { distanza_m: 7677 },
    { distanza_m: null },
    { distanza_m: 0 },
    { durata_s: 1799 },
    { fine: start('10:05:00') },
    { metadati: { HKIndoorWorkout: '1' } },
    { attivita: 'cycling' },
  ])('does not explain conflicting evidence as a pause (%j)', (values) => {
    const strava = recording(2, 'Strava', { durata_s: 2400, ...values });
    expect(originalsForStravaCopies([watch, strava]).size).toBe(0);
  });

  it('limits the pause allowance on long recordings', () => {
    const fine = start('11:12:00');
    const original = recording(1, 'Watchletic', { fine, durata_s: 7200 });
    const strava = recording(2, 'Strava', { fine, durata_s: 5399 });
    expect(originalsForStravaCopies([original, strava]).size).toBe(0);
  });

  it('keeps competing copies even when only one timer matches exactly', () => {
    const paused = recording(3, 'Strava', { durata_s: 2400 });
    expect(originalsForStravaCopies([watch, copy, paused]).size).toBe(0);
    const other = recording(4, 'Another recorder', { durata_s: 2400 });
    expect(originalsForStravaCopies([watch, copy, other]).size).toBe(0);
  });
});
