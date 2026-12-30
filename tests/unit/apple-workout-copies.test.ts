import { describe, expect, it } from 'vitest';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { originalsForStravaCopies } from '../../plugins/apple-health/workout-copies';
import { appleWorkout, appleWorkoutDate, overlappingAppleRuns } from '../fixtures/apple-health';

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

const runTime = (seconds: number) =>
  new Date(Date.parse(start('08:00:00')) + seconds * 1000).toISOString();

describe('Overlapping Apple runs ranked by distance', () => {
  const runs = overlappingAppleRuns();
  const read = (input: unknown) => {
    const { uuid, facts } = normalizeWorkout(input, 'UTC')!;
    return { id: uuid, revision: 1, ...facts };
  };
  const shorter = read(runs.shorter);
  const farther = read(runs.farther);
  const summary = read(runs.summary);
  const first = read(runs.first);
  const last = read(runs.last);
  const indoor = read(runs.indoor);
  const separate = recording(47, 'Strava', { inizio: runTime(7410), fine: runTime(10110) });

  it('keeps the greatest distance in both patterns regardless of order, plus a separate run', () => {
    const expected = new Map([
      [shorter.id, farther],
      [first.id, summary],
      [last.id, summary],
    ]);
    for (const pair of [
      [shorter, farther],
      [farther, shorter],
    ]) {
      for (const parts of [
        [first, last],
        [last, first],
      ]) {
        for (const index of [0, 1, 2]) {
          const group = [...parts];
          group.splice(index, 0, summary);
          expect(originalsForStravaCopies([...pair, ...group, separate])).toEqual(expected);
        }
      }
    }
  });

  it('recognizes a combined run when the first segment has its own indoor Strava copy', () => {
    const expected = new Map([
      [indoor.id, first],
      [first.id, summary],
      [last.id, summary],
    ]);
    for (const a of [first, last, summary, indoor]) {
      const rest = [first, last, summary, indoor].filter((r) => r !== a);
      for (const b of rest) {
        const [c, d] = rest.filter((r) => r !== b);
        for (const order of [
          [a, b, c!, d!],
          [a, b, d!, c!],
        ]) {
          expect(originalsForStravaCopies([...order, separate])).toEqual(expected);
        }
      }
    }
    const unrelated = { ...indoor, distanceMeters: 14000 };
    expect(originalsForStravaCopies([first, last, summary, unrelated])).toEqual(new Map());
  });

  it.each([
    ['equal distances', { distanceMeters: 6200 }],
    ['very different distances', { distanceMeters: 8000 }],
    ['missing distance', { distanceMeters: null }],
    ['different indoor flags', { sportSubgroup: 'indoor_running' }],
    ['other sport', { sport: 'cycling' }],
    ['unresolved', { sportResolution: 'unresolved' }],
    ['other local day', { localDate: '2026-11-18' }],
    ['different start', { startedAt: runTime(14406) }],
    ['different finish', { elapsedSeconds: 2989, durationSeconds: 2989 }],
    ['unknown elapsed time', { elapsedSeconds: undefined }],
    ['pause', { durationSeconds: 2900 }],
  ] as const)('leaves Strava runs separate with %s', (_, changes) => {
    expect(originalsForStravaCopies([shorter, { ...farther, ...changes }])).toEqual(new Map());
  });

  it('rejects competing runs and incomplete summaries', () => {
    for (const group of [
      [farther, shorter, { ...shorter, id: 'alternative' }],
      [first, last],
      [summary, first],
      [last, summary],
      [summary, first, last, { ...last, id: 'alternative' }],
      [summary, first, { ...last, distanceMeters: 3500 }],
      [summary, first, { ...last, startedAt: runTime(6091) }],
      [summary, first, { ...last, startedAt: runTime(6029) }],
      [summary, first, { ...last, elapsedSeconds: 1700, durationSeconds: 1700 }],
      [summary, { ...first, startedAt: runTime(31) }, last],
      [summary, first, { ...last, sportSubgroup: 'indoor_running' as const }],
      [
        summary,
        { ...first, appleHealth: { ...first.appleHealth, recordingSource: 'Unknown' } },
        last,
      ],
    ]) {
      expect(originalsForStravaCopies(group)).toEqual(new Map());
      expect(originalsForStravaCopies(group.reverse())).toEqual(new Map());
    }
  });
});

const pausedRun = (active: number, elapsed: number) =>
  recording(1, 'Another recorder', {
    inizio: runTime(0),
    fine: runTime(elapsed),
    durata_s: active,
    distanza_m: 10_000,
  });
const stravaExport = (id: number, elapsed: number, offset = 0, metres = 0, indoor = false) =>
  recording(id, 'Strava', {
    inizio: runTime(offset),
    fine: runTime(offset + elapsed),
    durata_s: elapsed,
    distanza_m: 10_000 + metres,
    metadati: { HKIndoorWorkout: indoor ? '1' : '0' },
  });

function checkGroup(original: typeof watch, ...copies: (typeof copy)[]) {
  const solo = stravaExport(9, 3600, 36000);
  const expected = new Map(copies.map((item) => [item.id, original]));
  for (const batch of [copies, [...copies].reverse()]) {
    expect(originalsForStravaCopies([...batch, solo])).toEqual(new Map());
    for (const recordingSource of ['Strava', 'Unknown source']) {
      const other = { ...original, appleHealth: { ...original.appleHealth, recordingSource } };
      expect(originalsForStravaCopies([other, ...batch, solo])).toEqual(new Map());
    }
    for (let index = 0; index <= batch.length; index++) {
      const order = [...batch, solo];
      order.splice(index, 0, original);
      expect(originalsForStravaCopies(order)).toEqual(expected);
    }
    const competing = { ...original, id: 'another-original' };
    expect(originalsForStravaCopies([original, ...batch, competing]).size).toBe(0);
  }
}

describe('Repeated Strava exports with different indoor flags', () => {
  it.each([
    ['shifted start', 3, 6],
    ['shifted start and rounded distance', 10, 9.5],
    ['both limits', 15, 10],
  ] as const)('keeps the unique original in every order with %s', (_, shift, difference) => {
    const original = { ...pausedRun(2375.5, 2400), distanceMeters: 7000 };
    const standard = { ...stravaExport(2, 2400), distanceMeters: 7000 - difference };
    const indoor = { ...stravaExport(3, 2400, shift, 0, true), distanceMeters: 7000 };
    checkGroup(original, standard, indoor);
  });

  it.each([
    ['start spread', 7000, 7000, 7000, -1, 15],
    ['absolute distance', 7000, 7010.1, 7000, 0, 3],
    ['relative distance', 4001, 4008.1, 4000, 0, 3],
  ] as const)('rejects excessive %s even when each copy fits alone', (_, metres, a, b, t1, t2) => {
    const original = { ...pausedRun(2375.5, 2400), distanceMeters: metres };
    const standard = { ...stravaExport(2, 2400, t1), distanceMeters: a };
    const indoor = { ...stravaExport(3, 2400, t2, 0, true), distanceMeters: b };
    for (const candidate of [standard, indoor])
      expect(originalsForStravaCopies([original, candidate]).get(candidate.id)).toBe(original);
    expect(originalsForStravaCopies([standard, original, indoor]).size).toBe(0);
    expect(originalsForStravaCopies([indoor, original, standard]).size).toBe(0);
  });
});

describe('Strava counts pauses on a run', () => {
  it.each([
    ['part of a pause removed', 2700, 3600, 3000, 0, -9],
    ['mostly stopped time removed', 2300, 3600, 2400, 0, 8],
    ['long break with a shorter export', 1800, 4200, 3600, 0, 0],
    ['different end and rounded distance', 3300, 4200, 3500, 0, -18],
    ['over an hour of pauses', 6000, 10_800, 10_800, 0, 0.5],
    ['pause longer than half the timer', 2100, 3600, 3600, 1, 15],
  ] as const)('keeps the active timer with %s', (_, active, elapsed, span, offset, metres) => {
    checkGroup(pausedRun(active, elapsed), stravaExport(2, span, offset, metres));
  });

  it.each([
    ['a pause over a minute', 2800, 3000, 3],
    ['a short session', 900, 950, 4],
    ['a long session', 7200, 7290, 2],
    ['a shifted start', 3000, 3030, 12],
  ] as const)('accepts a different indoor flag with %s', (_, active, elapsed, offset) => {
    checkGroup(pausedRun(active, elapsed), stravaExport(2, elapsed, offset, -0.02, true));
  });

  it.each([
    ['simultaneous', 0, 0, 5],
    ['slightly shifted', 1, 2, 8],
  ] as const)('groups %s indoor and outdoor exports', (_, indoorStart, outdoorStart, metres) => {
    checkGroup(
      pausedRun(3200, 3600),
      stravaExport(2, 3600, indoorStart, -0.05, true),
      stravaExport(3, 3600, outdoorStart, -metres),
    );
  });

  it('recognizes repeated indoor exports of a run with a very long stop', () => {
    checkGroup(
      pausedRun(3600, 18_000),
      ...[1, 1, 15].map((s, i) => stravaExport(i + 2, 18_000, s, 0, true)),
    );
  });

  it('keeps the whole group visible if only one variant also fits another original', () => {
    const original = pausedRun(2400, 3600);
    const second = { ...original, id: 'alternative', startedAt: runTime(-5) };
    const a = stravaExport(2, 3600, 1, 0, true);
    const b = stravaExport(3, 3600, 14, 0, true);
    expect(originalsForStravaCopies([original, a, b]).size).toBe(2);
    expect(originalsForStravaCopies([original, a, b, second]).size).toBe(0);
    expect(originalsForStravaCopies([second, b, a, original]).size).toBe(0);
  });

  it.each([
    ['unrelated distance', stravaExport(2, 3600, 0, 21)],
    ['different start', stravaExport(2, 3600, 3)],
    ['shifted and shortened', stravaExport(2, 3000, 2)],
    ['ends before the active time', stravaExport(2, 1700)],
    ['ends much earlier', stravaExport(2, 2399)],
    ['ends later', stravaExport(2, 3610)],
    ['indoor start too far away', stravaExport(2, 3600, 16, 0, true)],
    ['indoor distance conflict', stravaExport(2, 3600, 0, 2, true)],
    ['indoor elapsed conflict', stravaExport(2, 3500, 0, 0, true)],
    ['Strava also paused', { ...stravaExport(2, 3600), durationSeconds: 3400 }],
    ['missing elapsed', { ...stravaExport(2, 3600), elapsedSeconds: undefined }],
    ['missing distance', { ...stravaExport(2, 3600), distanceMeters: null }],
  ] as const)('keeps both recordings with %s', (_, other) => {
    expect(originalsForStravaCopies([pausedRun(1800, 3600), other])).toEqual(new Map());
  });

  it('keeps competing exports when the whole group does not agree in every input order', () => {
    const original = pausedRun(2400, 3600);
    const a = stravaExport(2, 3600, -10, 0, true);
    const b = stravaExport(3, 3600, 0, 0, true);
    for (const c of [
      stravaExport(4, 3600, 10, 0, true),
      stravaExport(4, 3600, 0, 0.1, true),
      stravaExport(4, 3600, 0, 15),
      stravaExport(4, 3601, 0, 0, true),
    ]) {
      for (const batch of [
        [a, b, c],
        [b, c, a],
        [c, a, b],
      ])
        expect(originalsForStravaCopies([original, ...batch])).toEqual(new Map());
    }
  });
});
